/*
 * Copyright (c) 2026 Bastiaan van der Plaat
 *
 * SPDX-License-Identifier: MIT
 */

import { TILE } from './defs';
import { Resource, ResKind } from './entities';
import { Heap, noise, Rand } from './util';

export const enum T {
    GRASS,
    DIRT,
    SAND,
    WATER,
    FOREST,
    SHALLOW,
}

export class GameMap {
    terr: Uint8Array;
    occ: Int32Array; // id of the entity blocking a tile, 0 = free
    tone: Float32Array;
    comp: Int32Array; // connected areas: > 0 land, < 0 water
    sea = 0; // the largest body of water
    gate: Uint8Array; // owner of a gate on the tile, 0 = none
    height: Float32Array; // 0 (low) .. 1 (hilltop)
    who = 0; // player whose unit is moving: their side's gates are open
    ally: (a: number, b: number) => boolean = (a, b) => a === b;
    desert = false;
    private g: Float32Array;
    private f: Float32Array;
    private from: Int32Array;
    private stamp: Uint32Array;
    private closed: Uint32Array;
    private gen = 1;

    constructor(public n: number) {
        const s = n * n;
        this.terr = new Uint8Array(s);
        this.occ = new Int32Array(s);
        this.tone = new Float32Array(s);
        this.comp = new Int32Array(s);
        this.gate = new Uint8Array(s);
        this.height = new Float32Array(s);
        this.g = this.f = new Float32Array(0);
        this.from = new Int32Array(0);
        this.stamp = this.closed = new Uint32Array(0);
        this.scratch();
    }

    // Path search buffers: not part of a saved game, rebuilt after loading.
    static readonly TRANSIENT = ['g', 'f', 'from', 'stamp', 'closed', 'gen', 'ally'];
    scratch() {
        const s = this.n * this.n;
        this.g = new Float32Array(s);
        this.f = new Float32Array(s);
        this.from = new Int32Array(s);
        this.stamp = new Uint32Array(s);
        this.closed = new Uint32Array(s);
        this.gen = 1;
    }

    inside(x: number, y: number) {
        return x >= 0 && y >= 0 && x < this.n && y < this.n;
    }
    land(x: number, y: number) {
        return this.inside(x, y) && this.terr[y * this.n + x] !== T.WATER;
    }
    water(x: number, y: number) {
        return this.inside(x, y) && this.terr[y * this.n + x] === T.WATER;
    }
    // Passable for a land unit, or for a ship when nav is set.
    free(x: number, y: number, nav = false) {
        if (!(nav ? this.water(x, y) : this.land(x, y))) return false;
        const i = y * this.n + x;
        return this.occ[i] === 0 || (this.gate[i] > 0 && this.who > 0 && this.ally(this.who, this.gate[i]));
    }
    freeAt(px: number, py: number, nav = false) {
        return this.free(Math.floor(px / TILE), Math.floor(py / TILE), nav);
    }
    // Body test: a small square around the point must be free, so units can't slip through diagonal gaps.
    open(px: number, py: number, r = 4, nav = false) {
        return (
            this.freeAt(px - r, py - r, nav) &&
            this.freeAt(px + r, py - r, nav) &&
            this.freeAt(px - r, py + r, nav) &&
            this.freeAt(px + r, py + r, nav)
        );
    }
    heightAt(px: number, py: number) {
        const x = Math.floor(px / TILE),
            y = Math.floor(py / TILE);
        return this.inside(x, y) ? this.height[y * this.n + x] : 0;
    }
    compAt(px: number, py: number) {
        const x = Math.floor(px / TILE),
            y = Math.floor(py / TILE);
        return this.inside(x, y) ? this.comp[y * this.n + x] : 0;
    }

    // Straight line walkability test in pixel space, used to smooth paths.
    line(ax: number, ay: number, bx: number, by: number, nav = false) {
        const d = Math.hypot(bx - ax, by - ay),
            steps = Math.ceil(d / 6);
        for (let i = 1; i <= steps; i++) {
            const x = ax + ((bx - ax) * i) / steps,
                y = ay + ((by - ay) * i) / steps;
            if (!this.open(x, y, 5, nav)) return false;
        }
        return true;
    }

    nearestFree(tx: number, ty: number, maxR = 12, nav = false): [number, number] | null {
        if (this.free(tx, ty, nav)) return [tx, ty];
        for (let r = 1; r <= maxR; r++)
            for (let dy = -r; dy <= r; dy++)
                for (let dx = -r; dx <= r; dx++) {
                    if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
                    if (this.free(tx + dx, ty + dy, nav)) return [tx + dx, ty + dy];
                }
        return null;
    }

