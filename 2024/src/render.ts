/*
 * Copyright (c) 2026 Bastiaan van der Plaat
 *
 * SPDX-License-Identifier: MIT
 */

import { BLDS, BldKind, TILE } from './defs';
import { Building, Decal, decalLife, Ent, foot, Resource, Unit } from './entities';
import { Biome, T } from './map';
import {
    bldOffset,
    bldSprite,
    canvas,
    initSprites,
    millSails,
    nature,
    RES,
    SAIL_REST,
    SAIL_Y,
    spriteSize,
    Team,
} from './sprites';
import { rng, shade } from './util';
import { drawDot, drawRelic, drawUnit, SKIN } from './unitart';
import { World } from './world';

type C = CanvasRenderingContext2D;

export interface Camera {
    x: number;
    y: number;
    z: number;
    w: number;
    h: number;
}
export interface Marker {
    x: number;
    y: number;
    t: number;
    color: string;
}
export type MinimapMode = 'all' | 'units' | 'res';
export interface Ghost {
    kind: BldKind;
    tiles: [number, number][];
    ok: boolean[];
    vert?: boolean; // a gate across a north-south wall line
}

const CH = 16; // terrain chunk size in tiles
// Chunks cx0..cx1 x cy0..cy1, nearest the middle of the view first: what is looked at is baked first.
const around = (cam: Camera, x0: number, y0: number, x1: number, y1: number) => {
    const mx = (cam.x + cam.w / cam.z / 2) / TILE / CH - 0.5,
        my = (cam.y + cam.h / cam.z / 2) / TILE / CH - 0.5,
        out: [number, number][] = [];
    for (let cy = y0; cy <= y1; cy++) for (let cx = x0; cx <= x1; cx++) out.push([cx, cy]);
    return out.sort((a, b) => Math.hypot(a[0] - mx, a[1] - my) - Math.hypot(b[0] - mx, b[1] - my));
};
const PROP = new Set(['tree', 'pine', 'gold', 'stone', 'berry']); // static resources
const PAD = 64; // room around a baked prop chunk for tree crowns
// Ground colours and tufts of each look of the land.
const PALETTES: Record<
    Biome,
    { grass: string; dirt: string; forest: string; sand: string; tuft: string; tuft2: string }
> = {
    grass: {
        grass: '#7cbd52',
        dirt: '#c2a06a',
        forest: '#5c9a3e',
        sand: '#e6d397',
        tuft: 'rgba(40,90,20,0.35)',
        tuft2: 'rgba(200,240,140,0.3)',
    },
    desert: {
        grass: '#d4bb7c',
        dirt: '#c0955c',
        forest: '#b59f62',
        sand: '#ead9a4',
        tuft: 'rgba(120,96,40,0.35)',
        tuft2: 'rgba(255,240,190,0.3)',
    },
    snow: {
        grass: '#e6edf2',
        dirt: '#c4c3bf',
        forest: '#8fa39d',
        sand: '#d3dde2',
        tuft: 'rgba(100,125,150,0.3)',
        tuft2: 'rgba(255,255,255,0.6)',
    },
};
// Tree sprites of each look: [leafy trees, pines]. In the desert every tree is a palm.
const TREES: Record<Biome, [HTMLCanvasElement[], HTMLCanvasElement[]]> = {
    grass: [nature.tree, nature.pine],
    desert: [nature.palm, nature.palm],
    snow: [nature.snowTree, nature.snowPine],
};

export class Renderer {
    private chunks = new Map<number, HTMLCanvasElement>();
    private halves = new Map<number, HTMLCanvasElement>();
    // Far zoom: trees, mines and bushes of a chunk baked at half scale, rebaked when what is left in it changes look.
    private props = new Map<number, { cv: HTMLCanvasElement; left: number; S: number }>();
    private sharp = new Map<number, { cv: HTMLCanvasElement; S: number }>(); // terrain chunks baked finer, while in view
    private depth!: Float32Array;
    mini!: HTMLCanvasElement;
    fog: HTMLCanvasElement;
    fogCtx: C;
    fogImg: ImageData;
    markers: Marker[] = [];

    constructor(public w: World) {
        initSprites();
        const n = w.n;
        [this.fog, this.fogCtx] = canvas(n, n);
        this.fogImg = this.fogCtx.createImageData(n, n);
        this.bakeTerrain();
    }

    team(owner: number): Team {
        return this.w.players[owner];
    }

    private bakeTerrain() {
        const w = this.w,
            n = w.n,
            m = w.map;
        // Distance from land, for water depth shading.
        this.depth = new Float32Array(n * n).fill(9);
        for (let y = 0; y < n; y++)
            for (let x = 0; x < n; x++)
                if (m.land(x, y) && m.terr[y * n + x] !== T.SHALLOW)
                    for (let dy = -3; dy <= 3; dy++)
                        for (let dx = -3; dx <= 3; dx++) {
                            if (!m.inside(x + dx, y + dy)) continue;
                            const i = (y + dy) * n + x + dx;
                            this.depth[i] = Math.min(this.depth[i], Math.hypot(dx, dy));
                        }
        const pal = this.pal();
        const [mc, mx] = canvas(n, n);
        for (let y = 0; y < n; y++)
            for (let x = 0; x < n; x++) {
                const t = m.terr[y * n + x];
                const col =
                    t === T.WATER
                        ? '#3d7fb8'
                        : t === T.SHALLOW
                          ? '#6fb3d6'
                          : t === T.SAND
                            ? pal.sand
                            : t === T.DIRT
                              ? pal.dirt
                              : t === T.FOREST
                                ? pal.forest
                                : pal.grass;
                // Hills read on the minimap too: higher ground lighter, slopes lit from the top-left.
                const h = (xx: number, yy: number) =>
                    m.height[Math.min(n - 1, Math.max(0, yy)) * n + Math.min(n - 1, Math.max(0, xx))];
                const lift =
                    t === T.WATER || t === T.SHALLOW
                        ? 0
                        : (h(x, y) - 0.3) * 0.22 + (h(x - 1, y - 1) - h(x + 1, y + 1)) * -0.9;
                mx.fillStyle = lift ? shade(col, Math.max(-0.3, Math.min(0.3, lift))) : col;
                mx.fillRect(x, y, 1, 1);
            }
        this.mini = mc;
    }

    private pal() {
        return PALETTES[this.w.map.biome];
    }

    // Terrain is baked lazily in chunks of CH tiles (plus a margin so blur and blobs blend across seams).
    private halfChunk(cx: number, cy: number) {
        const key = cy * 1000 + cx;
        let cv = this.halves.get(key);
        if (!cv) {
            const full = this.chunk(cx, cy);
            let c: C;
            [cv, c] = canvas(full.width / 2, full.height / 2);
            c.imageSmoothingQuality = 'high';
            c.drawImage(full, 0, 0, cv.width, cv.height);
            this.halves.set(key, cv);
        }
        return cv;
    }

    private chunk(cx: number, cy: number) {
        const key = cy * 1000 + cx;
        let cv = this.chunks.get(key);
        if (!cv) this.chunks.set(key, (cv = this.bakeChunk(cx, cy, 1)));
        return cv;
    }

    // Pixels per world pixel to bake cached art at for this view: what the screen shows, in half steps, so
    // zoomed in on a sharp screen it stays crisp, and zoomed out it costs little.
    private bakeScale(cam: Camera) {
        const dpr = Math.min(2, devicePixelRatio || 1);
        return Math.min(RES, Math.max(0.5, Math.ceil(cam.z * dpr * 2) / 2));
    }

