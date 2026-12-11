/*
 * Copyright (c) 2026 Bastiaan van der Plaat
 *
 * SPDX-License-Identifier: MIT
 */

// Bakes the real world maps into src/realmaps.ts from Natural Earth (public domain) 10m GeoJSON:
// ne_10m_land, ne_10m_lakes and ne_10m_rivers_lake_centerlines, from
// https://github.com/nvkelso/natural-earth-vector/tree/master/geojson
// Usage: npx tsx tools/realmaps.ts <dir with the GeoJSON files>
import { readFileSync, writeFileSync } from 'node:fs';
import { REAL_AREAS, decodeShapes, encodeShapes as enc, projector } from '../src/realmaps';

type Pt = [number, number];
type Geo = { features: { properties: Record<string, unknown>; geometry: { type: string; coordinates: any } | null }[] };

const dir = process.argv[2];
if (!dir) throw new Error('usage: tsx tools/realmaps.ts <natural-earth-geojson-dir>');
const load = (name: string): Geo => JSON.parse(readFileSync(`${dir}/${name}.geojson`, 'utf8'));
const land = load('ne_10m_land'),
    lakes = load('ne_10m_lakes'),
    rivers = load('ne_10m_rivers_lake_centerlines');

// Rings and lines of a geometry, as lists of [lon, lat].
const parts = (g: { type: string; coordinates: any }): Pt[][] =>
    g.type === 'Polygon' || g.type === 'MultiLineString'
        ? g.coordinates
        : g.type === 'MultiPolygon'
          ? g.coordinates.flat()
          : g.type === 'LineString'
            ? [g.coordinates]
            : [];

// Douglas-Peucker.
const simplify = (pts: Pt[], tol: number): Pt[] => {
    if (pts.length < 3) return pts;
    const keep = new Uint8Array(pts.length);
    keep[0] = keep[pts.length - 1] = 1;
    const stack: [number, number][] = [[0, pts.length - 1]];
    while (stack.length) {
        const [a, b] = stack.pop()!,
            [ax, ay] = pts[a],
            [bx, by] = pts[b],
            L = Math.hypot(bx - ax, by - ay);
        let best = 0,
            at = -1;
        for (let i = a + 1; i < b; i++) {
            // Distance to the chord, or to its point when it has none (a closed ring).
            const d = L
                ? Math.abs((bx - ax) * (ay - pts[i][1]) - (ax - pts[i][0]) * (by - ay)) / L
                : Math.hypot(pts[i][0] - ax, pts[i][1] - ay);
            if (d > best) [best, at] = [d, i];
        }
        if (best > tol) {
            keep[at] = 1;
            stack.push([a, at], [at, b]);
        }
    }
    return pts.filter((_, i) => keep[i]);
};

// Sutherland-Hodgman against the box lo..hi on both axes.
const clip = (ring: Pt[], lo: number, hi: number): Pt[] => {
    let out = ring;
    for (const [axis, bound, keepBelow] of [
        [0, lo, false],
        [0, hi, true],
        [1, lo, false],
        [1, hi, true],
    ] as const) {
        const src = out,
            ins = (p: Pt) => (keepBelow ? p[axis] <= bound : p[axis] >= bound);
        out = [];
        for (let i = 0; i < src.length; i++) {
            const p = src[i],
                q = src[(i + 1) % src.length];
            if (ins(p)) out.push(p);
            if (ins(p) !== ins(q)) {
                const t = (bound - p[axis]) / (q[axis] - p[axis]);
                out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]);
            }
        }
        if (!out.length) break;
    }
    return out;
};

const area = (ring: Pt[]) =>
    Math.abs(
        ring.reduce((s, [x, y], i) => s + x * ring[(i + 1) % ring.length][1] - ring[(i + 1) % ring.length][0] * y, 0),
    ) / 2;

const TOL = 0.0015, // about a third of a tile on a Giant map
    MIN_AREA = 2e-5;
const data: Record<string, { land: string; lakes: string; rivers: string }> = {};
for (const [key, a] of Object.entries(REAL_AREAS)) {
    const proj = projector(a);
    // Moved islands: a ring or line shifts whole when the middle of its bounds is in a move's box.
    const moved = (pts: Pt[]): Pt[] => {
        const b = [Infinity, Infinity, -Infinity, -Infinity];
        for (const [x, y] of pts)
            [b[0], b[1], b[2], b[3]] = [Math.min(b[0], x), Math.min(b[1], y), Math.max(b[2], x), Math.max(b[3], y)];
        const mx = (b[0] + b[2]) / 2,
            my = (b[1] + b[3]) / 2;
        const inBox = ([w, s, e, n]: number[]) => mx > w && mx < e && my > s && my < n;
        if (a.drop?.some(inBox)) return [];
        const m = a.moves?.find(({ box }) => inBox(box));
        if (!m) return pts;
        const [w, s, e, n] = m.box,
            k = m.scale ?? 1;
        return pts.map(([x, y]) => [
            (w + e) / 2 + (x - (w + e) / 2) * k + m.dx,
            (s + n) / 2 + (y - (s + n) / 2) * k + m.dy,
        ]);
    };
    const near = (pts: Pt[]) => pts.some(([x, y]) => x > -0.3 && x < 1.3 && y > -0.3 && y < 1.3);
    const polys = (g: Geo) => {
        const out: Pt[][] = [];
        for (const f of g.features) {
            if (!f.geometry) continue;
            for (const ring of parts(f.geometry)) {
                const p = moved(ring).map(proj);
                if (!near(p)) continue;
                const c = simplify(clip(p, -0.01, 1.01), TOL);
                if (c.length >= 3 && area(c) >= MIN_AREA) out.push(c);
            }
        }
        return out;
    };
    const lines: Pt[][] = [];
    for (const f of rivers.features) {
        if (
            !f.geometry ||
            String(f.properties.featurecla).includes('Lake') ||
            Number(f.properties.scalerank) > a.rivers
        )
            continue;
        for (const line0 of parts(f.geometry)) {
            const line = moved(line0);
            // Keep the runs inside the map.
            let run: Pt[] = [];
            const flush = () => {
                const s = simplify(run, TOL);
                if (s.length >= 2) lines.push(s);
                run = [];
            };
            for (const p of line.map(proj)) {
                if (p[0] > -0.05 && p[0] < 1.05 && p[1] > -0.05 && p[1] < 1.05) run.push(p);
                else flush();
            }
            flush();
        }
    }
    const seas = (a.sea ?? []).map((ring) => clip(ring.map(proj), -0.01, 1.01));
    data[key] = { land: enc(polys(land)), lakes: enc([...polys(lakes), ...seas]), rivers: enc(lines) };
    const kb = (data[key].land.length + data[key].lakes.length + data[key].rivers.length) / 1024;
    console.log(`${key}: ${kb.toFixed(1)} KiB, ${decodeShapes(data[key].land).length} land shapes`);
}

const path = new URL('../src/realshapes.ts', import.meta.url);
writeFileSync(
    path,
    '/*\n * Copyright (c) 2026 Bastiaan van der Plaat\n *\n * SPDX-License-Identifier: MIT\n */\n\n' +
        '// Generated by tools/realmaps.ts from Natural Earth (public domain) data. Do not edit.\n' +
        `export const REAL_SHAPES: Record<string, { land: string; lakes: string; rivers: string }> = ${JSON.stringify(data, null, 4)};\n`,
);