    // Label connected land and water areas (terrain only).
    label() {
        const n = this.n,
            comp = this.comp;
        comp.fill(0);
        let land = 0,
            sea = 0,
            big = 0;
        this.sea = 0;
        for (let i = 0; i < n * n; i++) {
            if (comp[i]) continue;
            const wet = this.terr[i] === T.WATER,
                id = wet ? --sea : ++land,
                q = [i];
            let size = 1;
            comp[i] = id;
            while (q.length) {
                const cur = q.pop()!,
                    cx = cur % n,
                    cy = (cur / n) | 0;
                for (let dy = -1; dy <= 1; dy++)
                    for (let dx = -1; dx <= 1; dx++) {
                        const nx = cx + dx,
                            ny = cy + dy;
                        if (!this.inside(nx, ny)) continue;
                        const ni = ny * n + nx;
                        if (!comp[ni] && (this.terr[ni] === T.WATER) === wet) {
                            comp[ni] = id;
                            q.push(ni);
                            size++;
                        }
                    }
            }
            if (wet && size > big) {
                big = size;
                this.sea = id;
            }
        }
    }

    // A* over tiles. goal() decides which tiles end the search; (hx,hy) steers the heuristic.
    path(
        sx: number,
        sy: number,
        goal: (x: number, y: number) => boolean,
        hx: number,
        hy: number,
        nav = false,
        limit = this.n * this.n,
    ) {
        const n = this.n,
            g = this.g,
            f = this.f,
            from = this.from,
            stamp = this.stamp,
            closed = this.closed;
        const gen = ++this.gen;
        const start = sy * n + sx;
        const h = (i: number) => {
            const dx = Math.abs((i % n) - hx),
                dy = Math.abs(((i / n) | 0) - hy);
            return Math.max(dx, dy) + 0.414 * Math.min(dx, dy);
        };
        const open = new Heap(f);
        stamp[start] = gen;
        g[start] = 0;
        f[start] = h(start);
        from[start] = -1;
        open.push(start);
        let best = start,
            bestH = h(start),
            found = -1,
            iter = 0;
        while (open.size && iter++ < limit) {
            const cur = open.pop();
            if (closed[cur] === gen) continue;
            closed[cur] = gen;
            const cx = cur % n,
                cy = (cur / n) | 0;
            if (goal(cx, cy)) {
                found = cur;
                break;
            }
            const ch = h(cur);
            if (ch < bestH) {
                bestH = ch;
                best = cur;
            }
            for (let dy = -1; dy <= 1; dy++)
                for (let dx = -1; dx <= 1; dx++) {
                    if (!dx && !dy) continue;
                    const nx = cx + dx,
                        ny = cy + dy;
                    if (!this.free(nx, ny, nav)) continue;
                    if (dx && dy && (!this.free(cx + dx, cy, nav) || !this.free(cx, cy + dy, nav))) continue;
                    const ni = ny * n + nx,
                        ng = g[cur] + (dx && dy ? 1.414 : 1);
                    if (stamp[ni] === gen && ng >= g[ni]) continue;
                    stamp[ni] = gen;
                    g[ni] = ng;
                    f[ni] = ng + h(ni) * 1.05;
                    from[ni] = cur;
                    open.push(ni);
                }
        }
        let end = found >= 0 ? found : best;
        const tiles: number[] = [];
        while (end !== -1 && end !== start) {
            tiles.push(end);
            end = from[end];
        }
        tiles.reverse();
        return {
            ok: found >= 0,
            tiles: tiles.map((i) => ({ x: ((i % n) + 0.5) * TILE, y: (((i / n) | 0) + 0.5) * TILE })),
        };
    }
}

export interface Start {
    tx: number;
    ty: number;
}

export const MAPS: Record<string, { name: string; desc: string }> = {
    arabia: { name: 'Arabia', desc: 'Open, dry land with scattered woodlines. Nowhere to hide.' },
    black_forest: { name: 'Black Forest', desc: 'Dense forest cut by narrow paths. Wall up and boom.' },
    gold_rush: { name: 'Gold Rush', desc: 'A huge gold field in the center, ringed by woods and guarded by wolves.' },
    arena: { name: 'Arena', desc: 'Every player starts inside stone walls, surrounded by forest.' },
    highland: { name: 'Highland', desc: 'A river splits the land. Cross only at the shallow fords.' },
    rivers: { name: 'Rivers', desc: 'Several rivers carve up the land. Hold the fords to hold the map.' },
    baltic: { name: 'Baltic', desc: 'An inland sea divides the realms. Fight for the water and march around it.' },
    oasis: { name: 'Oasis', desc: 'Desert land around a lush, forested oasis.' },
    mediterranean: { name: 'Mediterranean', desc: 'Players ring a great inland sea rich with fish.' },
    lakes: { name: 'Lakeland', desc: 'Green meadows dotted with lakes and shore fish.' },
    fortress: { name: 'Fortress', desc: 'Start behind palisade walls with extra stone and gold.' },
    nomad: { name: 'Nomad', desc: 'No Town Center. Scout, pick a spot and settle fast.' },
    continental: { name: 'Continental', desc: 'One great continent ringed by sea. Fight on land, fish offshore.' },
    islands: { name: 'Islands', desc: 'Every player rules an island. Build a Dock, win the sea, ship your army over.' },
    team_islands: { name: 'Team Islands', desc: 'Each team shares one large island. Enemies wait across the water.' },
    archipelago: {
        name: 'Archipelago',
        desc: 'Small home islands, a large wild island in the middle and many islets to claim.',
    },
};
// Maps where players start on separate landmasses.
export const NAVAL = new Set(['islands', 'team_islands', 'archipelago']);