    private bakeChunk(cx: number, cy: number, S: number) {
        const key = cy * 1000 + cx;
        const w = this.w,
            n = w.n,
            m = w.map,
            M = 2,
            pal = this.pal();
        const x0 = cx * CH - M,
            y0 = cy * CH - M,
            span = CH + M * 2;
        const [cv, c] = canvas(span * TILE * S, span * TILE * S);
        c.scale(S, S);
        c.translate(-x0 * TILE, -y0 * TILE);
        const r = rng(w.cfg.seed * 31 + key);
        const each = (fn: (x: number, y: number, t: T) => void) => {
            for (let y = Math.max(0, y0); y < Math.min(n, y0 + span); y++)
                for (let x = Math.max(0, x0); x < Math.min(n, x0 + span); x++) fn(x, y, m.terr[y * n + x] as T);
        };
        c.fillStyle = '#3d8bc4';
        c.fillRect(x0 * TILE, y0 * TILE, span * TILE, span * TILE);
        each((x, y, t) => {
            if (t !== T.WATER && t !== T.SHALLOW) return;
            const d = Math.min(this.depth[y * n + x], 4) / 4;
            c.fillStyle = t === T.SHALLOW ? '#78bedd' : shade('#3d8bc4', 0.28 - d * 0.32);
            c.fillRect(x * TILE, y * TILE, TILE, TILE);
        });
        const blur = (px: number) => {
            c.save();
            c.setTransform(1, 0, 0, 1, 0, 0);
            c.filter = `blur(${px * S}px)`;
            c.drawImage(cv, 0, 0);
            c.restore();
        };
        blur(10);
        const disc = (x: number, y: number, rad: number, col: string) => {
            c.fillStyle = col;
            c.beginPath();
            c.arc((x + 0.5) * TILE, (y + 0.5) * TILE, rad, 0, 7);
            c.fill();
        };
        const landish = (t: T) => t !== T.WATER && t !== T.SHALLOW;
        each((x, y, t) => {
            if (landish(t)) disc(x, y, TILE * 0.95, pal.sand);
        });
        each((x, y, t) => {
            if (!landish(t) || t === T.SAND) return;
            disc(x, y, TILE * 0.85, shade(pal.grass, (m.tone[y * n + x] - 0.5) * 0.3));
        });
        for (const kind of [T.DIRT, T.FOREST])
            each((x, y, t) => {
                if (t === kind)
                    disc(
                        x,
                        y,
                        TILE * (kind === T.FOREST ? 0.9 : 0.75),
                        shade(kind === T.DIRT ? pal.dirt : pal.forest, (m.tone[y * n + x] - 0.5) * 0.3),
                    );
            });
        blur(4);
        // Hills: one pixel of light or shade per tile, scaled up smoothly. Slopes facing the top-left are lit.
        const ht = (x: number, y: number) =>
            m.height[Math.min(n - 1, Math.max(0, y)) * n + Math.min(n - 1, Math.max(0, x))];
        const [hc, hx] = canvas(span, span),
            img = hx.createImageData(span, span);
        each((x, y, t) => {
            if (!landish(t)) return;
            const slope = (ht(x - 1, y - 1) - ht(x + 1, y + 1)) * 2,
                i = ((y - y0) * span + x - x0) * 4,
                lit = slope < 0;
            img.data.set(lit ? [255, 248, 210] : [40, 32, 12], i);
            img.data[i + 3] = Math.min(80, Math.abs(slope) * 255 * (lit ? 0.8 : 1));
        });
        hx.putImageData(img, 0, 0);
        c.imageSmoothingEnabled = true;
        c.drawImage(hc, x0 * TILE, y0 * TILE, span * TILE, span * TILE);
        // Texture: tufts, flowers, pebbles (only inside this chunk, so nothing doubles up at seams).
        each((x, y, t) => {
            if (!landish(t) || x < cx * CH || y < cy * CH || x >= (cx + 1) * CH || y >= (cy + 1) * CH) return;
            const px = x * TILE,
                py = y * TILE;
            for (let k = 0; k < 4; k++) {
                const ox = px + r() * TILE,
                    oy = py + r() * TILE;
                if (t === T.GRASS || t === T.FOREST) {
                    c.strokeStyle = r() < 0.5 ? pal.tuft : pal.tuft2;
                    c.lineWidth = 1;
                    c.beginPath();
                    c.moveTo(ox, oy);
                    c.lineTo(ox - 1.5, oy - 4);
                    c.moveTo(ox + 1.5, oy);
                    c.lineTo(ox + 2.5, oy - 3.5);
                    c.stroke();
                } else {
                    c.fillStyle = 'rgba(90,60,30,0.25)';
                    c.beginPath();
                    c.arc(ox, oy, 0.8 + r(), 0, 7);
                    c.fill();
                }
            }
            if (t === T.GRASS && r() < { grass: 0.05, desert: 0.01, snow: 0 }[m.biome]) {
                const col = ['#fff4f0', '#ffe066', '#f49ac1', '#b9a6ff'][Math.floor(r() * 4)];
                const ox = px + r() * TILE,
                    oy = py + r() * TILE;
                for (let k = 0; k < 3; k++) {
                    c.fillStyle = col;
                    c.beginPath();
                    c.arc(ox + (r() - 0.5) * 8, oy + (r() - 0.5) * 8, 1.6, 0, 7);
                    c.fill();
                }
            }
            if (t === T.GRASS && r() < 0.012) {
                c.fillStyle = '#9ca0a3';
                c.beginPath();
                c.ellipse(px + r() * TILE, py + r() * TILE, 3, 2, 0, 0, 7);
                c.fill();
            }
        });
        return cv;
    }

    private drawTerrain(c: C, cam: Camera) {
        const n = this.w.n;
        const x0 = Math.max(0, Math.floor(cam.x / TILE / CH)),
            y0 = Math.max(0, Math.floor(cam.y / TILE / CH));
        const x1 = Math.min(Math.ceil(n / CH) - 1, Math.floor((cam.x + cam.w / cam.z) / TILE / CH));
        const y1 = Math.min(Math.ceil(n / CH) - 1, Math.floor((cam.y + cam.h / cam.z) / TILE / CH));
        let budget = 4;
        const last = Math.ceil(n / CH) - 1,
            S = Math.min(2, this.bakeScale(cam)); // finer ground once the screen shows more than 1x, up to 2x
        // Fine bakes are big: only those in view, and the ring of chunks around it, are kept.
        const near = (k: number) =>
            k % 1000 >= x0 - 1 &&
            k % 1000 <= x1 + 1 &&
            Math.floor(k / 1000) >= y0 - 1 &&
            Math.floor(k / 1000) <= y1 + 1;
        for (const k of this.sharp.keys()) if (S <= 1 || !near(k)) this.sharp.delete(k);
        for (const [cx, cy] of around(cam, x0, y0, x1, y1)) {
            const ready = this.chunks.has(cy * 1000 + cx);
            if (!ready && budget <= 0) {
                // Not baked yet: show a soft low-res stand-in this frame.
                c.imageSmoothingEnabled = true;
                const sw = Math.min(CH, n - cx * CH),
                    sh = Math.min(CH, n - cy * CH);
                c.drawImage(this.mini, cx * CH, cy * CH, sw, sh, cx * CH * TILE, cy * CH * TILE, sw * TILE, sh * TILE);
                continue;
            }
            if (!ready) budget--;
            // Overlap neighbours by a pixel against hairline seams when zoomed, but never past the map edge
            // (no clip: a clip region makes every draw slow in Firefox).
            // Zoomed far out, a half-size copy saves the browser from shrinking the full chunk every frame.
            // Made a few per frame, so zooming out does not stall on all of them at once.
            // Zoomed in, a finer bake (made a few per frame too) in place of the plain one.
            const key = cy * 1000 + cx,
                half = cam.z < 0.55 && (this.halves.has(key) || budget-- > 0);
            let sharp = this.sharp.get(key);
            if (S > 1 && (sharp?.S ?? 0) < S && budget-- > 0)
                this.sharp.set(key, (sharp = { cv: this.bakeChunk(cx, cy, S), S }));
            const cv = sharp ? sharp.cv : half ? this.halfChunk(cx, cy) : this.chunk(cx, cy),
                k = sharp ? sharp.S : half ? 0.5 : 1,
                M = 2 * k,
                l = cx ? 1 : 0,
                t = cy ? 1 : 0;
            const w = Math.min(CH, n - cx * CH) * TILE + l + (cx < last ? 1 : 0),
                h = Math.min(CH, n - cy * CH) * TILE + t + (cy < last ? 1 : 0);
            c.drawImage(
                cv,
                M * TILE - l * k,
                M * TILE - t * k,
                w * k,
                h * k,
                cx * CH * TILE - l,
                cy * CH * TILE - t,
                w,
                h,
            );
        }
        // Time to spare this frame: one chunk of the ring around the view is made fine ahead, so panning does
        // not show blurry ground while it catches up.
        if (S > 1 && budget > 0)
            for (const [cx, cy] of around(
                cam,
                Math.max(0, x0 - 1),
                Math.max(0, y0 - 1),
                Math.min(last, x1 + 1),
                Math.min(last, y1 + 1),
            )) {
                const key = cy * 1000 + cx;
                if ((this.sharp.get(key)?.S ?? 0) >= S) continue;
                this.sharp.set(key, { cv: this.bakeChunk(cx, cy, S), S });
                return;
            }
    }

