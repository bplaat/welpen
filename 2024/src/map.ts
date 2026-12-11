/*
 * Copyright (c) 2026 Bastiaan van der Plaat
 *
 * SPDX-License-Identifier: MIT
 */

import { TILE } from './defs';
import { Resource, ResKind } from './entities';
import { REAL_AREAS, realWater } from './realmaps';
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
    biome: Biome = 'grass';
    private g: Float32Array;
    private f: Float32Array;
    private from: Int32Array;
    private stamp: Uint32Array;
    private closed: Uint32Array;
    private gen = 1;
    private area: Int32Array; // connected passable tiles (gates open), 0 = blocked; rebuilt when stale
    private stale = true;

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
        this.area = new Int32Array(0);
        this.scratch();
    }

    // Path search buffers: not part of a saved game, rebuilt after loading.
    static readonly TRANSIENT = ['g', 'f', 'from', 'stamp', 'closed', 'gen', 'area', 'stale', 'ally'];
    scratch() {
        const s = this.n * this.n;
        this.g = new Float32Array(s);
        this.f = new Float32Array(s);
        this.from = new Int32Array(s);
        this.stamp = new Uint32Array(s);
        this.closed = new Uint32Array(s);
        this.gen = 1;
        this.area = new Int32Array(s);
        this.stale = true;
    }

    // Set what blocks a tile (and with gate its gate owner): every change to occ or gate goes through here.
    block(i: number, id: number, gate?: number) {
        this.occ[i] = id;
        if (gate !== undefined) this.gate[i] = gate;
        this.stale = true;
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

    // Label the areas a unit can walk (or sail) around in, every gate open: tiles in different areas can never
    // reach each other, so a search between them need not flood its whole area to find that out.
    private areas() {
        const n = this.n,
            s = n * n,
            area = this.area,
            terr = this.terr,
            pass = (i: number) => this.occ[i] === 0 || this.gate[i] > 0,
            q = this.from; // free while no search runs
        area.fill(0);
        let id = 0;
        for (let i = 0; i < s; i++) {
            if (area[i] || !pass(i)) continue;
            const wet = terr[i] === T.WATER;
            area[i] = ++id;
            let head = 0,
                tail = 0;
            q[tail++] = i;
            const add = (j: number) => {
                if (!area[j] && (terr[j] === T.WATER) === wet && pass(j)) {
                    area[j] = id;
                    q[tail++] = j;
                }
            };
            // 4-connected: a diagonal step needs both tiles beside it free, so it never joins two areas.
            while (head < tail) {
                const c = q[head++],
                    x = c % n;
                if (x > 0) add(c - 1);
                if (x < n - 1) add(c + 1);
                if (c >= n) add(c - n);
                if (c < s - n) add(c + n);
            }
        }
        this.stale = false;
    }

    // A* over tiles. goal() decides which tiles end the search; (hx,hy) steers the heuristic. Every goal tile lies
    // in box ([x0, y0, x1, y1]) when given: if none can be reached, the search heads for the reachable tile nearest
    // to (hx,hy) instead, as a full search would, without flooding everything in reach first.
    path(
        sx: number,
        sy: number,
        goal: (x: number, y: number) => boolean,
        hx: number,
        hy: number,
        nav = false,
        box?: [number, number, number, number],
    ) {
        const n = this.n,
            g = this.g,
            f = this.f,
            from = this.from,
            stamp = this.stamp,
            closed = this.closed,
            terr = this.terr,
            occ = this.occ,
            gates = this.gate,
            who = this.who;
        const start = sy * n + sx;
        const h = (i: number) => {
            const dx = Math.abs((i % n) - hx),
                dy = Math.abs(((i / n) | 0) - hy);
            return Math.max(dx, dy) + 0.414 * Math.min(dx, dy);
        };
        let reach = true;
        if (box && this.inside(sx, sy)) {
            if (this.stale) this.areas();
            const a = this.area[start];
            if (a) {
                const [x0, y0, x1, y1] = box;
                reach = false;
                for (let y = Math.max(y0, 0); y <= Math.min(y1, n - 1) && !reach; y++)
                    for (let x = Math.max(x0, 0); x <= Math.min(x1, n - 1) && !reach; x++)
                        reach = this.area[y * n + x] === a && goal(x, y);
                if (!reach) {
                    const t = this.nearest(a, hx, hy);
                    goal = (x, y) => x === t % n && y === ((t / n) | 0);
                }
            }
        }
        const gen = ++this.gen;
        // Passable for this search: the right ground and nothing in the way but a gate of the mover's side.
        const free = (x: number, y: number) => {
            if (x < 0 || y < 0 || x >= n || y >= n) return false;
            const i = y * n + x;
            return (
                (terr[i] === T.WATER) === nav && (occ[i] === 0 || (gates[i] > 0 && who > 0 && this.ally(who, gates[i])))
            );
        };
        const open = new Heap(f);
        stamp[start] = gen;
        g[start] = 0;
        f[start] = h(start);
        from[start] = -1;
        open.push(start);
        let best = start,
            bestH = h(start),
            found = -1;
        while (open.size) {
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
            const w = free(cx - 1, cy),
                e = free(cx + 1, cy),
                no = free(cx, cy - 1),
                so = free(cx, cy + 1);
            for (let dy = -1; dy <= 1; dy++)
                for (let dx = -1; dx <= 1; dx++) {
                    if (!dx && !dy) continue;
                    const nx = cx + dx,
                        ny = cy + dy;
                    // Straight steps by the flags above; a diagonal one needs both tiles beside it free too.
                    if (
                        dx && dy
                            ? !((dx < 0 ? w : e) && (dy < 0 ? no : so) && free(nx, ny))
                            : !(dx ? (dx < 0 ? w : e) : dy < 0 ? no : so)
                    )
                        continue;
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
            ok: reach && found >= 0,
            tiles: tiles.map((i) => ({ x: ((i % n) + 0.5) * TILE, y: (((i / n) | 0) + 0.5) * TILE })),
        };
    }

    // The tile of area a nearest to (hx,hy) by the search heuristic, looking in growing rings around it.
    private nearest(a: number, hx: number, hy: number) {
        const n = this.n;
        let best = -1,
            bd = Infinity;
        const at = (x: number, y: number) => {
            if (!this.inside(x, y) || this.area[y * n + x] !== a) return;
            const dx = Math.abs(x - hx),
                dy = Math.abs(y - hy),
                d = Math.max(dx, dy) + 0.414 * Math.min(dx, dy);
            if (d < bd) {
                bd = d;
                best = y * n + x;
            }
        };
        // A tile r rings out is at least r away: stop once the best found is nearer than that.
        for (let r = 0; r < bd && r < n; r++)
            for (let k = -r; k <= r; k++) {
                at(hx + k, hy - r);
                at(hx + k, hy + r);
                at(hx - r, hy + k);
                at(hx + r, hy + k);
            }
        return best;
    }
}

export interface Start {
    tx: number;
    ty: number;
}

// The look of the land: ground colours and trees. It changes only how the map is drawn, never what is on it.
export type Biome = 'grass' | 'desert' | 'snow';
export const BIOMES: Record<Biome, string> = { grass: 'Grassland', desert: 'Desert', snow: 'Snow' };
// Most maps take their look from the game seed; a few, and the real ones, always have their own.
const FIXED_BIOME: Record<string, Biome> = {
    oasis: 'desert',
    tundra: 'snow',
    ...Object.fromEntries(Object.entries(REAL_AREAS).map(([k, a]) => [k, a.biome ?? 'grass'])),
};
export const biomeFor = (map: string, seed: number): Biome =>
    FIXED_BIOME[map] ?? (['grass', 'desert', 'snow'] as const)[(Math.imul(seed | 0, 0x9e3779b1) >>> 0) % 3];

export const MAPS: Record<string, { name: string; desc: string; real?: boolean }> = {
    arabia: { name: 'Arabia', desc: 'Open land with scattered woodlines and few lakes. Nowhere to hide.' },
    black_forest: { name: 'Black Forest', desc: 'Dense forest cut by narrow paths. Wall up and boom.' },
    gold_rush: { name: 'Gold Rush', desc: 'A huge gold field on an open plain at the center, guarded by wolves.' },
    highland: { name: 'Highland', desc: 'A river splits the land. Cross only at the shallow fords.' },
    rivers: { name: 'Rivers', desc: 'Several rivers carve up the land. Hold the fords to hold the map.' },
    baltic: { name: 'Baltic', desc: 'An inland sea divides the realms. Fight for the water and march around it.' },
    oasis: { name: 'Oasis', desc: 'Desert land around a lush, forested oasis.' },
    mediterranean: { name: 'Mediterranean', desc: 'Players ring a great inland sea rich with fish.' },
    lakes: { name: 'Lakeland', desc: 'Open land dotted with lakes and shore fish.' },
    tundra: { name: 'Tundra', desc: 'Frozen land of snowy pine forests and cold lakes. Wood is everywhere.' },
    fortress: { name: 'Fortress', desc: 'Start behind palisade walls with extra stone and gold.' },
    nomad: { name: 'Nomad', desc: 'No Town Center. Scout, pick a spot and settle fast.' },
    continental: {
        name: 'Continental',
        desc: 'One great continent of bays and peninsulas, ringed by sea and small islands. Fight on land, fish offshore.',
    },
    islands: { name: 'Islands', desc: 'Every player rules an island. Build a Dock, win the sea, ship your army over.' },
    team_islands: { name: 'Team Islands', desc: 'Each team shares one large island. Enemies wait across the water.' },
    archipelago: {
        name: 'Archipelago',
        desc: 'Small home islands, a large wild island in the middle and many islets to claim.',
    },
    ...Object.fromEntries(Object.entries(REAL_AREAS).map(([k, a]) => [k, { name: a.name, desc: a.desc, real: true }])),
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
    fortress: 0.7,
    nomad: 1,
    mediterranean: 0.7,
    baltic: 0.7,
    lakes: 0.8,
    tundra: 1,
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

// Rivers that meander across the land from one map edge to the other. Each steers around the bases and never
// comes within 11 tiles of one, widens as it goes, has wobbly banks and a shallow ford every 20-odd tiles.
// Per tile: 0 land, 1 water, 2 ford.
function rivers(n: number, r: Rand, bases: Start[], count: number, wob: Float32Array) {
    const c = n / 2,
        CLEAR = 11,
        out = new Uint8Array(n * n),
        best = new Float32Array(n * n).fill(Infinity);
    const turnTo = (from: number, to: number) => Math.atan2(Math.sin(to - from), Math.cos(to - from));
    const a0 = r() * Math.PI * 2;
    for (let k = 0; k < count; k++) {
        // In from an edge, spread round the map, and across toward the far side.
        const a = a0 + (k === 0 ? 0 : Math.PI * (k === 1 ? 0.6 : 1.4)) + (r() - 0.5) * 0.5;
        // Just outside the map border (not a circle, which cuts the corners).
        const rim = (c + 2) / Math.max(Math.abs(Math.cos(a)), Math.abs(Math.sin(a)));
        let x = c + Math.cos(a) * rim,
            y = c + Math.sin(a) * rim,
            dir = a + Math.PI + (r() - 0.5) * 0.5,
            turn = 0;
        const head = dir,
            x0 = x,
            y0 = y;
        const fordAt = 8 + r() * 10,
            gap = 19 + r() * 5;
        for (let s = 0; s < n * 3; s++) {
            // Meander: a slowly changing bend, held to the river's general heading.
            turn = turn * 0.9 + (r() - 0.5) * 0.09;
            dir += turn + turnTo(dir, head) * 0.06;
            // Steer around bases.
            for (const b of bases) {
                const dx = x - b.tx - 2,
                    dy = y - b.ty - 2,
                    d = Math.hypot(dx, dy);
                if (d < CLEAR + 10) dir += turnTo(dir, Math.atan2(dy, dx)) * 0.3 * (1 - d / (CLEAR + 10));
            }
            x += Math.cos(dir);
            y += Math.sin(dir);
            // and never too close to one.
            for (const b of bases) {
                const dx = x - b.tx - 2,
                    dy = y - b.ty - 2,
                    d = Math.hypot(dx, dy);
                if (d < CLEAR) [x, y] = [b.tx + 2 + (dx / (d || 1)) * CLEAR, b.ty + 2 + (dy / (d || 1)) * CLEAR];
            }
            const w = 1.6 + Math.min(1.3, s / n), // wider downstream
                ford = s > fordAt && (s - fordAt) % gap < 2.5;
            for (let ty = Math.floor(y - w - 2); ty <= y + w + 2; ty++)
                for (let tx = Math.floor(x - w - 2); tx <= x + w + 2; tx++) {
                    if (tx < 0 || ty < 0 || tx >= n || ty >= n) continue;
                    const i = ty * n + tx,
                        d = Math.hypot(tx + 0.5 - x, ty + 0.5 - y);
                    if (d < w + (wob[i] - 0.5) * 1.4 && d < best[i]) {
                        best[i] = d;
                        out[i] = ford ? 2 : 1;
                    }
                }
            // Done past the far edge: off the map, and most of the way across from where it came in.
            if ((x < -3 || y < -3 || x > n + 3 || y > n + 3) && Math.hypot(x - x0, y - y0) > n * 0.6) break;
        }
    }
    return out;
}

// Spread starts over the largest landmass of a real map (with isles, over every large one): with room around them (a
// Town Center needs it), each as far from the others as can be, and handed out around the map so teammates sit side
// by side.
function realStarts(water: Uint8Array, n: number, r: Rand, order: number[], starts: Start[], isles: boolean) {
    const dist = new Int32Array(n * n).fill(-1),
        q: number[] = [];
    for (let i = 0; i < n * n; i++) if (water[i]) ((dist[i] = 0), q.push(i));
    for (let h = 0; h < q.length; h++) {
        const i = q[h],
            x = i % n,
            y = (i / n) | 0;
        for (const [nx, ny] of [
            [x + 1, y],
            [x - 1, y],
            [x, y + 1],
            [x, y - 1],
        ])
            if (nx >= 0 && ny >= 0 && nx < n && ny < n && dist[ny * n + nx] < 0) {
                dist[ny * n + nx] = dist[i] + 1;
                q.push(ny * n + nx);
            }
    }
    // The landmasses by size (rivers are fordable).
    const comp = new Int32Array(n * n),
        sizes = [0];
    let best = 0,
        bestSize = 0;
    for (let s = 0, id = 1; s < n * n; s++) {
        if (water[s] === 1 || comp[s]) continue;
        const stack = [s];
        comp[s] = id;
        let size = 0;
        while (stack.length) {
            const i = stack.pop()!,
                x = i % n,
                y = (i / n) | 0;
            size++;
            for (const j of [x + 1 < n ? i + 1 : -1, x > 0 ? i - 1 : -1, y + 1 < n ? i + n : -1, y > 0 ? i - n : -1])
                if (j >= 0 && water[j] !== 1 && !comp[j]) {
                    comp[j] = id;
                    stack.push(j);
                }
        }
        if (size > bestSize) [best, bestSize] = [id, size];
        sizes[id++] = size;
    }
    const home = (id: number) => (isles ? sizes[id] >= bestSize * 0.2 : id === best);
    const edge = 9;
    const spots = (room: number) => {
        const out: number[] = [];
        for (let y = edge; y < n - edge; y++)
            for (let x = edge; x < n - edge; x++) {
                const i = y * n + x;
                // In the middle of the map, where its subject is (Italy, not France and the Balkans around it).
                if (home(comp[i]) && (dist[i] < 0 || dist[i] >= room) && Math.hypot(x - n / 2, y - n / 2) < n * 0.42)
                    out.push(i);
            }
        return out;
    };
    let cand: number[] = [];
    for (let room = 7; room >= 3 && cand.length < order.length * 20; room--) cand = spots(room); // 7 keeps the coast as it is
    const pick = [cand[Math.floor(r() * cand.length)]];
    const gap = (i: number) =>
        Math.min(...pick.map((j) => Math.hypot((i % n) - (j % n), ((i / n) | 0) - ((j / n) | 0))));
    while (pick.length < order.length) pick.push(cand.reduce((a, b) => (gap(b) > gap(a) ? b : a)));
    // Around their center, from a random one on.
    const mx = pick.reduce((t, i) => t + (i % n), 0) / pick.length,
        my = pick.reduce((t, i) => t + ((i / n) | 0), 0) / pick.length;
    pick.sort((a, b) => Math.atan2(((a / n) | 0) - my, (a % n) - mx) - Math.atan2(((b / n) | 0) - my, (b % n) - mx));
    const k0 = Math.floor(r() * pick.length);
    order.forEach((id, k) => {
        const i = pick[(k0 + k) % pick.length];
        starts[id] = { tx: (i % n) - 2, ty: ((i / n) | 0) - 2 };
    });
}

export function generate(map: GameMap, r: Rand, order: number[], style: string, team: number[] = []): GenResult {
    const naval = NAVAL.has(style);
    const n = map.n,
        c = n / 2;
    const desert = style === 'oasis' || style === 'arabia';
    const water = noise(n, r, [22, 11, 5]);
    const wood = noise(n, r, [12, 6, 3]);
    const dirt = noise(n, r, [9, 4]);
    map.tone = noise(n, r, [10, 4, 2]);
    const res: Resource[] = [];
    const walls: GenResult['walls'] = [];
    const wolves: [number, number][] = [];
    const starts: Start[] = [];
    const ringR = n * (style === 'mediterranean' ? 0.4 : style === 'continental' ? 0.3 : naval ? 0.33 : 0.36);
    const a0 = r() * Math.PI * 2;
    order.forEach((pid, i) => {
        const a = a0 + (i / order.length) * Math.PI * 2;
        starts[pid] = { tx: Math.round(c + Math.cos(a) * ringR) - 2, ty: Math.round(c + Math.sin(a) * ringR) - 2 };
    });
    // Real maps: starts spread over the largest landmass, as far from each other and from water as it allows.
    const real = REAL_AREAS[style] ? realWater(style, n) : null;
    if (real) realStarts(real, n, r, order, starts, !!REAL_AREAS[style].isles);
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

    // Rivers: Highland has one across the map, Rivers three.
    const river =
        style === 'rivers' || style === 'highland' ? rivers(n, r, list, style === 'rivers' ? 3 : 1, water) : null;
    // Continental: a coast shaped by a few broad waves (peninsulas and bays) and finer noise, not a disc.
    const lobes =
        style === 'continental'
            ? [2, 3, 5].map((k, j) => ({ k, amp: n * [0.06, 0.045, 0.025][j], ph: r() * Math.PI * 2 }))
            : [];
    const coast = (x: number, y: number, i: number) => {
        const a = Math.atan2(y - c, x - c);
        // Kept off the map edge, so there is always sea to sail round it.
        const k = n * 0.42 + lobes.reduce((t, l) => t + Math.sin(l.k * a + l.ph) * l.amp, 0);
        return Math.min(k, n * 0.46) + (water[i] - 0.5) * 22;
    };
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
                    wet = river![i] > 0;
                    shallow = river![i] === 2;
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
                case 'nomad':
                    wet = water[i] > 0.82;
                    break;
                case 'continental': {
                    const d = dc(x, y),
                        k = coast(x, y, i),
                        // Solid ground around each base, its edge as ragged as the coast.
                        home = list.some((s) => Math.hypot(s.tx + 2 - x, s.ty + 2 - y) + (dirt[i] - 0.5) * 12 < 19);
                    wet = (d > k && !home) || (water[i] > 0.86 && d < k - 8);
                    // Small islands out at sea.
                    if (
                        wet &&
                        d > k + 6 &&
                        water[i] + (dirt[i] - 0.5) * 0.3 < 0.3 &&
                        Math.min(x, y, n - 1 - x, n - 1 - y) > 2
                    )
                        wet = false;
                    break;
                }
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
                    if (real) {
                        wet = real[i] > 0;
                        shallow = real[i] === 2;
                    } else wet = water[i] > (style === 'arabia' ? 0.8 : 0.72);
            }
            // Rivers are routed around the bases already; other water just keeps off them.
            if (!river && near(x, y, style === 'mediterranean' ? 10 : naval || real ? 7 : 15)) wet = false;
            // Gold Rush: the gold lies in a dry desert in the middle.
            const sands = style === 'gold_rush' && dc(x, y) + (water[i] - 0.5) * 10 + (dirt[i] - 0.5) * 4 < 17;
            if (sands) wet = false;
            map.terr[i] =
                wet && shallow
                    ? T.SHALLOW
                    : wet
                      ? T.WATER
                      : sands
                        ? T.SAND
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
    const clear = (x: number, y: number, rad: number, square = false) => {
        for (let dy = -rad; dy <= rad; dy++)
            for (let dx = -rad; dx <= rad; dx++)
                if (
                    map.inside(x + dx, y + dy) &&
                    !taken[(y + dy) * n + x + dx] &&
                    (square || dx * dx + dy * dy <= rad * rad + 1)
                )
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
        if (style === 'fortress') {
            const rad = 10;
            // A square of palisade, open toward the center and at the back.
            const gapA = Math.atan2(c - sy, c - sx);
            for (let dy = -rad; dy <= rad; dy++)
                for (let dx = -rad; dx <= rad; dx++) {
                    if (Math.max(Math.abs(dx), Math.abs(dy)) !== rad) continue;
                    const a = Math.atan2(dy, dx),
                        x = sx + dx,
                        y = sy + dy;
                    const off = Math.abs(Math.atan2(Math.sin(a - gapA), Math.cos(a - gapA)));
                    if (off < 0.16 || Math.abs(off - Math.PI) < 0.12) continue; // gates toward center and back
                    if (!map.inside(x, y) || !map.land(x, y) || taken[y * n + x]) continue;
                    taken[y * n + x] = 3;
                    walls.push({ owner: id, kind: 'palisade', tx: x, ty: y });
                }
            clear(sx, sy, rad - 1, true);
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
        const [bx, by] = ring(s, 7, 8);
        cluster('berry', bx, by, 6, true);
        const [gx, gy] = ring(s, 8, 10);
        cluster('gold', gx, gy, 7, true);
        const [sx2, sy2] = ring(s, 9, 11);
        cluster('stone', sx2, sy2, 5, true);
        if (style === 'fortress') {
            const [x, y] = ring(s, 6, 9);
            cluster('gold', x, y, 5, true);
            const [x2, y2] = ring(s, 6, 9);
            cluster('stone', x2, y2, 5, true);
        }
        const [g2x, g2y] = ring(s, 15, 19, out);
        cluster('gold', g2x, g2y, 6);
        for (let k = 0; k < 2; k++) {
            const [x, y] = ring(s, 14, 20);
            cluster('deer', x, y, 3);
        }
        const woodline = style === 'arabia' || style === 'archipelago' ? 22 : 28;
        for (let k = 0; k < (naval ? 3 : 2); k++) {
            const [x, y] = ring(s, 11, 14);
            cluster(style === 'oasis' ? 'tree' : style === 'tundra' || r() < 0.5 ? 'pine' : 'tree', x, y, woodline);
        }
    }

    // Center features.
    if (style === 'gold_rush') {
        for (let k = 0; k < 7; k++) {
            const a = r() * 7,
                d = 1 + r() * 5;
            cluster('gold', Math.round(c + Math.cos(a) * d), Math.round(c + Math.sin(a) * d), 11);
        }
        for (let k = 0; k < 6; k++) wolves.push([(c + (r() - 0.5) * 8) * TILE, (c + (r() - 0.5) * 8) * TILE]);
        clear(Math.round(c), Math.round(c), 7);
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
            : style === 'arabia'
              ? 0.68
              : style === 'oasis'
                ? 0.7
                : style === 'tundra'
                  ? 0.58
                  : naval
                    ? 0.58
                    : 0.63;
    for (let y = 0; y < n; y++)
        for (let x = 0; x < n; x++) {
            const i = y * n + x,
                v = wood[i];
            const edge = Math.min(x, y, n - 1 - x, n - 1 - y) < 3;
            if (taken[i] || map.terr[i] === T.WATER || map.terr[i] === T.SHALLOW || map.terr[i] === T.SAND) continue;
            if ((v > forestT || (edge && v > 0.45)) && !near(x, y, 9))
                place(style === 'oasis' ? 'tree' : style === 'tundra' || v > forestT + 0.1 ? 'pine' : 'tree', x, y);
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

    // Make sure every start can reach the first one: carve through trees, and water only when no land leads there.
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
    const solidAt = new Map<number, Resource>(); // one per tile at most (taken)
    for (const q of res) if (!q.loose) solidAt.set(q.ty * n + q.tx, q);
    for (const g of naval ? groups : [list]) {
        const first = g[0];
        for (const s of g.slice(1)) {
            if (flood([first], blocked())[(s.ty + 2) * n + s.tx + 2]) continue;
            // The shortest way over land, trees or not; else straight across.
            const from = new Int32Array(n * n).fill(-1),
                goal = (first.ty + 2) * n + first.tx + 2,
                q = [(s.ty + 2) * n + s.tx + 2];
            from[q[0]] = q[0];
            for (let h = 0; h < q.length && from[goal] < 0; h++) {
                const i = q[h],
                    x = i % n,
                    y = (i / n) | 0;
                for (const [nx, ny] of [
                    [x + 1, y],
                    [x - 1, y],
                    [x, y + 1],
                    [x, y - 1],
                ])
                    if (map.land(nx, ny) && from[ny * n + nx] < 0) {
                        from[ny * n + nx] = i;
                        q.push(ny * n + nx);
                    }
            }
            const way: [number, number][] = [],
                overland = from[goal] >= 0;
            if (!overland && real) continue; // real seas are crossed by ship
            if (overland)
                for (let i = goal; ; i = from[i]) {
                    way.push([i % n, (i / n) | 0]);
                    if (from[i] === i) break;
                }
            else
                for (let t = 0; t <= 1; t += 0.004)
                    way.push([
                        Math.round(s.tx + 2 + (first.tx - s.tx) * t),
                        Math.round(s.ty + 2 + (first.ty - s.ty) * t),
                    ]);
            for (const [cx, cy] of way)
                for (let dy = -1; dy <= 1; dy++)
                    for (let dx = -1; dx <= 1; dx++) {
                        const x = cx + dx,
                            y = cy + dy;
                        if (!map.inside(x, y)) continue;
                        const i = y * n + x;
                        if (!overland && map.terr[i] === T.WATER) map.terr[i] = T.SHALLOW;
                        const q = solidAt.get(i);
                        if (q) q.dead = true;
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