export interface GenResult {
    res: Resource[];
    starts: Start[]; // indexed like players, starts[0] unused
    walls: { owner: number; kind: 'palisade' | 'stone_wall'; tx: number; ty: number }[];
    wolves: [number, number][];
}

// order: player ids around the circle (teammates adjacent).
// team[id]: team of each player (0 = none), used for Team Islands.
// Elevation: rolling hills from their own noise, low at the water and level around each start.
const HILLS: Record<string, number> = {
    highland: 1.4,
    arabia: 1.1,
    gold_rush: 1,
    rivers: 0.9,
    black_forest: 0.8,
    continental: 0.9,
    oasis: 0.7,
    arena: 0.6,
    fortress: 0.7,
    nomad: 1,
    mediterranean: 0.7,
    baltic: 0.7,
    lakes: 0.8,
    islands: 0.5,
    team_islands: 0.5,
    archipelago: 0.4,
};
function hills(map: GameMap, r: Rand, style: string, starts: Start[], order: number[]) {
    const n = map.n,
        h = noise(n, r, [26, 13, 7]),
        amp = HILLS[style] ?? 0.8;
    // Distance to water, so hills ease down into shores.
    const wd = new Float32Array(n * n).fill(9),
        q: number[] = [];
    for (let i = 0; i < n * n; i++)
        if (map.terr[i] === T.WATER || map.terr[i] === T.SHALLOW) {
            wd[i] = 0;
            q.push(i);
        }
    for (let k = 0; k < q.length; k++) {
        const i = q[k],
            x = i % n,
            y = (i / n) | 0;
        for (const [dx, dy] of [
            [1, 0],
            [-1, 0],
            [0, 1],
            [0, -1],
        ]) {
            const nx = x + dx,
                ny = y + dy,
                ni = ny * n + nx;
            if (map.inside(nx, ny) && wd[ni] > wd[i] + 1) {
                wd[ni] = wd[i] + 1;
                if (wd[ni] < 4) q.push(ni);
            }
        }
    }
    for (let i = 0; i < n * n; i++)
        map.height[i] = Math.max(0, Math.min(1, (h[i] - 0.38) * 2.2 * amp)) * Math.min(1, wd[i] / 4);
    // Level ground around the starts: the base sits on one plateau that blends into the land around it.
    for (const id of order) {
        const s = starts[id],
            cx = s.tx + 2,
            cy = s.ty + 2,
            base = map.height[cy * n + cx];
        for (let y = cy - 12; y <= cy + 12; y++)
            for (let x = cx - 12; x <= cx + 12; x++) {
                if (!map.inside(x, y)) continue;
                const k = Math.min(1, Math.max(0, (Math.hypot(x - cx, y - cy) - 8) / 4)),
                    i = y * n + x;
                map.height[i] = base + (map.height[i] - base) * k;
            }
    }
}