    private drawProps(c: C, cam: Camera) {
        const w = this.w,
            n = w.n,
            cols = Math.ceil(n / CH),
            left = new Map<number, number>();
        for (const r of w.res)
            if (PROP.has(r.type)) {
                const k = Math.floor(r.ty / CH) * 1000 + Math.floor(r.tx / CH),
                    look =
                        r.type === 'tree' || r.type === 'pine'
                            ? r.amount < 100
                                ? 2
                                : 1
                            : Math.ceil(r.amount / 40) + 1;
                left.set(k, (left.get(k) ?? 0) + look);
            }
        const x0 = Math.max(0, Math.floor(cam.x / TILE / CH)),
            y0 = Math.max(0, Math.floor((cam.y - 80) / TILE / CH));
        const x1 = Math.min(cols - 1, Math.floor((cam.x + cam.w / cam.z) / TILE / CH)),
            y1 = Math.min(cols - 1, Math.floor((cam.y + cam.h / cam.z + 80) / TILE / CH));
        let budget = 3;
        const S = this.bakeScale(cam);
        // Zoomed in, the trees, rocks and bushes in view are drawn one by one from their sharp sprites.
        if (S > 1) {
            const v = (r: { x: number; y: number }) =>
                r.x > cam.x - 2 * TILE &&
                r.y > cam.y - TILE &&
                r.x < cam.x + cam.w / cam.z + 2 * TILE &&
                r.y < cam.y + cam.h / cam.z + 3 * TILE;
            for (const r of w.res.filter((r) => PROP.has(r.type) && v(r)).sort((a, b) => a.y - b.y))
                this.drawRes(c, r, 0);
            return;
        }
        // Baked from the middle of the view outward, drawn top to bottom (crowns overlap the chunk above).
        for (const [cx, cy] of around(cam, x0, y0, x1, y1)) {
            const k = cy * 1000 + cx,
                cnt = left.get(k) ?? 0,
                p = this.props.get(k);
            if (!p || ((p.left !== cnt || p.S !== S) && budget-- > 0)) this.bakeProps(cx, cy, cnt, S); // else stale a frame
        }
        for (let cy = y0; cy <= y1; cy++)
            for (let cx = x0; cx <= x1; cx++) {
                const p = this.props.get(cy * 1000 + cx);
                if (p && p.left)
                    c.drawImage(
                        p.cv,
                        cx * CH * TILE - PAD,
                        cy * CH * TILE - PAD,
                        CH * TILE + PAD * 2,
                        CH * TILE + PAD * 2,
                    );
            }
    }

    private bakeProps(cx: number, cy: number, cnt: number, S: number) {
        const [cv, c] = canvas((CH * TILE + PAD * 2) * S, (CH * TILE + PAD * 2) * S);
        c.scale(S, S);
        c.translate(PAD - cx * CH * TILE, PAD - cy * CH * TILE);
        const mine = this.w.res
            .filter((r) => PROP.has(r.type) && Math.floor(r.tx / CH) === cx && Math.floor(r.ty / CH) === cy)
            .sort((a, b) => a.y - b.y);
        for (const r of mine) this.drawRes(c, r, 0); // the fog layer hides what is unexplored
        const p = { cv, left: cnt, S };
        this.props.set(cy * 1000 + cx, p);
        return p;
    }

    updateFog() {
        const v = this.w.vis,
            d = this.fogImg.data;
        for (let i = 0; i < v.length; i++) {
            d[i * 4] = 12;
            d[i * 4 + 1] = 16;
            d[i * 4 + 2] = 14;
            d[i * 4 + 3] = v[i] === 2 ? 0 : v[i] === 1 ? 120 : 255;
        }
        this.fogCtx.putImageData(this.fogImg, 0, 0);
    }

    explored(e: Ent) {
        const w = this.w,
            tx = Math.floor(e.x / TILE),
            ty = Math.floor(e.y / TILE);
        return w.revealAll || w.vis[ty * w.n + tx] > 0;
    }

    draw(c: C, cam: Camera, t: number, sel: Set<Ent>, hover: Ent | null, ghost: Ghost | null) {
        const w = this.w;
        c.save();
        c.fillStyle = '#0c100e';
        c.fillRect(0, 0, cam.w, cam.h);
        c.scale(cam.z, cam.z);
        c.translate(-cam.x, -cam.y);
        const vx0 = cam.x - 80,
            vy0 = cam.y - 80,
            vx1 = cam.x + cam.w / cam.z + 80,
            vy1 = cam.y + cam.h / cam.z + 120;
        const inView = (x: number, y: number) => x > vx0 && x < vx1 && y > vy0 && y < vy1;
        c.imageSmoothingEnabled = true;
        this.drawTerrain(c, cam);
        this.drawWater(c, cam, t);

        // Flat things: farms, decals, selection rings.
        for (const b of w.blds) if (b.type === 'farm' && inView(b.x, b.y) && this.explored(b)) this.drawFarm(c, b);
        for (const d of w.decals) if (inView(d.x, d.y) && this.explored(d as unknown as Ent)) this.drawDecal(c, d);
        for (const e of sel) this.drawRing(c, e, true);
        if (hover && !sel.has(hover)) this.drawRing(c, hover, false);

        // Depth sorted objects. Zoomed far out, units are a few pixels big and static props come from baked layers.
        const far = cam.z < 0.55;
        if (far) this.drawProps(c, cam);
        const list: { y: number; e: Ent }[] = [];
        for (const r of w.res)
            if (inView(r.x, r.y) && (r.animal ? w.visibleTo(r) : this.explored(r)) && !(far && PROP.has(r.type)))
                list.push({ y: r.y + (r.animal ? 0 : 10), e: r });
        for (const b of w.blds)
            if (b.type !== 'farm' && inView(b.x, b.y) && (b.owner === 1 || this.explored(b)))
                list.push({ y: (b.ty + b.h) * TILE, e: b });
        for (const u of w.units)
            if (!u.garrisoned && inView(u.x, u.y) && (u.owner === 1 || w.visibleTo(u))) list.push({ y: u.y, e: u });
        list.sort((a, b) => a.y - b.y);
        for (const { e } of list) {
            if (e instanceof Unit)
                far && e.def.tag !== 'ship'
                    ? drawDot(c, e, this.team(e.owner))
                    : drawUnit(c, e, this.team(e.owner), w.time);
            else if (e instanceof Building) this.drawBuilding(c, e, t);
            else this.drawRes(c, e as Resource, t);
        }

        // Projectiles.
        for (const p of w.proj) {
            if (p.t < 0 || !inView(p.x, p.y)) continue;
            const k = Math.min(1, p.t / p.dur),
                d = Math.hypot(p.tx - p.sx, p.ty - p.sy);
            const z = Math.sin(k * Math.PI) * (p.kind === 'stone' ? d * 0.35 : d * 0.18) + (1 - k) * 8;
            c.fillStyle = 'rgba(0,0,0,0.25)';
            c.beginPath();
            c.ellipse(p.x, p.y, 2.5, 1.2, 0, 0, 7);
            c.fill();
            if (p.kind === 'axe') {
                c.save();
                c.translate(p.x, p.y - z);
                c.rotate(p.t * 18);
                c.strokeStyle = '#6b4a2b';
                c.lineWidth = 1.6;
                c.beginPath();
                c.moveTo(-5, 0);
                c.lineTo(5, 0);
                c.stroke();
                c.fillStyle = '#c9d0d7';
                c.beginPath();
                c.moveTo(3, -1);
                c.lineTo(7, -4);
                c.lineTo(7, 3);
                c.closePath();
                c.fill();
                c.restore();
            } else if (p.kind === 'stone') {
                c.fillStyle = '#7d756a';
                c.beginPath();
                c.arc(p.x, p.y - z, 4, 0, 7);
                c.fill();
                c.fillStyle = '#a69e8e';
                c.beginPath();
                c.arc(p.x - 1, p.y - z - 1, 2, 0, 7);
                c.fill();
            } else {
                const dz = (Math.cos(k * Math.PI) * (d * 0.18) * Math.PI) / p.dur;
                const ang = Math.atan2((p.ty - p.sy) / p.dur - dz, (p.tx - p.sx) / p.dur);
                c.save();
                c.translate(p.x, p.y - z);
                c.rotate(ang);
                c.strokeStyle = '#5b3f22';
                c.lineWidth = 1.4;
                c.beginPath();
                c.moveTo(-7, 0);
                c.lineTo(5, 0);
                c.stroke();
                c.fillStyle = '#e8e2d0';
                c.fillRect(-8, -1.5, 3, 3);
                c.fillStyle = '#9aa3ad';
                c.beginPath();
                c.moveTo(5, -2);
                c.lineTo(9, 0);
                c.lineTo(5, 2);
                c.fill();
                c.restore();
            }
        }
        // Particles.
        for (const p of w.parts) {
            if (!inView(p.x, p.y)) continue;
            const a = Math.max(0, p.life / p.max);
            if (p.kind === 'text') {
                c.globalAlpha = Math.min(1, a * 2);
                c.font = `700 ${p.size}px "Alegreya Sans", sans-serif`;
                c.textAlign = 'center';
                c.lineWidth = 3;
                c.strokeStyle = 'rgba(30,20,10,0.8)';
                c.strokeText(p.text!, p.x, p.y);
                c.fillStyle = p.color;
                c.fillText(p.text!, p.x, p.y);
            } else if (p.kind === 'smoke') {
                c.globalAlpha = a * 0.55;
                c.fillStyle = p.color;
                c.beginPath();
                c.arc(p.x, p.y, p.size, 0, 7);
                c.fill();
            } else {
                c.globalAlpha = Math.min(1, a * 1.5);
                c.fillStyle = p.color;
                c.beginPath();
                c.arc(p.x, p.y - p.z, p.size, 0, 7);
                c.fill();
            }
        }
        c.globalAlpha = 1;

        // Fog of war.
        if (!w.revealAll) {
            c.imageSmoothingEnabled = true;
            // Stretch the edge fog over the margin too, so tree crowns past the map border stay hidden.
            const n = w.n,
                s = n * TILE;
            for (const dy of [-1, 0, 1])
                for (const dx of [-1, 0, 1])
                    c.drawImage(
                        this.fog,
                        dx > 0 ? n - 1 : 0,
                        dy > 0 ? n - 1 : 0,
                        dx ? 1 : n,
                        dy ? 1 : n,
                        dx < 0 ? -PAD : dx > 0 ? s : 0,
                        dy < 0 ? -PAD : dy > 0 ? s : 0,
                        dx ? PAD : s,
                        dy ? PAD : s,
                    );
        }

        // Health bars for selected / damaged.
        for (const u of w.units) {
            if (u.garrisoned || !inView(u.x, u.y) || !(u.owner === 1 || w.visibleTo(u))) continue;
            const max = w.uMax(u);
            if (sel.has(u) || u === hover || u.hp < max)
                this.bar(c, u.x, u.y - u.radius - 14, 18, u.hp / max, sel.has(u) || u === hover);
        }
        for (const b of w.blds) {
            if (!inView(b.x, b.y) || !(sel.has(b) || b === hover || (b.hp < w.bMax(b) && this.explored(b)))) continue;
            const off = bldOffset(b.type);
            this.bar(c, b.x, b.ty * TILE - off.y + 10, Math.min(60, b.w * 18), b.hp / w.bMax(b), sel.has(b));
            if (!b.built)
                this.bar(c, b.x, b.ty * TILE - off.y + 16, Math.min(60, b.w * 18), b.progress, true, '#ffd84a');
        }
        // Rally points.
        for (const e of sel)
            if (e instanceof Building && e.rally && e.owner === 1) this.flag(c, e.rally.x, e.rally.y, t, this.team(1));
        for (const e of sel) if (e instanceof Unit && e.owner === 1) this.route(c, e, t);
        // Move markers.
        for (const m of this.markers) {
            const k = (t - m.t) / 0.6;
            if (k > 1) continue;
            c.strokeStyle = m.color;
            c.globalAlpha = 1 - k;
            c.lineWidth = 2;
            c.beginPath();
            c.ellipse(m.x, m.y, 12 * (1 - k * 0.6), 6 * (1 - k * 0.6), 0, 0, 7);
            c.stroke();
            c.globalAlpha = 1;
        }
        this.markers = this.markers.filter((m) => t - m.t < 0.6);
        if (ghost) this.drawGhost(c, ghost);
        c.restore();
    }

    private drawWater(c: C, cam: Camera, t: number) {
        const w = this.w,
            n = w.n;
        const x0 = Math.max(0, Math.floor(cam.x / TILE)),
            y0 = Math.max(0, Math.floor(cam.y / TILE));
        const x1 = Math.min(n - 1, Math.ceil((cam.x + cam.w / cam.z) / TILE)),
            y1 = Math.min(n - 1, Math.ceil((cam.y + cam.h / cam.z) / TILE));
        c.strokeStyle = 'rgba(255,255,255,0.22)';
        c.lineWidth = 1.4;
        c.beginPath();
        for (let y = y0; y <= y1; y++)
            for (let x = x0; x <= x1; x++) {
                if (w.map.terr[y * n + x] !== T.WATER || (x * 7 + y * 13) % 5) continue;
                const ph = t * 1.4 + x * 0.9 + y * 1.7,
                    s = Math.sin(ph);
                if (s < 0.2) continue;
                const px = x * TILE + 8 + Math.sin(ph * 0.3) * 6,
                    py = y * TILE + 16;
                c.moveTo(px, py);
                c.quadraticCurveTo(px + 5, py - 3 * s, px + 10, py);
            }
        c.stroke();
    }

    // Farms change look only with growth and construction, so each stage is drawn once and reused.
    private farms = new Map<string, HTMLCanvasElement>();
    private drawFarm(c: C, b: Building) {
        const full = b.built ? Math.round(Math.min(1, b.food / 250) * 8) / 8 : Math.round(b.progress * 0.3 * 8) / 8;
        const rows = b.built ? 7 : Math.min(7, Math.floor(b.progress * 7) + 1),
            key = `${b.built}${full}${rows}`;
        let cv = this.farms.get(key);
        if (!cv) {
            const s = b.size * TILE;
            let f: C;
            [cv, f] = canvas(s * 2, s * 2);
            f.scale(2, 2);
            f.fillStyle = b.built ? '#93653a' : 'rgba(147,101,58,0.6)';
            f.beginPath();
            f.roundRect(2, 2, s - 4, s - 4, 4);
            f.fill();
            for (let row = 0; row < 7; row++) {
                const ry = 7 + row * 13;
                f.fillStyle = '#7a522c';
                f.fillRect(5, ry + 6, s - 10, 2);
                if (row >= rows) continue;
                f.fillStyle = full > 0.45 ? (row % 2 ? '#e8c75a' : '#dcb84a') : '#8fc458';
                for (let k = 0; k < 9; k++) {
                    f.beginPath();
                    f.ellipse(8 + k * 10 + (row % 2) * 4, ry + 4, 2.4, (2 + full * 5) * 0.6, 0, 0, 7);
                    f.fill();
                }
            }
            f.strokeStyle = '#6b4a2b';
            f.lineWidth = 1.5;
            f.strokeRect(2, 2, s - 4, s - 4);
            this.farms.set(key, cv);
        }
        c.drawImage(cv, b.tx * TILE, b.ty * TILE, b.size * TILE, b.size * TILE);
    }