export function generate(map: GameMap, r: Rand, order: number[], style: string, team: number[] = []): GenResult {
    const naval = NAVAL.has(style);
    const n = map.n,
        c = n / 2;
    const desert = style === 'oasis' || style === 'arabia';
    map.desert = style === 'oasis';
    const water = noise(n, r, [22, 11, 5]);
    const wood = noise(n, r, [12, 6, 3]);
    const dirt = noise(n, r, [9, 4]);
    map.tone = noise(n, r, [10, 4, 2]);
    const res: Resource[] = [];
    const walls: GenResult['walls'] = [];
    const wolves: [number, number][] = [];
    const starts: Start[] = [];
    const ringR =
        n *
        (style === 'mediterranean'
            ? 0.4
            : style === 'arena'
              ? 0.34
              : style === 'continental'
                ? 0.3
                : naval
                  ? 0.33
                  : 0.36);
    const a0 = r() * Math.PI * 2;
    order.forEach((pid, i) => {
        const a = a0 + (i / order.length) * Math.PI * 2;
        starts[pid] = { tx: Math.round(c + Math.cos(a) * ringR) - 2, ty: Math.round(c + Math.sin(a) * ringR) - 2 };
    });
    const list = order.map((id) => starts[id]);
    const near = (x: number, y: number, d: number) => list.some((s) => Math.hypot(s.tx + 2 - x, s.ty + 2 - y) < d);
    const dc = (x: number, y: number) => Math.hypot(x - c, y - c);

    // Island layouts. Groups are runs of starts that share a landmass (teammates on Team Islands).
    const groups: Start[][] = [];
    for (const id of order) {
        const last = groups[groups.length - 1],
            prev = last && order[order.indexOf(id) - 1];
        if (style === 'team_islands' && last && team[id] && team[prev] === team[id]) last.push(starts[id]);
        else groups.push([starts[id]]);
    }
    if (
        style === 'team_islands' &&
        groups.length > 1 &&
        team[order[0]] &&
        team[order[0]] === team[order[order.length - 1]]
    )
        groups[0].unshift(...groups.pop()!);
    const spacing = (2 * Math.PI * ringR) / order.length;
    const isleR = style === 'archipelago' ? 14 : Math.max(13, Math.min(n * 0.2, spacing * 0.4));
    const segD = (x: number, y: number, a: Start, b: Start) => {
        const ax = a.tx + 2,
            ay = a.ty + 2,
            bx = b.tx + 2,
            by = b.ty + 2,
            L = (bx - ax) ** 2 + (by - ay) ** 2;
        const t = L ? Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / L)) : 0;
        return Math.hypot(x - ax - t * (bx - ax), y - ay - t * (by - ay));
    };
    const groupD = (x: number, y: number, g: Start[]) =>
        g.length === 1 ? segD(x, y, g[0], g[0]) : Math.min(...g.slice(1).map((s, i) => segD(x, y, g[i], s)));
    const islets: { x: number; y: number; r: number }[] = [];
    if (naval) {
        const big = style === 'archipelago' ? n * 0.15 : 0;
        if (big) islets.push({ x: c, y: c, r: big });
        const want = style === 'archipelago' ? Math.round(n / 9) : Math.max(2, Math.round(order.length / 2));
        for (let k = 0, guard = 0; k < want && guard < 600; guard++) {
            const x = 6 + r() * (n - 12),
                y = 6 + r() * (n - 12),
                rad = 3.5 + r() * (style === 'archipelago' ? 4 : 3);
            if (list.some((s) => Math.hypot(s.tx + 2 - x, s.ty + 2 - y) < isleR + rad + 7)) continue;
            if (islets.some((q) => Math.hypot(q.x - x, q.y - y) < q.r + rad + 5)) continue;
            islets.push({ x, y, r: rad });
            k++;
        }
    }

    // Rivers: wavy bands with shallow fords. Highland has one through the center, Rivers several.
    const rivers = Array.from({ length: style === 'rivers' ? 3 : style === 'highland' ? 1 : 0 }, (_, k) => {
        const a = style === 'rivers' ? (k / 3) * Math.PI + r() * 0.5 : r() * Math.PI;
        return { rx: Math.cos(a), ry: Math.sin(a), off: style === 'rivers' ? (r() - 0.5) * n * 0.3 : 0, ph: r() * 9 };
    });
    // Baltic: an inland sea across the middle that stops short of the map edges.
    const ang = r() * Math.PI,
        rx = Math.cos(ang),
        ry = Math.sin(ang),
        seaW = n * 0.13;
    if (style === 'baltic')
        for (const id of order) {
            const s = starts[id],
                sx = s.tx + 2 - c,
                sy = s.ty + 2 - c,
                across = -sx * ry + sy * rx;
            if (Math.abs(across) >= seaW + 12) continue;
            const push = (Math.sign(across) || 1) * (seaW + 12) - across;
            s.tx = Math.round(Math.max(6, Math.min(n - 10, s.tx - ry * push)));
            s.ty = Math.round(Math.max(6, Math.min(n - 10, s.ty + rx * push)));
        }
    for (let y = 0; y < n; y++)
        for (let x = 0; x < n; x++) {
            const i = y * n + x;
            const edge = Math.min(x, y, n - 1 - x, n - 1 - y);
            let wet = false,
                shallow = false;
            switch (style) {
                case 'lakes':
                    wet = water[i] > 0.6;
                    break;
                case 'mediterranean':
                    wet = dc(x, y) + (water[i] - 0.5) * 18 < n * 0.22;
                    break;
                case 'oasis':
                    wet = dc(x, y) + (water[i] - 0.5) * 8 < n * 0.06;
                    break;
                case 'highland':
                case 'rivers':
                    for (const q of rivers) {
                        const along = (x - c) * q.rx + (y - c) * q.ry,
                            across = -(x - c) * q.ry + (y - c) * q.rx - q.off;
                        if (Math.abs(across + Math.sin(along * 0.12 + q.ph) * 4) >= (style === 'rivers' ? 2.1 : 2.6))
                            continue;
                        wet = true;
                        shallow ||= Math.abs(((((along + q.ph * 3) % 22) + 22) % 22) - 11) < 2.5;
                    }
                    break;
                case 'baltic': {
                    const along = (x - c) * rx + (y - c) * ry,
                        across = -(x - c) * ry + (y - c) * rx;
                    wet =
                        Math.abs(across) + (water[i] - 0.5) * 12 < seaW &&
                        Math.abs(along) + (dirt[i] - 0.5) * 10 < n * 0.36;
                    break;
                }
                case 'black_forest':
                case 'arena':
                case 'nomad':
                    wet = water[i] > 0.82;
                    break;
                case 'continental':
                    wet = dc(x, y) + (water[i] - 0.5) * 14 > n * 0.45 || water[i] > 0.85;
                    break;
                case 'islands':
                case 'team_islands':
                case 'archipelago': {
                    const wob = (water[i] - 0.5) * 13 + (dirt[i] - 0.5) * 6;
                    // Distance to the nearest and second nearest home landmass; a channel always separates them.
                    let d1 = Infinity,
                        d2 = Infinity;
                    for (const g of groups) {
                        const d = groupD(x, y, g);
                        if (d < d1) {
                            d2 = d1;
                            d1 = d;
                        } else if (d < d2) d2 = d;
                    }
                    const home = d1 + wob < isleR && d2 - d1 > 5;
                    const isle = islets.some((q) => Math.hypot(x - q.x, y - q.y) + wob * 0.6 < q.r);
                    wet = !home && !isle;
                    break;
                }
                default:
                    wet = water[i] > (style === 'arabia' ? 0.8 : 0.72);
            }
            if (near(x, y, style === 'mediterranean' ? 10 : naval ? 7 : 15)) wet = false;
            if ((style === 'highland' || style === 'rivers') && wet && near(x, y, 9)) wet = false;
            map.terr[i] =
                wet && shallow
                    ? T.SHALLOW
                    : wet
                      ? T.WATER
                      : dirt[i] > (desert ? 0.62 : 0.71) && edge > 1
                        ? T.DIRT
                        : T.GRASS;
        }
    // Beaches.
    for (let y = 0; y < n; y++)
        for (let x = 0; x < n; x++) {
            const i = y * n + x;
            if (map.terr[i] === T.WATER || map.terr[i] === T.SHALLOW) continue;
            let shore = false;
            for (let dy = -1; dy <= 1 && !shore; dy++)
                for (let dx = -1; dx <= 1; dx++)
                    if (map.inside(x + dx, y + dy) && map.terr[(y + dy) * n + x + dx] === T.WATER) {
                        shore = true;
                        break;
                    }
            if (shore) map.terr[i] = T.SAND;
        }

    map.label();
    const taken = new Uint8Array(n * n); // 1 = resource, 2 = keep clear, 3 = wall
    const place = (k: ResKind, x: number, y: number) => {
        if (!map.inside(x, y) || !map.land(x, y) || map.terr[y * n + x] === T.SHALLOW || taken[y * n + x]) return false;
        taken[y * n + x] = 1;
        res.push(new Resource(k, x, y));
        return true;
    };
    const clear = (x: number, y: number, rad: number) => {
        for (let dy = -rad; dy <= rad; dy++)
            for (let dx = -rad; dx <= rad; dx++)
                if (map.inside(x + dx, y + dy) && !taken[(y + dy) * n + x + dx] && dx * dx + dy * dy <= rad * rad + 1)
                    taken[(y + dy) * n + x + dx] = 2;
    };
    const cluster = (k: ResKind, cx: number, cy: number, count: number, force = false) => {
        const pts: [number, number][] = [[cx, cy]];
        let placed = 0,
            guard = 0;
        if (force && map.inside(cx, cy) && taken[cy * n + cx] === 2) taken[cy * n + cx] = 0;
        while (placed < count && guard++ < count * 30) {
            const [px, py] = pts[Math.floor(r() * pts.length)];
            const nx = px + Math.round(r() * 2 - 1),
                ny = py + Math.round(r() * 2 - 1);
            if (!map.inside(nx, ny)) continue;
            if (force && taken[ny * n + nx] === 2) taken[ny * n + nx] = 0;
            if (place(k, nx, ny)) {
                pts.push([nx, ny]);
                placed++;
            }
        }
    };
    const ring = (s: Start, d0: number, d1: number, toward?: number): [number, number] => {
        if (naval) {
            d1 = Math.min(d1, isleR - 3);
            d0 = Math.min(d0, d1 - 1);
        }
        const home = map.comp[(s.ty + 2) * n + s.tx + 2];
        for (let k = 0; k < 80; k++) {
            const ang2 = toward !== undefined && k < 40 ? toward + (r() - 0.5) * 1.6 : r() * Math.PI * 2,
                d = d0 + r() * (d1 - d0);
            const x = Math.round(s.tx + 2 + Math.cos(ang2) * d),
                y = Math.round(s.ty + 2 + Math.sin(ang2) * d);
            if (
                map.inside(x, y) &&
                map.land(x, y) &&
                map.comp[y * n + x] === home &&
                !taken[y * n + x] &&
                x > 2 &&
                y > 2 &&
                x < n - 3 &&
                y < n - 3
            )
                return [x, y];
        }
        return [s.tx + 2 + d0, s.ty + 2];
    };
    const outward = (s: Start) => Math.atan2(s.ty + 2 - c, s.tx + 2 - c);

    // Walled starts.
    for (const id of order) {
        const s = starts[id],
            sx = s.tx + 2,
            sy = s.ty + 2;
        if (style === 'arena' || style === 'fortress') {
            const rad = style === 'arena' ? 12 : 10,
                kind = style === 'arena' ? 'stone_wall' : 'palisade';
            const gapA = Math.atan2(c - sy, c - sx);
            for (let k = 0; k < 360; k++) {
                const a = (k / 360) * Math.PI * 2;
                const x = Math.round(sx + Math.cos(a) * rad),
                    y = Math.round(sy + Math.sin(a) * rad);
                const off = Math.abs(Math.atan2(Math.sin(a - gapA), Math.cos(a - gapA)));
                if (off < 0.16 || Math.abs(off - Math.PI) < 0.12) continue; // gates toward center and back
                if (!map.inside(x, y) || !map.land(x, y) || taken[y * n + x]) continue;
                taken[y * n + x] = 3;
                walls.push({ owner: id, kind, tx: x, ty: y });
            }
            clear(sx, sy, rad - 1);
        } else clear(sx, sy, naval ? 9 : 6);
    }

    // Per-player resources.
    for (const id of order) {
        const s = starts[id],
            out = outward(s);
        for (let k = 0; k < 4; k++) {
            const [x, y] = ring(s, 4, 6);
            taken[y * n + x] = 0;
            place('sheep', x, y);
        }
        const inner = style === 'arena' ? 1 : 0;
        const [bx, by] = ring(s, 7, 8);
        cluster('berry', bx, by, 6, true);
        const [gx, gy] = ring(s, 8, 10);
        cluster('gold', gx, gy, 7, true);
        const [sx2, sy2] = ring(s, 9, 11);
        cluster('stone', sx2, sy2, 5, true);
        if (style === 'fortress' || style === 'arena') {
            const [x, y] = ring(s, 6, 9);
            cluster('gold', x, y, 5, true);
            const [x2, y2] = ring(s, 6, 9);
            cluster('stone', x2, y2, 5, true);
        }
        const [g2x, g2y] = ring(s, 15 + inner * 2, 19, out);
        cluster('gold', g2x, g2y, 6);
        for (let k = 0; k < 2; k++) {
            const [x, y] = ring(s, 14, 20);
            cluster('deer', x, y, 3);
        }
        const woodline = style === 'arena' ? 0 : style === 'arabia' ? 22 : style === 'archipelago' ? 22 : 28;
        for (let k = 0; k < (naval ? 3 : 2) && woodline; k++) {
            const [x, y] = ring(s, 11, 14);
            cluster(map.desert ? 'tree' : r() < 0.5 ? 'tree' : 'pine', x, y, woodline);
        }
    }

    // Center features.
    if (style === 'gold_rush') {
        for (let k = 0; k < 4; k++) {
            const a = r() * 7,
                d = r() * 3;
            cluster('gold', Math.round(c + Math.cos(a) * d), Math.round(c + Math.sin(a) * d), 9);
        }
        for (let k = 0; k < 6; k++) wolves.push([(c + (r() - 0.5) * 8) * TILE, (c + (r() - 0.5) * 8) * TILE]);
        clear(Math.round(c), Math.round(c), 7);
        const gapA = r() * 7;
        for (let a = 0; a < Math.PI * 2; a += 0.02) {
            if (Math.abs(Math.sin((a - gapA) * 2)) < 0.22) continue; // four entrances
            for (const rr of [11, 12, 13])
                place('tree', Math.round(c + Math.cos(a) * rr), Math.round(c + Math.sin(a) * rr));
        }
    } else if (style !== 'mediterranean' && style !== 'oasis' && style !== 'highland' && style !== 'baltic' && !naval) {
        for (let k = 0; k < 2 + Math.floor(order.length / 2); k++) {
            const a = r() * 7,
                d = r() * n * 0.14;
            const x = Math.round(c + Math.cos(a) * d),
                y = Math.round(c + Math.sin(a) * d);
            if (map.land(x, y) && !near(x, y, 14)) cluster(k % 2 ? 'gold' : 'stone', x, y, 6);
        }
    }
    for (const q of islets) {
        const x = Math.round(q.x),
            y = Math.round(q.y);
        if (q.r > 9) {
            for (let k = 0; k < 5; k++) {
                const a = r() * 7,
                    d = r() * q.r * 0.6;
                cluster(k % 2 ? 'stone' : 'gold', Math.round(x + Math.cos(a) * d), Math.round(y + Math.sin(a) * d), 7);
            }
            for (let k = 0; k < 3; k++) {
                const a = r() * 7,
                    d = r() * q.r * 0.7;
                cluster('deer', Math.round(x + Math.cos(a) * d), Math.round(y + Math.sin(a) * d), 3);
            }
        } else cluster(r() < 0.6 ? 'gold' : 'stone', x, y, Math.round(q.r * 1.4));
    }
    if (style === 'oasis')
        for (let a = 0; a < Math.PI * 2; a += 0.05)
            for (const rr of [n * 0.07 + 1, n * 0.07 + 2.5])
                place('tree', Math.round(c + Math.cos(a) * rr), Math.round(c + Math.sin(a) * rr));

    // Black Forest: keep corridors from every start to the center open.
    if (style === 'black_forest') {
        for (const id of order) {
            const s = starts[id];
            for (let t = 0; t <= 1; t += 0.01) {
                const x = Math.round(s.tx + 2 + (c - s.tx - 2) * t + Math.sin(t * 9) * 3),
                    y = Math.round(s.ty + 2 + (c - s.ty - 2) * t + Math.cos(t * 7) * 3);
                clear(x, y, 2);
            }
        }
        clear(Math.round(c), Math.round(c), 8);
        for (const id of order) clear(starts[id].tx + 2, starts[id].ty + 2, 13);
    }

    // Forests from noise.
    const forestT =
        style === 'black_forest'
            ? 0.3
            : style === 'arena'
              ? 0.47
              : style === 'arabia'
                ? 0.68
                : style === 'oasis'
                  ? 0.7
                  : naval
                    ? 0.58
                    : 0.63;
    for (let y = 1; y < n - 1; y++)
        for (let x = 1; x < n - 1; x++) {
            const i = y * n + x,
                v = wood[i];
            const edge = Math.min(x, y, n - 1 - x, n - 1 - y) < 3;
            if (taken[i] || map.terr[i] === T.WATER || map.terr[i] === T.SHALLOW || map.terr[i] === T.SAND) continue;
            const arenaOut = style === 'arena' && !near(x, y, 14);
            if ((v > forestT || (arenaOut && v > 0.4) || (edge && v > 0.45)) && !near(x, y, style === 'arena' ? 14 : 9))
                place(map.desert ? 'tree' : v > forestT + 0.1 ? 'pine' : 'tree', x, y);
            else if (r() < 0.005 && map.terr[i] === T.GRASS && !near(x, y, 7)) place('tree', x, y);
        }

    // Relics far from everyone.
    const relics = 3 + Math.ceil(order.length / 2);
    for (let k = 0, guard = 0; k < relics && guard < 400; guard++) {
        const x = 4 + Math.floor(r() * (n - 8)),
            y = 4 + Math.floor(r() * (n - 8));
        if (!near(x, y, naval ? isleR + 2 : 18) && map.land(x, y) && !taken[y * n + x] && place('relic', x, y)) k++;
    }
    // Wolf packs out in the wilds.
    for (let k = 0, guard = 0; k < order.length * 2 && guard < 400; guard++) {
        const x = 4 + Math.floor(r() * (n - 8)),
            y = 4 + Math.floor(r() * (n - 8));
        if (near(x, y, naval ? isleR + 4 : 20) || !map.land(x, y) || taken[y * n + x] === 1) continue;
        for (let j = 0; j < 2 + Math.floor(r() * 2); j++) wolves.push([(x + r() * 2) * TILE, (y + r() * 2) * TILE]);
        k++;
    }
    // Shore fish.
    for (let y = 1; y < n - 1; y++)
        for (let x = 1; x < n - 1; x++) {
            if (map.terr[y * n + x] !== T.WATER || r() > 0.045 || taken[y * n + x]) continue;
            if (
                [
                    [1, 0],
                    [-1, 0],
                    [0, 1],
                    [0, -1],
                ].some(([dx, dy]) => map.terr[(y + dy) * n + x + dx] === T.SAND) &&
                !near(x, y, 6)
            ) {
                taken[y * n + x] = 1;
                res.push(new Resource('fish', x, y));
            }
        }

    // Deep-sea fish, away from any shore.
    for (let y = 3; y < n - 3; y++)
        for (let x = 3; x < n - 3; x++) {
            if (r() > (naval ? 0.012 : 0.006) || taken[y * n + x]) continue;
            let open = true;
            for (let dy = -3; dy <= 3 && open; dy++)
                for (let dx = -3; dx <= 3; dx++)
                    if (map.terr[(y + dy) * n + x + dx] !== T.WATER) {
                        open = false;
                        break;
                    }
            if (open) {
                taken[y * n + x] = 1;
                res.push(new Resource('deep_fish', x, y));
            }
        }

    // Boar: one or two per player just beyond the deer. Placed last so the rest of the map stays as it was.
    for (const id of order) {
        const s = starts[id],
            home = map.comp[(s.ty + 2) * n + s.tx + 2];
        for (let k = 0, tries = 0; k < (naval ? 1 : 2) && tries < 60; tries++) {
            const a = r() * Math.PI * 2,
                d = 11 + r() * 5,
                x = Math.round(s.tx + 2 + Math.cos(a) * d),
                y = Math.round(s.ty + 2 + Math.sin(a) * d);
            if (x > 2 && y > 2 && x < n - 3 && y < n - 3 && map.comp[y * n + x] === home && place('boar', x, y)) k++;
        }
    }
    // Ancient ruins in the wilds between the bases, to reward scouting.
    const far = (x: number, y: number) =>
        order.every((id) => Math.hypot(starts[id].tx + 2 - x, starts[id].ty + 2 - y) > 16);
    for (let k = 0, tries = 0; k < Math.ceil(order.length / 2) + 1 && tries < 300; tries++) {
        const x = 4 + Math.floor(r() * (n - 8)),
            y = 4 + Math.floor(r() * (n - 8));
        if (far(x, y) && map.comp[y * n + x] > 0 && place('ruins', x, y)) k++;
    }
    hills(map, r, style, starts, order);

    for (const s of res) if (s.type === 'tree' || s.type === 'pine') map.terr[s.ty * n + s.tx] = T.FOREST;

    // Make sure every start can reach the first one: carve through trees and water if needed.
    const blocked = () => {
        const b = new Uint8Array(n * n);
        for (const s of res) if (!s.loose && !s.dead) b[s.ty * n + s.tx] = 1;
        for (const w of walls) b[w.ty * n + w.tx] = 1;
        return b;
    };
    const flood = (from: Start[], b: Uint8Array) => {
        const comp = new Uint8Array(n * n),
            q = from.map((s) => (s.ty + 2) * n + s.tx + 2);
        for (const i of q) comp[i] = 1;
        while (q.length) {
            const cur = q.pop()!,
                cx = cur % n,
                cy = (cur / n) | 0;
            for (const [dx, dy] of [
                [1, 0],
                [-1, 0],
                [0, 1],
                [0, -1],
            ]) {
                const nx = cx + dx,
                    ny = cy + dy,
                    ni = ny * n + nx;
                if (map.land(nx, ny) && !b[ni] && !comp[ni]) {
                    comp[ni] = 1;
                    q.push(ni);
                }
            }
        }
        return comp;
    };
    // Land maps link everyone; island maps only link the members of each landmass.
    for (const g of naval ? groups : [list]) {
        const first = g[0];
        for (const s of g.slice(1)) {
            if (flood([first], blocked())[(s.ty + 2) * n + s.tx + 2]) continue;
            for (let t = 0; t <= 1; t += 0.004) {
                const cx = Math.round(s.tx + 2 + (first.tx - s.tx) * t),
                    cy = Math.round(s.ty + 2 + (first.ty - s.ty) * t);
                for (let dy = -1; dy <= 1; dy++)
                    for (let dx = -1; dx <= 1; dx++) {
                        const x = cx + dx,
                            y = cy + dy;
                        if (!map.inside(x, y)) continue;
                        const i = y * n + x;
                        if (map.terr[i] === T.WATER) map.terr[i] = T.SHALLOW;
                        for (const q of res) if (!q.loose && q.tx === x && q.ty === y) q.dead = true;
                    }
            }
        }
    }
    map.label();
    // Loose things (animals, relics) must sit where someone can walk to them.
    const comp = flood(
        [...list, ...islets.map((q) => ({ tx: Math.round(q.x) - 2, ty: Math.round(q.y) - 2 }))].filter((s) =>
            map.land(s.tx + 2, s.ty + 2),
        ),
        blocked(),
    );
    return {
        res: res.filter((s) => !s.dead && (!s.loose || comp[s.ty * n + s.tx])),
        starts,
        walls,
        wolves: wolves.filter(([x, y]) => comp[Math.floor(y / TILE) * n + Math.floor(x / TILE)]),
    };
}