    private drawDecal(c: C, d: Decal) {
        const a = Math.max(0, 1 - d.t / decalLife(d));
        c.globalAlpha = a;
        if (d.kind === 'rubble') {
            const r = rng(Math.floor(d.x * 7 + d.y));
            const s = d.size * TILE;
            c.fillStyle = 'rgba(60,50,40,0.4)';
            c.beginPath();
            c.ellipse(d.x, d.y, s * 0.5, s * 0.42, 0, 0, 7);
            c.fill();
            for (let i = 0; i < d.size * 12; i++) {
                c.fillStyle = ['#8a8175', '#6f675d', '#a39a8b', '#5a3b22'][Math.floor(r() * 4)];
                c.beginPath();
                c.ellipse(
                    d.x + (r() - 0.5) * s * 0.85,
                    d.y + (r() - 0.5) * s * 0.75,
                    2 + r() * 4,
                    1.5 + r() * 3,
                    r() * 3,
                    0,
                    7,
                );
                c.fill();
            }
            // Collapse: the building shakes and sinks into its rubble.
            if (d.bld && d.t < 1.4) {
                const k = d.t / 1.4,
                    sp = bldSprite(d.bld, this.team(d.owner ?? 0), d.age),
                    off = bldOffset(d.bld),
                    z = spriteSize(sp),
                    h = z.h * (1 - k);
                const x = d.x - s / 2 - off.x + Math.sin(d.t * 70) * 2.5 * (1 - k),
                    y = d.y - s / 2 - off.y + z.h * k;
                c.globalAlpha = 1 - k * 0.6;
                c.drawImage(sp, 0, 0, sp.width, h * RES, x, y, z.w, h);
            }
        } else {
            // Topple over during the first moment, then lie still while the blood pool spreads.
            const k = Math.min(1, d.t / 0.35),
                fall = 1 - (1 - k) * (1 - k);
            c.save();
            c.translate(d.x, d.y - (1 - fall) * 4);
            c.rotate(d.facing + (Math.PI / 2) * fall);
            c.fillStyle = 'rgba(120,20,20,0.45)';
            c.beginPath();
            c.ellipse(2, 2, d.size * 1.3 * Math.min(1, d.t / 1.5), d.size * 0.8 * Math.min(1, d.t / 1.5), 0.3, 0, 7);
            c.fill();
            if (d.kind === 'wolf') {
                c.fillStyle = '#7d8187';
                c.beginPath();
                c.ellipse(0, 0, 4, 9, 0, 0, 7);
                c.fill();
                c.restore();
                c.globalAlpha = 1;
                return;
            }
            if (d.kind === 'horse') {
                c.fillStyle = '#6b4626';
                c.beginPath();
                c.ellipse(0, 0, 11, 5, 0, 0, 7);
                c.fill();
            }
            c.fillStyle = shade(d.color, -0.2);
            c.beginPath();
            c.ellipse(0, -2, 4, 6, 0, 0, 7);
            c.fill();
            c.fillStyle = SKIN[0];
            c.beginPath();
            c.arc(0, -8, 2.6, 0, 7);
            c.fill();
            c.restore();
        }
        c.globalAlpha = 1;
    }

    private drawRing(c: C, e: Ent, solid: boolean) {
        const col =
            e.owner === 1 ? '#7dff7a' : e.owner === 0 ? '#ffe680' : this.w.ally(1, e.owner) ? '#7fd7ff' : '#ff6b5e';
        c.strokeStyle = col;
        c.lineWidth = solid ? 1.8 : 1;
        c.globalAlpha = solid ? 0.95 : 0.6;
        if (e instanceof Building) {
            const x = e.tx * TILE,
                y = e.ty * TILE,
                sw = e.w * TILE,
                sh = e.h * TILE,
                k = Math.min(12, Math.min(sw, sh) / 4);
            c.beginPath();
            for (const [cx, cy, dx, dy] of [
                [x, y, 1, 1],
                [x + sw, y, -1, 1],
                [x, y + sh, 1, -1],
                [x + sw, y + sh, -1, -1],
            ]) {
                c.moveTo(cx + dx * k, cy);
                c.lineTo(cx, cy);
                c.lineTo(cx, cy + dy * k);
            }
            c.stroke();
        } else {
            const r = e instanceof Unit ? e.radius + 3 : 12;
            c.beginPath();
            c.ellipse(e.x, e.y + 3, r, r * 0.55, 0, 0, 7);
            c.stroke();
        }
        c.globalAlpha = 1;
    }

    private bar(c: C, x: number, y: number, w: number, f: number, bright: boolean, col?: string) {
        f = Math.max(0, Math.min(1, f));
        c.fillStyle = 'rgba(0,0,0,0.6)';
        c.fillRect(x - w / 2 - 1, y - 1, w + 2, 5);
        c.fillStyle = col ?? (f > 0.6 ? '#5fe05a' : f > 0.3 ? '#f1d04b' : '#f0533f');
        c.globalAlpha = bright ? 1 : 0.75;
        c.fillRect(x - w / 2, y, w * f, 3);
        c.globalAlpha = 1;
    }

    flag(c: C, x: number, y: number, t: number, team: Team) {
        c.strokeStyle = '#4a3624';
        c.lineWidth = 1.5;
        c.beginPath();
        c.moveTo(x, y);
        c.lineTo(x, y - 20);
        c.stroke();
        const wv = Math.sin(t * 6) * 1.5;
        c.fillStyle = team.color;
        c.beginPath();
        c.moveTo(x, y - 20);
        c.quadraticCurveTo(x + 6, y - 20 + wv, x + 12, y - 18);
        c.lineTo(x + 12, y - 12);
        c.quadraticCurveTo(x + 6, y - 13 + wv, x, y - 12);
        c.fill();
        c.fillStyle = 'rgba(0,0,0,0.25)';
        c.beginPath();
        c.ellipse(x, y, 4, 2, 0, 0, 7);
        c.fill();
    }

    private drawBuilding(c: C, b: Building, t: number) {
        const team = this.team(b.owner);
        if (b.def.wall) return this.drawWall(c, b, team);
        const sp = bldSprite(b.type, team, this.w.players[b.owner].age),
            off = bldOffset(b.type);
        const x = b.tx * TILE - off.x,
            y = b.ty * TILE - off.y;
        if (!b.built) {
            // Foundation, rising structure and scaffolding.
            const s = b.size * TILE;
            c.fillStyle = 'rgba(120,90,50,0.45)';
            c.fillRect(b.tx * TILE + 2, b.ty * TILE + 2, s - 4, s - 4);
            c.setLineDash([4, 3]);
            c.strokeStyle = 'rgba(255,240,200,0.7)';
            c.lineWidth = 1;
            c.strokeRect(b.tx * TILE + 2, b.ty * TILE + 2, s - 4, s - 4);
            c.setLineDash([]);
            const p = b.progress,
                z = spriteSize(sp),
                h = z.h * p;
            if (p > 0.02) {
                c.globalAlpha = 0.55 + p * 0.45;
                c.drawImage(sp, 0, (z.h - h) * RES, sp.width, h * RES, x, y + z.h - h, z.w, h);
                c.globalAlpha = 1;
            }
            c.strokeStyle = '#8d6539';
            c.lineWidth = 1.5;
            const top = y + z.h - Math.max(h, 18);
            for (const px of [b.tx * TILE + 4, (b.tx + b.size) * TILE - 4]) {
                c.beginPath();
                c.moveTo(px, (b.ty + b.size) * TILE);
                c.lineTo(px, top);
                c.stroke();
            }
            for (let yy = (b.ty + b.size) * TILE - 8; yy > top; yy -= 10) {
                c.beginPath();
                c.moveTo(b.tx * TILE + 3, yy);
                c.lineTo((b.tx + b.size) * TILE - 3, yy);
                c.stroke();
            }
            return;
        }
        const z = spriteSize(sp);
        c.drawImage(sp, x, y, z.w, z.h);
        if (b.type === 'mill') millSails(c, b.x, b.ty * TILE + SAIL_Y, (t + b.id) * 0.8);
        const hp = b.hp / this.w.bMax(b);
        if (hp < 0.7 && b.type !== 'farm') this.fire(c, b, t, hp);
        if (b.queue.length && b.queue[0].unit && b.type !== 'mill') {
            // Little busy chimney puff for production.
            if (Math.random() < 0.02) this.w.puff(b.x - 10, b.ty * TILE - off.y + 20, '#d8d2c8', 'smoke', Math.random);
        }
    }

    // Burning: more fires the more damaged the building, each with a column of smoke.
    private fire(c: C, b: Building, t: number, hp: number) {
        const n = hp < 0.25 ? 3 : hp < 0.45 ? 2 : 1,
            s = b.size * TILE,
            r = rng(b.id * 7 + 1);
        for (let i = 0; i < n; i++) {
            const fx = b.tx * TILE + s * (0.2 + r() * 0.6),
                fy = b.ty * TILE + s * (0.25 + r() * 0.45) - 8,
                ph = t * 9 + i * 2.1 + b.id;
            for (let k = 0; k < 4; k++) {
                const a = (t * 0.5 + k / 4 + i * 0.37) % 1;
                c.fillStyle = `rgba(55,50,46,${0.4 * (1 - a)})`;
                c.beginPath();
                c.arc(fx + Math.sin(a * 5 + i) * 4 + a * 10, fy - 14 - a * 46, 4 + a * 10, 0, 7);
                c.fill();
            }
            const h = 13 + Math.sin(ph) * 2.5 + Math.sin(ph * 2.3) * 1.5,
                sway = Math.sin(ph * 1.3) * 2;
            for (const [col, k] of [
                ['#d8471c', 1],
                ['#ff9a2a', 0.7],
                ['#ffe27a', 0.4],
            ] as const) {
                const w = 6 * k,
                    hh = h * k;
                c.fillStyle = col;
                c.beginPath();
                c.moveTo(fx - w, fy);
                c.quadraticCurveTo(fx - w, fy - hh * 0.6, fx + sway * k, fy - hh);
                c.quadraticCurveTo(fx + w, fy - hh * 0.6, fx + w, fy);
                c.closePath();
                c.fill();
            }
        }
    }

    private drawWall(c: C, b: Building, team: Team) {
        const w = this.w,
            x = b.tx * TILE,
            y = b.ty * TILE,
            stone = b.type === 'stone_wall' || b.type === 'gate';
        // Another wall piece of this owner on a neighbouring tile, foundations included.
        const same = (dx: number, dy: number) => {
            const x = b.tx + dx,
                y = b.ty + dy;
            return w.blds.some(
                (o) =>
                    o !== b &&
                    !o.dead &&
                    o.def.wall &&
                    o.owner === b.owner &&
                    x >= o.tx &&
                    y >= o.ty &&
                    x < o.tx + o.w &&
                    y < o.ty + o.h,
            );
        };
        const a = b.built ? 1 : 0.35 + b.progress * 0.65;
        c.globalAlpha = a;
        const H = stone ? 14 : 16;
        const seg = (sx: number, sy: number, sw: number, sh: number) => {
            c.fillStyle = 'rgba(20,30,10,0.28)';
            c.fillRect(sx + 4, sy + 4, sw, sh);
            if (stone) {
                c.fillStyle = '#a69e8e';
                c.fillRect(sx, sy - H + sh, sw, H);
                c.fillStyle = '#d6cfc0';
                c.fillRect(sx, sy - H, sw, sh);
                c.strokeStyle = 'rgba(40,30,20,0.5)';
                c.lineWidth = 1;
                c.strokeRect(sx, sy - H, sw, sh + H);
                c.strokeStyle = 'rgba(0,0,0,0.15)';
                for (let yy = sy - H + sh + 4; yy < sy + sh; yy += 4) {
                    c.beginPath();
                    c.moveTo(sx, yy);
                    c.lineTo(sx + sw, yy);
                    c.stroke();
                }
            } else {
                const horiz = sw >= sh;
                const n = Math.max(2, Math.round((horiz ? sw : sh) / 5));
                for (let i = 0; i < n; i++) {
                    const px = horiz ? sx + (i + 0.5) * (sw / n) : sx + sw / 2,
                        py = horiz ? sy + sh / 2 : sy + (i + 0.5) * (sh / n);
                    c.fillStyle = i % 2 ? '#a5753f' : '#b88448';
                    c.fillRect(px - 2.5, py - H, 5, H + 2);
                    c.beginPath();
                    c.moveTo(px - 2.5, py - H);
                    c.lineTo(px, py - H - 4);
                    c.lineTo(px + 2.5, py - H);
                    c.fill();
                }
            }
        };
        const m = 9;
        if (b.def.gate) {
            this.drawGate(c, b, team, stone, H);
            c.globalAlpha = 1;
            return;
        }
        if (same(-1, 0)) seg(x, y + m, m + 1, TILE - 2 * m);
        if (same(1, 0)) seg(x + TILE - m - 1, y + m, m + 1, TILE - 2 * m);
        if (same(0, -1)) seg(x + m, y, TILE - 2 * m, m + 1);
        if (same(0, 1)) seg(x + m, y + TILE - m - 1, TILE - 2 * m, m + 1);
        seg(x + m - 1, y + m - 1, TILE - 2 * m + 2, TILE - 2 * m + 2);
        if (stone && !b.def.gate) {
            c.fillStyle = team.color;
            c.fillRect(x + TILE / 2 - 2, y + m - H - 1, 4, 3);
        }
        c.globalAlpha = 1;
    }

    // Gatehouse along its wall line, as in AoE2 it stands out above the wall: a tower with battlements at each
    // end, a beam with the team's pennant across the top, and doors that swing open when a friendly unit is
    // close. Heights always rise up the screen, whichever way the gate runs.
    private drawGate(c: C, b: Building, team: Team, stone: boolean, H: number) {
        const half = (Math.max(b.w, b.h) * TILE) / 2,
            dw = half - 11, // half the doorway
            TH = H + 16, // tower height
            BH = H + 8; // beam height
        let open = false;
        this.w.near(b.x, b.y, half + TILE * 0.8, (u) => {
            if (this.w.ally(u.owner, b.owner)) open = true;
        });
        const top = stone ? '#e0d9ca' : '#c39257',
            face = stone ? '#a69e8e' : '#8d6539',
            beam = stone ? '#8f877a' : '#7a5530',
            line = 'rgba(40,30,20,0.6)';
        const tower = (px: number, py: number) => {
            c.fillStyle = 'rgba(20,30,10,0.3)';
            c.fillRect(px - 6 + 4, py - 6 + 4, 13, 13);
            c.fillStyle = face;
            c.fillRect(px - 6, py + 6 - TH, 12, TH);
            c.fillStyle = top;
            c.fillRect(px - 6, py - 6 - TH, 12, 12);
            c.strokeStyle = line;
            c.lineWidth = 1;
            c.strokeRect(px - 6, py - 6 - TH, 12, 12 + TH);
            c.fillStyle = face; // battlements
            for (const [mx, my] of [
                [-6, -6],
                [2, -6],
                [-6, 2],
                [2, 2],
            ])
                c.fillRect(px + mx, py + my - TH - 3, 4, 4);
            c.fillStyle = team.color;
            c.fillRect(px - 6, py + 6 - TH, 12, 3);
            if (stone) {
                c.strokeStyle = 'rgba(0,0,0,0.15)';
                for (let yy = py + 9 - TH + 4; yy < py + 6; yy += 4) {
                    c.beginPath();
                    c.moveTo(px - 6, yy);
                    c.lineTo(px + 6, yy);
                    c.stroke();
                }
            }
        };
        const pennant = (px: number, py: number) => {
            c.strokeStyle = '#3a2a1c';
            c.beginPath();
            c.moveTo(px, py);
            c.lineTo(px, py - 10);
            c.stroke();
            c.fillStyle = team.color;
            c.beginPath();
            c.moveTo(px, py - 10);
            c.lineTo(px + 7, py - 8);
            c.lineTo(px, py - 6);
            c.fill();
        };
        const x = b.x,
            y = b.y;
        if (!b.vert) {
            // East-west: towers left and right, the doorway facing the viewer under the beam.
            for (const k of [-1, 1]) tower(x + k * (half - 6), y);
            c.fillStyle = 'rgba(20,20,20,0.55)'; // the passage under the beam
            c.fillRect(x - dw, y + 6 - BH + 6, dw * 2, BH - 6);
            c.fillStyle = '#5b3f22';
            c.strokeStyle = '#2e1d10';
            if (open)
                for (const k of [-1, 1]) {
                    c.fillRect(x + k * dw - (k > 0 ? 3 : 0), y + 6 - BH + 6, 3, BH - 6);
                }
            else {
                c.fillRect(x - dw, y + 6 - BH + 6, dw * 2, BH - 6);
                c.strokeRect(x - dw, y + 6 - BH + 6, dw * 2, BH - 6);
                c.beginPath();
                for (let k = -dw + 4; k < dw; k += 4) {
                    c.moveTo(x + k, y + 6 - BH + 6);
                    c.lineTo(x + k, y + 6);
                }
                c.stroke();
                c.fillStyle = '#3b3b3b'; // iron bands
                c.fillRect(x - dw, y + 6 - BH + 9, dw * 2, 1.5);
                c.fillRect(x - dw, y + 2, dw * 2, 1.5);
            }
            c.fillStyle = top;
            c.fillRect(x - dw, y - 6 - BH, dw * 2, 12);
            c.fillStyle = beam;
            c.fillRect(x - dw, y + 6 - BH, dw * 2, 6);
            c.strokeStyle = line;
            c.strokeRect(x - dw, y - 6 - BH, dw * 2, 18);
            pennant(x, y - BH);
        } else {
            // North-south: towers above and below, the beam between them seen from above, the doors on the ground.
            tower(x, y - (half - 6));
            c.fillStyle = open ? 'rgba(20,20,20,0.35)' : '#5b3f22';
            c.fillRect(x - 2, y - dw, 4, dw * 2);
            c.fillStyle = top;
            c.fillRect(x - 6, y - dw - BH, 12, dw * 2);
            c.fillStyle = beam;
            c.fillRect(x - 6, y + dw - BH, 12, 6);
            c.strokeStyle = line;
            c.strokeRect(x - 6, y - dw - BH, 12, dw * 2 + 6);
            pennant(x, y - BH);
            tower(x, y + (half - 6));
        }
    }

    // Queued waypoints and patrol routes of a selected unit, as a dashed path with stops.
    private route(c: C, u: Unit, t: number) {
        const pt = (o: Unit['order']) =>
            o.x !== undefined ? { x: o.x, y: o.y! } : o.target ? { x: o.target.x, y: o.target.y } : null;
        const stops = [u.order, ...u.queue].map(pt).filter((p): p is { x: number; y: number } => !!p);
        const back = u.order.back;
        if (!u.queue.length && !back) return;
        c.save();
        c.strokeStyle = back ? 'rgba(255,216,74,0.75)' : 'rgba(125,255,122,0.7)';
        c.lineWidth = 1.5;
        c.setLineDash([6, 5]);
        c.lineDashOffset = -t * 20;
        c.beginPath();
        c.moveTo(u.x, u.y);
        for (const p of stops) c.lineTo(p.x, p.y);
        if (back) c.lineTo(back.x, back.y);
        c.stroke();
        c.setLineDash([]);
        for (const p of back ? [...stops, back] : stops) {
            c.fillStyle = back ? '#ffd84a' : '#7dff7a';
            c.strokeStyle = 'rgba(0,0,0,0.6)';
            c.lineWidth = 1;
            c.beginPath();
            c.arc(p.x, p.y, 3.5, 0, 7);
            c.fill();
            c.stroke();
        }
        c.restore();
    }

    private drawRes(c: C, r: Resource, t: number) {
        const x = r.x,
            y = r.y,
            v = Math.floor(r.variant * 1000);
        switch (r.type) {
            case 'tree':
            case 'pine': {
                const set = TREES[this.w.map.biome][r.type === 'tree' ? 0 : 1];
                const sp = set[v % set.length];
                const sway = Math.sin(t * 1.3 + r.tx * 0.7 + r.ty) * 0.6;
                const k = 0.9 + (v % 7) / 30;
                c.drawImage(sp, x - 28 * k + sway, y - 58 * k + 8, 56 * k, 70 * k);
                if (r.amount < 100) {
                    c.fillStyle = 'rgba(255,240,200,0.6)';
                    c.fillRect(x - 2, y + 2, 4, 2);
                }
                return;
            }
            case 'gold':
            case 'stone': {
                const list = nature[r.type];
                const k = 0.75 + 0.35 * Math.min(1, r.amount / (r.type === 'gold' ? 600 : 350));
                c.drawImage(list[v % list.length], x - 20 * k, y - 24 * k, 40 * k, 40 * k);
                if (r.type === 'gold' && Math.sin(t * 2 + v) > 0.97) {
                    c.fillStyle = '#fff';
                    c.beginPath();
                    c.arc(x - 4 + (v % 8), y - 6, 1.5, 0, 7);
                    c.fill();
                }
                return;
            }
            case 'berry': {
                c.drawImage(nature.bush[v % nature.bush.length], x - 20, y - 24, 40, 40);
                const rr2 = rng(v),
                    n = Math.ceil((r.amount / 125) * 9);
                for (let i = 0; i < 9; i++) {
                    const bx = x - 7 + rr2() * 14,
                        by = y - 12 + rr2() * 10;
                    if (i >= n) continue;
                    c.fillStyle = '#c7304a';
                    c.beginPath();
                    c.arc(bx, by, 1.8, 0, 7);
                    c.fill();
                    c.fillStyle = 'rgba(255,255,255,0.6)';
                    c.fillRect(bx - 0.8, by - 0.8, 0.8, 0.8);
                }
                return;
            }
            case 'deep_fish':
            case 'fish': {
                const k = 0.5 + 0.5 * (r.amount / 200);
                c.strokeStyle = 'rgba(255,255,255,0.45)';
                c.lineWidth = 1.2;
                c.beginPath();
                c.ellipse(x, y, 11 + Math.sin(t * 2 + v) * 2, 5, 0, 0, 7);
                c.stroke();
                for (let i = 0; i < 3; i++) {
                    const a = t * 0.8 + i * 2.1 + v,
                        fx = x + Math.cos(a) * 7 * k,
                        fy = y + Math.sin(a) * 3;
                    c.save();
                    c.translate(fx, fy);
                    c.rotate(a + Math.PI / 2);
                    c.fillStyle = 'rgba(30,60,90,0.65)';
                    c.beginPath();
                    c.ellipse(0, 0, 4 * k + 1, 1.8, 0, 0, 7);
                    c.fill();
                    c.beginPath();
                    c.moveTo(-4 * k - 1, 0);
                    c.lineTo(-6 * k - 2, -2);
                    c.lineTo(-6 * k - 2, 2);
                    c.fill();
                    c.restore();
                }
                return;
            }
            case 'ruins': {
                // Broken columns on a cracked stone floor.
                c.save();
                c.translate(x, y);
                c.scale(1.4, 1.4);
                c.fillStyle = 'rgba(0,0,0,0.2)';
                c.beginPath();
                c.ellipse(2, 5, 15, 7, 0, 0, 7);
                c.fill();
                c.fillStyle = '#b9b2a2';
                c.strokeStyle = '#6d6658';
                c.lineWidth = 1;
                c.beginPath();
                c.moveTo(-14, 2);
                c.lineTo(13, -1);
                c.lineTo(15, 7);
                c.lineTo(-12, 9);
                c.closePath();
                c.fill();
                c.stroke();
                for (const [ox, h] of [
                    [-9, 14],
                    [-1, 7],
                    [8, 18],
                ]) {
                    c.fillStyle = '#d9d2c0';
                    c.fillRect(ox - 2.5, 4 - h, 5, h);
                    c.strokeRect(ox - 2.5, 4 - h, 5, h);
                    c.fillStyle = '#ece6d6';
                    c.fillRect(ox - 3.5, 3 - h, 7, 2);
                }
                c.fillStyle = '#8a8272';
                c.beginPath();
                c.arc(3, 6, 2, 0, 7);
                c.arc(-5, 7, 1.5, 0, 7);
                c.fill();
                c.restore();
                return;
            }
            case 'relic': {
                if (r.held) return;
                const g = c.createRadialGradient(x, y - 6, 1, x, y - 6, 18);
                g.addColorStop(0, `rgba(255,236,150,${0.45 + 0.2 * Math.sin(t * 3)})`);
                g.addColorStop(1, 'rgba(255,236,150,0)');
                c.fillStyle = g;
                c.beginPath();
                c.arc(x, y - 6, 18, 0, 7);
                c.fill();
                drawRelic(c, x, y - 4);
                return;
            }
            default:
                return this.drawAnimal(c, r, t);
        }
    }

    private drawAnimal(c: C, r: Resource, t: number) {
        c.save();
        c.translate(r.x, r.y);
        c.fillStyle = 'rgba(0,0,0,0.22)';
        c.beginPath();
        c.ellipse(1, 4, 9, 4, 0, 0, 7);
        c.fill();
        if (!r.alive) {
            c.fillStyle = 'rgba(130,20,20,0.5)';
            c.beginPath();
            c.ellipse(0, 2, 10, 6, 0, 0, 7);
            c.fill();
            const k = Math.max(0.3, r.amount / r.info.amt);
            c.fillStyle = r.type === 'sheep' ? '#e9e4da' : r.type === 'boar' ? '#4a3527' : '#a3693a';
            c.beginPath();
            c.ellipse(0, 0, 8 * k + 2, 5 * k + 1.5, 0.3, 0, 7);
            c.fill();
            c.fillStyle = '#b8323a';
            c.beginPath();
            c.ellipse(1, 0, 5 * k, 3 * k, 0.3, 0, 7);
            c.fill();
            c.strokeStyle = '#f3efe4';
            c.lineWidth = 1.2;
            c.beginPath();
            c.moveTo(-3, -1);
            c.lineTo(4, 1);
            c.stroke();
            c.restore();
            return;
        }
        const moving = Math.hypot(r.wx - r.x, r.wy - r.y) > 1;
        c.rotate(r.facing);
        const step = moving ? Math.sin(t * 12 + r.id) * 1.5 : 0;
        c.fillStyle = '#2a211c';
        for (const [lx, ly] of [
            [5, 3.5],
            [5, -3.5],
            [-5, 3.5],
            [-5, -3.5],
        ]) {
            c.beginPath();
            c.arc(lx + (lx > 0 ? step : -step), ly, 1.3, 0, 7);
            c.fill();
        }
        if (r.type === 'sheep') {
            c.fillStyle = '#f7f4ee';
            for (const [bx, by, s] of [
                [-3, -2, 4.2],
                [-3, 2, 4.2],
                [1, -2.5, 4.4],
                [1, 2.5, 4.4],
                [-1, 0, 5],
            ]) {
                c.beginPath();
                c.arc(bx, by, s, 0, 7);
                c.fill();
            }
            c.strokeStyle = 'rgba(120,110,100,0.5)';
            c.lineWidth = 0.8;
            c.beginPath();
            c.arc(-1, 0, 6.5, 0, 7);
            c.stroke();
            c.fillStyle = '#2a2420';
            c.beginPath();
            c.ellipse(7, 0, 3.2, 2.4, 0, 0, 7);
            c.fill();
            c.fillStyle = '#fff';
            c.fillRect(7.5, -1.4, 1, 1);
            c.fillRect(7.5, 0.6, 1, 1);
        } else if (r.type === 'boar') {
            c.fillStyle = '#3e2c21';
            c.beginPath();
            c.ellipse(-0.5, 0, 9, 5.4, 0, 0, 7);
            c.fill();
            c.fillStyle = '#5c4331';
            c.beginPath();
            c.ellipse(-1, 0, 7, 3, 0, 0, 7);
            c.fill();
            c.strokeStyle = '#1d140e';
            c.lineWidth = 1.6;
            c.beginPath();
            c.moveTo(-8, 0);
            c.lineTo(4, 0);
            c.stroke(); // bristly ridge
            c.fillStyle = '#4a3527';
            c.beginPath();
            c.moveTo(7, -3.6);
            c.lineTo(12.5, -1.4);
            c.lineTo(12.5, 1.4);
            c.lineTo(7, 3.6);
            c.closePath();
            c.fill();
            c.strokeStyle = '#f2ead8';
            c.lineWidth = 1.2;
            c.beginPath();
            c.moveTo(11, -1.6);
            c.lineTo(12.5, -3.5);
            c.moveTo(11, 1.6);
            c.lineTo(12.5, 3.5);
            c.stroke();
            if (r.foe) {
                c.fillStyle = '#ff4a3a';
                c.fillRect(8.5, -2.2, 1.2, 1.2);
                c.fillRect(8.5, 1, 1.2, 1.2);
            }
        } else {
            c.fillStyle = '#a8683a';
            c.beginPath();
            c.ellipse(0, 0, 8, 4.6, 0, 0, 7);
            c.fill();
            c.fillStyle = '#e9cfa8';
            c.beginPath();
            c.ellipse(-6, 0, 2, 2, 0, 0, 7);
            c.fill();
            c.fillStyle = '#9a5c32';
            c.beginPath();
            c.ellipse(9, 0, 3.4, 2.4, 0, 0, 7);
            c.fill();
            c.strokeStyle = '#5b3f22';
            c.lineWidth = 1;
            c.beginPath();
            c.moveTo(8, -1.5);
            c.lineTo(6, -5);
            c.lineTo(4, -6);
            c.moveTo(6, -5);
            c.lineTo(7, -7);
            c.moveTo(8, 1.5);
            c.lineTo(6, 5);
            c.lineTo(4, 6);
            c.moveTo(6, 5);
            c.lineTo(7, 7);
            c.stroke();
        }
        c.restore();
    }

    private drawGhost(c: C, g: Ghost) {
        const team = this.team(1),
            [fw, fh] = foot(g.kind, g.vert),
            s = BLDS[g.kind].size * TILE;
        g.tiles.forEach(([tx, ty], i) => {
            const x = tx * TILE,
                y = ty * TILE;
            c.fillStyle = g.ok[i] ? 'rgba(120,255,120,0.22)' : 'rgba(255,80,60,0.35)';
            c.fillRect(x, y, fw * TILE, fh * TILE);
            c.strokeStyle = g.ok[i] ? 'rgba(160,255,160,0.8)' : 'rgba(255,120,100,0.9)';
            c.lineWidth = 1;
            c.strokeRect(x + 0.5, y + 0.5, fw * TILE - 1, fh * TILE - 1);
            if (g.kind === 'farm' || BLDS[g.kind].wall) return;
            const sp = bldSprite(g.kind, team),
                off = bldOffset(g.kind);
            const z = spriteSize(sp);
            c.globalAlpha = 0.6;
            c.drawImage(sp, x - off.x, y - off.y, z.w, z.h);
            if (g.kind === 'mill') millSails(c, x + s / 2, y + SAIL_Y, SAIL_REST);
            c.globalAlpha = 1;
        });
    }

    // Modes: everything; units and buildings only (bigger dots, terrain dimmed); resources only, fish and trees included.
    drawMinimap(
        c: C,
        size: number,
        cam: Camera,
        t: number,
        pings: { x: number; y: number; t: number }[],
        mode: MinimapMode = 'all',
    ) {
        const w = this.w,
            n = w.n,
            k = size / n;
        // Clear everything (the canvas can be a little larger than the map square) and keep the camera outline inside.
        c.save();
        c.setTransform(1, 0, 0, 1, 0, 0);
        c.clearRect(0, 0, c.canvas.width, c.canvas.height);
        c.restore();
        c.save();
        c.beginPath();
        c.rect(0, 0, size, size);
        c.clip();
        c.imageSmoothingEnabled = false;
        c.drawImage(this.mini, 0, 0, size, size);
        if (mode !== 'all') {
            c.fillStyle = 'rgba(12,16,14,0.45)';
            c.fillRect(0, 0, size, size);
        }
        if (mode !== 'units')
            for (const r of w.res) {
                if (r.animal || r.held || !this.explored(r)) continue;
                const tree = r.type === 'tree' || r.type === 'pine';
                if (mode === 'all' && (tree || r.type === 'fish')) continue;
                c.fillStyle =
                    r.type === 'gold'
                        ? '#ffd84a'
                        : r.type === 'stone'
                          ? '#c9cdd2'
                          : r.type === 'relic'
                            ? '#fff'
                            : tree
                              ? '#2f8a3a'
                              : r.type === 'fish' || r.type === 'deep_fish'
                                ? '#7fd4ff'
                                : '#e0566a';
                const s = Math.max(tree ? 1.5 : mode === 'res' ? 3 : 2, k);
                c.fillRect(r.tx * k, r.ty * k, s, s);
            }
        if (mode !== 'res') {
            for (const b of w.blds) {
                if (b.owner !== 1 && !this.explored(b)) continue;
                c.fillStyle = w.players[b.owner].color;
                c.fillRect(b.tx * k, b.ty * k, Math.max(3, b.w * k), Math.max(3, b.h * k));
                c.strokeStyle = 'rgba(0,0,0,0.6)';
                c.lineWidth = 0.8;
                c.strokeRect(b.tx * k, b.ty * k, Math.max(3, b.w * k), Math.max(3, b.h * k));
            }
            const d = mode === 'units' ? 3.5 : 2.5;
            for (const u of w.units) {
                if (u.garrisoned || (u.owner !== 1 && !w.visibleTo(u))) continue;
                c.fillStyle = w.players[u.owner].light;
                c.fillRect((u.x / TILE) * k - d / 2, (u.y / TILE) * k - d / 2, d, d);
            }
        }
        if (!w.revealAll) {
            c.imageSmoothingEnabled = true;
            c.drawImage(this.fog, 0, 0, size, size);
        }
        for (const p of pings) {
            const a = (t - p.t) % 1;
            c.strokeStyle = `rgba(255,70,50,${1 - a})`;
            c.lineWidth = 2;
            c.beginPath();
            c.arc((p.x / TILE) * k, (p.y / TILE) * k, 4 + a * 12, 0, 7);
            c.stroke();
        }
        c.strokeStyle = '#fff6d8';
        c.lineWidth = 1.2;
        c.strokeRect((cam.x / TILE) * k, (cam.y / TILE) * k, (cam.w / cam.z / TILE) * k, (cam.h / cam.z / TILE) * k);
        c.restore();
    }
}
