/*
 * Copyright (c) 2026 Bastiaan van der Plaat
 *
 * SPDX-License-Identifier: MIT
 */

import {
    BLDS,
    FARM_CREW,
    BldKind,
    CIVS,
    COLORS,
    Cost,
    Player,
    RES,
    Res,
    TECHS,
    TILE,
    trainsAt,
    UNITS,
    UnitKind,
    Tag,
    unitCost,
} from './defs';
import { Building, Decal, decalLife, Ent, foot, Order, Particle, Projectile, reseed, Resource, Unit } from './entities';
import { biomeFor, GameMap, generate, T } from './map';
import { dist, Heap, rng, shade } from './util';

export type GameEvent =
    | { type: 'attacked'; owner: number; x: number; y: number }
    | { type: 'trained'; owner: number; unit: Unit }
    | { type: 'built'; owner: number; b: Building }
    | { type: 'research'; owner: number; tech: string }
    | { type: 'age'; owner: number; age: number }
    | { type: 'death'; e: Ent; x: number; y: number }
    | { type: 'hit'; x: number; y: number; melee: boolean }
    | { type: 'shoot'; x: number; y: number }
    | { type: 'gather'; u: Unit; res: Res }
    | { type: 'convert'; owner: number; x: number; y: number }
    | { type: 'wonder'; owner: number }
    | { type: 'end'; win: boolean; reason: 'conquest' | 'wonder' | 'relics' }
    | { type: 'defeated'; owner: number }
    | { type: 'unload'; owner: number; x: number; y: number }
    | { type: 'farmOut'; owner: number; x: number; y: number }
    | { type: 'tribute'; from: number; to: number; res: Res; amt: number }
    | { type: 'ruins'; owner: number; x: number; y: number };

export interface Slot {
    human: boolean;
    civ: string;
    color: number;
    team: number;
    diff: number;
    name: string;
}

export interface Settings {
    seed: number;
    map: string;
    size: number;
    slots: Slot[];
    resources: number; // 0 standard, 1 medium, 2 high
    startAge: number;
    reveal: 'normal' | 'explored' | 'all';
    popLimit: number;
    victory: 'standard' | 'conquest';
}

export const WILD = 9; // wildlife (wolves): hostile to everyone
const START_RES = [
    { food: 200, wood: 200, gold: 100, stone: 200 },
    { food: 500, wood: 500, gold: 300, stone: 300 },
    { food: 1000, wood: 1000, gold: 1000, stone: 1000 },
];

export function newPlayer(id: number, slot?: Slot, cfg?: Settings): Player {
    const col = id === 0 ? '#9a9a9a' : id === WILD ? '#7a7f86' : COLORS[slot?.color ?? 0].color;
    const p: Player = {
        id,
        civ: slot?.civ ?? 'britons',
        team: slot?.team ?? 0,
        active: !!slot,
        human: !!slot?.human,
        diff: slot?.diff ?? 1,
        popLimit: cfg?.popLimit ?? 200,
        gatherKind: {},
        price: { food: 100, wood: 100, gold: 100, stone: 130 },
        res: { ...START_RES[cfg?.resources ?? 0] },
        age: cfg?.startAge ?? 0,
        techs: new Set(),
        mods: {},
        gather: { food: 1, wood: 1, gold: 1, stone: 1 },
        carry: 0,
        cargo: 0,
        vilSpeed: 0,
        farmFood: 0,
        trainSpeed: 0,
        trainAt: {},
        buildSpeed: 0,
        heal: 1,
        faith: 1,
        bldAtk: 0,
        bldArrows: 0,
        bldRange: 0,
        bldHp: 0,
        costMod: {},
        tradeFee: 0.3,
        tributeFee: 0.3,
        defeated: !slot,
        color: col,
        dark: shade(col, -0.45),
        light: shade(col, 0.45),
        name: id === 0 ? 'Nature' : id === WILD ? 'Wildlife' : (slot?.name ?? ''),
        stats: { trained: 0, killed: 0, lost: 0, razed: 0, gathered: 0, ages: [] },
    };
    if (slot) CIVS[p.civ].apply(p);
    return p;
}

// One timeline point; arrays are indexed by player id.
export interface Sample {
    t: number;
    score: number[];
    army: number[];
    vils: number[];
}
const SAMPLE = 20; // seconds between timeline points

const QUEUE_LIMIT = 10;
const MELEE_REACH = 20;
const HILL_STEP = 0.12; // height difference that counts as high ground
const CELL = 64;
const RES_CHUNK = 8; // tiles per side of a chunk in the resource index
const SEEN = 4; // tiles per cell of an AI side's explored map

export class World {
    map: GameMap;
    n: number;
    players: Player[];
    units: Unit[] = [];
    blds: Building[] = [];
    res: Resource[] = [];
    proj: Projectile[] = [];
    parts: Particle[] = [];
    decals: Decal[] = [];
    time = 0;
    vis: Uint8Array; // human visibility: 0 unexplored, 1 explored, 2 visible
    over = false;
    won = false;
    starts: { tx: number; ty: number }[];
    relicTotal = 0;
    relicT = 0;
    relicOwner = 0;
    ruinT = 0;
    seen: Uint8Array[] = []; // AI players, per cell: 0 unexplored, 1 explored, 2 in sight now (humans use vis)
    plans: Record<number, { target: Ent; t: number }> = {}; // per team: the target of the latest attack
    focus: Record<number, { foe: number; t: number }> = {}; // per team: the player its AIs go for together
    alarms: Record<number, { x: number; y: number; t: number; by: number }> = {}; // per team: a base under attack
    private seenT = 0;
    listeners: ((e: GameEvent) => void)[] = [];
    rand = rng(1);
    gatherBonus = [1, 1, 1];
    revealAll = false;
    hist: Sample[] = []; // timeline for the post-game graph
    private hash = new Map<number, Unit[]>();
    // Indexes into res: tile-bound resources by chunk, and those that move. Rebuilt when res is compacted.
    private resGrid: { chunks: Map<number, number[]>; loose: number[] } | null = null;
    private fogT = 0;
    private defeatT = 0;
    private attackT = [0, 0, 0];

    constructor(public cfg: Settings) {
        reseed(cfg.seed ^ 0x5bd1e995);
        this.n = cfg.size;
        this.map = new GameMap(this.n);
        this.map.ally = (a, b) => this.ally(a, b);
        this.vis = new Uint8Array(this.n * this.n);
        this.players = Array.from({ length: 10 }, (_, i) =>
            newPlayer(i, i && i !== WILD ? cfg.slots[i - 1] : undefined, cfg),
        );
        // Team bonuses, as in AoE2: each civilization on the team gives its bonus once, however many share it.
        for (const p of this.active())
            for (const civ of new Set(
                this.active()
                    .filter((q) => this.ally(p.id, q.id))
                    .map((q) => q.civ),
            ))
                CIVS[civ].teamApply(p);
        const r = rng(cfg.seed);
        this.rand = r;
        // Teammates sit next to each other around the map.
        const ids = this.active()
            .map((p) => p.id)
            .sort(() => r() - 0.5)
            .sort((a, b) => (this.players[a].team || 10 + a) - (this.players[b].team || 10 + b));
        this.map.biome = biomeFor(cfg.map, cfg.seed);
        const gen = generate(
            this.map,
            r,
            ids,
            cfg.map,
            this.players.map((p) => p.team),
        );
        this.starts = gen.starts;
        for (const res of gen.res) this.addRes(res);
        this.relicTotal = gen.res.filter((x) => x.type === 'relic').length;
        for (const wl of gen.walls) this.addBuilding(wl.kind, wl.owner, wl.tx, wl.ty, true);
        for (const [x, y] of gen.wolves) this.spawn('wolf', WILD, x, y);
        for (const id of ids) {
            const s = this.starts[id],
                p = this.players[id];
            if (cfg.map === 'nomad') {
                p.res.wood += 275;
                for (let k = 0; k < 4; k++) {
                    const t = this.map.nearestFree(
                        s.tx + 2 + Math.round((this.rand() - 0.5) * 10),
                        s.ty + 2 + Math.round((this.rand() - 0.5) * 10),
                    ) ?? [s.tx, s.ty];
                    this.spawn(k === 3 ? 'scout' : 'villager', id, (t[0] + 0.5) * TILE, (t[1] + 0.5) * TILE);
                }
                continue;
            }
            const tc = this.addBuilding('town_center', id, s.tx, s.ty, true);
            for (let k = 0; k < 3 + (cfg.startAge > 0 ? 2 : 0); k++) this.spawnNear(tc, 'villager');
            this.spawnNear(tc, 'scout');
            if (cfg.startAge > 1) this.spawnNear(tc, 'villager');
            for (let k = 0; k < cfg.startAge; k++) {
                const t = this.map.nearestFree(s.tx - 3 - k * 3, s.ty + 6);
                if (t && this.canPlace('house', t[0], t[1], 0)) this.addBuilding('house', id, t[0], t[1], true);
            }
        }
        if (cfg.reveal === 'explored') this.vis.fill(1);
        if (cfg.reveal === 'all') this.revealAll = true;
        this.updateFog();
        this.explore();
        this.sample();
    }

    // Restore what a saved game leaves out.
    revive() {
        this.listeners = [];
        this.hash = new Map();
        this.resGrid = null;
        this.room = new Map();
        this.map.scratch();
        this.map.ally = (a, b) => this.ally(a, b);
        // Saves from before hills and trade: flat ground and the standard fees.
        this.map.height ??= new Float32Array(this.n * this.n);
        // Saves from before looks: only Oasis was desert.
        const old = this.map as GameMap & { desert?: boolean };
        old.biome ??= old.desert ? 'desert' : 'grass';
        delete old.desert;
        for (const b of this.blds) b.farmers ??= []; // saves from when a farm had one farmer
        for (const p of this.players) {
            p.costMod ??= {};
            p.tradeFee ??= 0.3;
            p.tributeFee ??= 0.3;
        }
        for (const b of this.blds) b.solid ??= true; // older saves: every building took its tiles
        for (const b of this.blds) if (b.vert === undefined) this.oldGate(b);
        this.ruinT ??= 0;
        this.rebuildHash(); // the AI looks around before the first step after loading
        this.seenT ??= 0;
        this.plans ??= {};
        this.focus ??= {};
        this.alarms ??= {};
        if (!this.seen) {
            this.seen = [];
            this.explore();
            for (const s of this.seen) s?.fill(1);
        } // older saves: the AI knew the map
    }

    private sample() {
        const s: Sample = { t: this.time, score: [], army: [], vils: [] };
        for (const p of this.active()) {
            s.score[p.id] = this.score(p);
            s.army[p.id] = 0;
            s.vils[p.id] = 0;
        }
        for (const u of this.units)
            if (s.army[u.owner] !== undefined) u.type === 'villager' ? s.vils[u.owner]++ : s.army[u.owner]++;
        this.hist.push(s);
    }

    active() {
        return this.players.filter((p) => p.active);
    }
    ally(a: number, b: number) {
        return (
            a === b ||
            (a !== WILD && b !== WILD && !!this.players[a].team && this.players[a].team === this.players[b].team)
        );
    }
    side(id: number) {
        const t = this.players[id].team;
        return t ? 'T' + t : 'P' + id;
    }

    on(fn: (e: GameEvent) => void) {
        this.listeners.push(fn);
    }
    emit(e: GameEvent) {
        for (const l of this.listeners) l(e);
    }

    // ---------- entity management ----------
    addRes(r: Resource) {
        this.res.push(r);
        if (this.resGrid) this.indexRes(this.res.length - 1);
        if (!r.loose) this.map.block(r.ty * this.n + r.tx, r.id);
    }

    addBuilding(kind: BldKind, owner: number, tx: number, ty: number, built = false, vert = false) {
        const b = new Building(kind, owner, tx, ty, vert);
        this.blds.push(b);
        if (built) {
            b.built = true;
            b.progress = 1;
            b.hp = this.bMax(b);
            this.claim(b);
            this.onComplete(b, false);
        }
        return b;
    }

    // A building takes its tiles once it is going up: units can walk over a foundation until then, and any
    // standing on it are moved aside.
    private claim(b: Building) {
        b.solid = true;
        if (b.def.walkable) return;
        // A gate takes the place of the wall under it only now, so the wall stays shut until then.
        if (b.def.gate) for (const o of this.wallsUnder(b.owner, b.tx, b.ty, b.w, b.h)) o.dead = true;
        for (let y = b.ty; y < b.ty + b.h; y++)
            for (let x = b.tx; x < b.tx + b.w; x++)
                this.map.block(y * this.n + x, b.id, b.def.gate ? b.owner : undefined);
        // Each unit is moved as itself: a gate lets its own side stand in it, and pushes enemies out.
        const who = this.map.who;
        for (const u of this.units)
            if (!u.garrisoned && this.inRect(u.x, u.y, b)) {
                this.map.who = u.owner;
                this.eject(u);
            } else if (u.path.some((p) => this.inRect(p.x, p.y, b))) {
                u.path = []; // its way runs through the new building: find another
                u.repath = 0;
            }
        this.map.who = who;
    }

    // This owner's plain wall pieces, started or not, within a footprint.
    private wallsUnder(owner: number, tx: number, ty: number, w: number, h: number) {
        return this.blds.filter(
            (o) =>
                !o.dead &&
                o.owner === owner &&
                o.def.wall &&
                !o.def.gate &&
                o.tx < tx + w &&
                o.ty < ty + h &&
                o.tx + o.w > tx &&
                o.ty + o.h > ty,
        );
    }

    // A foundation not yet started on the tile: open ground for now, but taken.
    pendingAt(x: number, y: number) {
        return this.blds.some(
            (b) => !b.dead && !b.solid && !b.def.walkable && x >= b.tx && y >= b.ty && x < b.tx + b.w && y < b.ty + b.h,
        );
    }

    spawn(kind: UnitKind, owner: number, x: number, y: number) {
        const u = new Unit(kind, owner, x, y);
        u.hp = this.uMax(u);
        this.units.push(u);
        return u;
    }

    spawnNear(b: Building, kind: UnitKind) {
        const t = this.freeAround(b, b.rally?.x, b.rally?.y, !!UNITS[kind].naval);
        return this.spawn(
            kind,
            b.owner,
            (t[0] + 0.5) * TILE + (this.rand() - 0.5) * 8,
            (t[1] + 0.5) * TILE + (this.rand() - 0.5) * 8,
        );
    }

    freeAround(b: Building, px?: number, py?: number, nav = false): [number, number] {
        const opts: [number, number][] = [];
        for (let r = 1; r < 6 && !opts.length; r++)
            for (let y = b.ty - r; y < b.ty + b.h + r; y++)
                for (let x = b.tx - r; x < b.tx + b.w + r; x++)
                    if (
                        (x === b.tx - r || y === b.ty - r || x === b.tx + b.w + r - 1 || y === b.ty + b.h + r - 1) &&
                        this.map.free(x, y, nav)
                    )
                        opts.push([x, y]);
        if (!opts.length) return [b.tx, b.ty + b.h];
        // Ships must not start in a pocket the dock closes off from open water.
        if (nav) {
            const open = opts.filter(([x, y]) => this.roomy(x, y, nav));
            if (open.length) opts.splice(0, opts.length, ...open);
        }
        const tx = px ?? b.x,
            ty = py ?? b.y + 200;
        opts.sort(
            (a, c) =>
                dist((a[0] + 0.5) * TILE, (a[1] + 0.5) * TILE, tx, ty) -
                dist((c[0] + 0.5) * TILE, (c[1] + 0.5) * TILE, tx, ty),
        );
        return opts[Math.min(opts.length - 1, Math.floor(this.rand() * Math.min(3, opts.length)))];
    }

    // Is (x, y) part of a free area of at least `need` tiles?
    private roomy(x: number, y: number, nav: boolean, need = 40) {
        const seen = new Set([y * this.n + x]),
            todo = [[x, y]];
        while (todo.length && seen.size < need) {
            const [cx, cy] = todo.pop()!;
            for (const [dx, dy] of [
                [1, 0],
                [-1, 0],
                [0, 1],
                [0, -1],
            ]) {
                const nx = cx + dx,
                    ny = cy + dy,
                    i = ny * this.n + nx;
                if (!seen.has(i) && this.map.free(nx, ny, nav)) {
                    seen.add(i);
                    todo.push([nx, ny]);
                }
            }
        }
        return seen.size >= need;
    }

    eject(u: Unit) {
        const t = this.map.nearestFree(Math.floor(u.x / TILE), Math.floor(u.y / TILE), 12, u.naval);
        if (t) {
            u.x = (t[0] + 0.5) * TILE;
            u.y = (t[1] + 0.5) * TILE;
        }
        u.path = [];
    }

    inRect(x: number, y: number, b: Building) {
        return x >= b.tx * TILE && y >= b.ty * TILE && x < (b.tx + b.w) * TILE && y < (b.ty + b.h) * TILE;
    }

    uMax(u: Unit) {
        return UNITS[u.type].hp + (this.players[u.owner].mods[u.type]?.hp ?? 0);
    }
    bMax(b: Building) {
        return Math.round(b.def.hp * (1 + this.players[b.owner].bldHp));
    }
    maxHp(e: Ent) {
        return e instanceof Unit ? this.uMax(e) : e instanceof Building ? this.bMax(e) : 1;
    }
    los(u: Unit) {
        return u.def.los + (this.players[u.owner].mods[u.type]?.los ?? 0);
    }
    private buildingLos(b: Building) {
        const techs = this.players[b.owner].techs;
        const bonus = (techs.has('town_watch') ? 4 : 0) + (techs.has('town_patrol') ? 4 : 0);
        return (b.built ? b.def.los + bonus : 1) + b.size / 2;
    }
    arrowAttack(b: Building) {
        const p = this.players[b.owner];
        // Fletching and Bodkin Arrow each add one damage per tile of extra range.
        return b.def.atk! + p.bldAtk + p.bldRange;
    }
    stat(u: Unit) {
        const d = u.def,
            m = this.players[u.owner].mods[u.type];
        return {
            atk: d.atk + (m?.atk ?? 0),
            ma: d.ma + (m?.ma ?? 0),
            pa: d.pa + (m?.pa ?? 0),
            range: d.range ? d.range + (m?.range ?? 0) : 0,
            bonus: m?.bonus ?? 0,
            speed: (d.speed + (m?.speed ?? 0)) * (u.type === 'villager' ? 1 + this.players[u.owner].vilSpeed : 1),
        };
    }

    // Room left under each owner's population cap this tick (counting what was trained in it).
    private room = new Map<number, number>();
    private roomFor(owner: number) {
        let r = this.room.get(owner);
        if (r === undefined) this.room.set(owner, (r = this.popCap(owner) - this.pop(owner)));
        return r;
    }

    pop(owner: number) {
        let n = 0;
        for (const u of this.units) if (u.owner === owner) n++;
        return n;
    }
    score(p: Player) {
        const s = p.stats;
        return Math.floor(s.gathered / 10 + s.killed * 6 + s.razed * 20 + p.age * 120 + p.techs.size * 15);
    }
    popCap(owner: number) {
        let c = 0;
        for (const b of this.blds) if (b.owner === owner && b.built) c += b.def.pop ?? 0;
        return Math.min(this.players[owner].popLimit, c);
    }
    hostile(a: number, b: number) {
        return a !== b && a !== 0 && b !== 0 && !this.ally(a, b);
    }
    live(e: Ent | undefined | null): e is Ent {
        return !!e && !e.dead;
    }

    afford(p: Player, c: Cost) {
        return RES.every((r) => p.res[r] >= (c[r] ?? 0));
    }
    pay(p: Player, c: Cost, sign = 1) {
        for (const r of RES) p.res[r] -= sign * (c[r] ?? 0);
    }
    missing(p: Player, c: Cost) {
        return RES.filter((r) => p.res[r] < (c[r] ?? 0));
    }

    // ---------- placement ----------
    canPlace(kind: BldKind, tx: number, ty: number, owner: number, vert = false) {
        const [w, h] = foot(kind, vert);
        for (let y = ty; y < ty + h; y++)
            for (let x = tx; x < tx + w; x++) {
                if (!(BLDS[kind].water ? this.map.water(x, y) : this.map.land(x, y))) return false;
                if (this.map.occ[y * this.n + x] && !(BLDS[kind].gate && this.wallAt(x, y, owner))) return false;
                if (owner === 1 && !this.vis[y * this.n + x]) return false;
            }
        // Foundations and walkable buildings (farms) hold no tiles: none may overlap.
        if (
            this.blds.some(
                (b) =>
                    !b.dead &&
                    (b.def.walkable || !b.solid) &&
                    !(BLDS[kind].gate && b.owner === owner && b.def.wall && !b.def.gate) &&
                    tx < b.tx + b.w &&
                    ty < b.ty + b.h &&
                    b.tx < tx + w &&
                    b.ty < ty + h,
            )
        )
            return false;
        return !BLDS[kind].water || this.shore(tx, ty, w);
    }

    // A building from a save before gates were two tiles long: a gate grows into the next tile along its wall,
    // taking the place of the wall piece there, or else becomes a wall piece itself.
    private oldGate(b: Building) {
        b.vert = this.gateVert(b.tx, b.ty, b.owner);
        if (!b.def.gate) return;
        const [x, y] = b.vert ? [b.tx, b.ty + 1] : [b.tx + 1, b.ty],
            i = y * this.n + x,
            next = this.wallAt(x, y, b.owner);
        if (next || (this.map.land(x, y) && !this.map.occ[i])) {
            if (next) next.dead = true;
            this.map.block(i, b.id, b.owner);
            b.x = (b.tx + b.w / 2) * TILE;
            b.y = (b.ty + b.h / 2) * TILE;
            this.blds = this.blds.filter((o) => !o.dead);
        } else {
            b.type = b.type === 'gate' ? 'stone_wall' : 'palisade';
            b.hp = Math.min(b.hp, this.bMax(b));
            this.map.block(b.ty * this.n + b.tx, b.id, 0);
        }
    }

    // Should a gate at this tile run north-south? Yes when more of this owner's wall (foundations too) lines up
    // that way around it.
    gateVert(tx: number, ty: number, owner: number) {
        const wall = (x: number, y: number) =>
            this.blds.some(
                (b) =>
                    !b.dead &&
                    b.owner === owner &&
                    b.def.wall &&
                    x >= b.tx &&
                    y >= b.ty &&
                    x < b.tx + b.w &&
                    y < b.ty + b.h,
            );
        const run = (dx: number, dy: number) =>
            [-1, 0, 1, 2].filter((i) => wall(tx + dx * i, ty + dy * i) || !this.map.land(tx + dx * i, ty + dy * i))
                .length;
        return run(0, 1) > run(1, 0);
    }

    // A finished plain wall of this owner on the tile (a gate may replace it).
    private wallAt(x: number, y: number, owner: number) {
        const id = this.map.occ[y * this.n + x];
        return this.blds.find((b) => b.id === id && b.owner === owner && b.def.wall && !b.def.gate && !b.dead) ?? null;
    }

    // A dock needs land along one side for its builders.
    private shore(tx: number, ty: number, s: number) {
        let land = 0;
        for (let i = 0; i < s; i++)
            for (const [x, y] of [
                [tx + i, ty - 1],
                [tx + i, ty + s],
                [tx - 1, ty + i],
                [tx + s, ty + i],
            ])
                if (this.map.land(x, y)) land++;
        return land >= 2 && land <= s * 3;
    }

    // Can unit u get next to e? Land units stay on their landmass and ships on their sea.
    reaches(u: Unit, e: Ent) {
        const m = this.map,
            home = m.compAt(u.x, u.y);
        const tx = Math.floor(e.x / TILE),
            ty = Math.floor(e.y / TILE);
        if (e instanceof Unit || (e instanceof Resource && e.loose))
            return m.compAt(e.x, e.y) === home || (e instanceof Unit && e.naval !== u.naval);
        const [w, h] = e instanceof Building ? [e.w, e.h] : [1, 1],
            x0 = e instanceof Building ? e.tx : tx,
            y0 = e instanceof Building ? e.ty : ty;
        for (let y = y0 - 1; y <= y0 + h; y++)
            for (let x = x0 - 1; x <= x0 + w; x++) if (m.inside(x, y) && m.comp[y * this.n + x] === home) return true;
        return false;
    }

    buildReq(owner: number, kind: BldKind): string {
        const p = this.players[owner],
            d = BLDS[kind];
        const homeless =
            kind === 'town_center' && !this.blds.some((b) => b.owner === owner && b.type === 'town_center');
        if (p.age < d.age && !homeless) return `Requires the ${['Dark', 'Feudal', 'Castle', 'Imperial'][d.age]} Age`;
        if (d.req && !this.blds.some((b) => b.owner === owner && b.type === d.req && b.built))
            return `Requires a ${BLDS[d.req].name}`;
        return '';
    }

    place(owner: number, kind: BldKind, tx: number, ty: number, builders: Unit[], vert = false): Building | string {
        const p = this.players[owner];
        const req = this.buildReq(owner, kind);
        if (req) return req;
        if (!this.canPlace(kind, tx, ty, owner, vert)) return 'Cannot build there';
        if (!this.afford(p, BLDS[kind].cost)) return `Not enough ${this.missing(p, BLDS[kind].cost).join(' and ')}`;
        this.pay(p, BLDS[kind].cost);
        // A gate over wall foundations not yet started replaces them now (paid back); standing wall gives way
        // once the gate is going up.
        const [w, h] = foot(kind, vert);
        if (BLDS[kind].gate)
            for (const o of this.wallsUnder(owner, tx, ty, w, h))
                if (!o.solid) {
                    o.dead = true;
                    this.pay(p, BLDS[o.type].cost, -1);
                }
        const b = this.addBuilding(kind, owner, tx, ty, false, vert);
        for (const u of builders) this.order(u, { type: 'build', target: b });
        return b;
    }

    // ---------- production ----------
    canTrain(b: Building, k: UnitKind): string {
        const p = this.players[b.owner];
        if (!trainsAt(p, b.type).includes(k)) return 'Cannot train here';
        if (p.age < UNITS[k].age) return `Requires the ${['Dark', 'Feudal', 'Castle', 'Imperial'][UNITS[k].age]} Age`;
        return '';
    }

    train(b: Building, k: UnitKind, count = 1): string {
        const p = this.players[b.owner];
        if (!b.built || !trainsAt(p, b.type).includes(k)) return 'Cannot train here';
        const req = this.canTrain(b, k);
        if (req) return req;
        for (let i = 0; i < count; i++) {
            if (b.queue.length >= QUEUE_LIMIT) return 'Queue is full';
            const cost = unitCost(p, k);
            if (!this.afford(p, cost)) return `Not enough ${this.missing(p, cost).join(' and ')}`;
            this.pay(p, cost);
            b.queue.push({ unit: k, t: 0, paid: cost });
        }
        return '';
    }

    techState(owner: number, id: string): 'done' | 'busy' | 'locked' | 'ok' {
        const p = this.players[owner],
            t = TECHS[id];
        if (p.techs.has(id) || (t.ageUp && p.age >= t.ageUp)) return 'done';
        if (this.blds.some((b) => b.owner === owner && b.queue.some((q) => q.tech === id))) return 'busy';
        if (p.age < t.age || (t.req && !p.techs.has(t.req))) return 'locked';
        return 'ok';
    }

    research(b: Building, id: string): string {
        const p = this.players[b.owner],
            t = TECHS[id];
        const st = this.techState(b.owner, id);
        if (st !== 'ok') return st === 'locked' ? 'Not available yet' : 'Already researched';
        if (!b.built || t.at !== b.type) return 'Cannot research here';
        if (b.queue.length >= QUEUE_LIMIT) return 'Queue is full';
        if (!this.afford(p, t.cost)) return `Not enough ${this.missing(p, t.cost).join(' and ')}`;
        this.pay(p, t.cost);
        b.queue.push({ tech: id, t: 0 });
        return '';
    }

    cancel(b: Building, i: number) {
        const q = b.queue[i];
        if (!q) return;
        b.queue.splice(i, 1);
        this.pay(
            this.players[b.owner],
            q.paid ?? (q.unit ? unitCost(this.players[b.owner], q.unit) : TECHS[q.tech!].cost),
            -1,
        );
    }

    private finishTech(owner: number, id: string) {
        const p = this.players[owner],
            t = TECHS[id];
        p.techs.add(id);
        // What raises maximum hit points raises current ones by as much, as in AoE2: whatever was whole stays
        // whole, and the damaged gain the same.
        const mine = [...this.units, ...this.blds].filter((e) => e.owner === owner && !e.dead),
            before = mine.map((e) => this.maxHp(e));
        t.apply(p);
        mine.forEach((e, i) => (e.hp += Math.max(0, this.maxHp(e) - before[i])));
        if (t.ageUp) {
            p.age = t.ageUp;
            p.stats.ages[p.age] = this.time;
            this.emit({ type: 'age', owner, age: p.age });
        } else this.emit({ type: 'research', owner, tech: id });
    }

    // ---------- orders ----------
    order(u: Unit, o: Order) {
        if (u.garrisoned) return;
        u.order = o;
        u.path = [];
        u.repath = 0;
        u.stuck = 0;
        u.sx = Infinity;
        u.fails = 0;
        u.channel = 0;
        if (o.type !== 'gather' && o.type !== 'return') u.task = o.type === 'build' ? 'build' : null;
    }

    // A player order: replaces what the unit is doing, or with queue (shift) runs after it.
    give(u: Unit, o: Order, queue = false) {
        if (queue && u.order.type !== 'idle') {
            u.queue.push(o);
            return;
        }
        u.queue = [];
        this.order(u, o);
    }

    // Group move with a loose formation around the target point. With patrol, units walk back and forth.
    moveGroup(us: Unit[], x: number, y: number, amove = false, queue = false, patrol = false) {
        const n = us.length,
            cols = Math.ceil(Math.sqrt(n)),
            sp = 20;
        const cx = us.reduce((s, u) => s + u.x, 0) / n,
            cy = us.reduce((s, u) => s + u.y, 0) / n;
        const ang = Math.atan2(y - cy, x - cx);
        const sorted = [...us].sort((a, b) => a.def.range - b.def.range || a.id - b.id);
        sorted.forEach((u, i) => {
            if (u.cargo.length && this.map.land(Math.floor(x / TILE), Math.floor(y / TILE)))
                return this.give(u, { type: 'unload', x, y, amove }, queue);
            const r = Math.floor(i / cols),
                c = i % cols;
            const ox = (c - (cols - 1) / 2) * sp,
                oy = -r * sp;
            const gx = x + Math.cos(ang) * oy - Math.sin(ang) * ox,
                gy = y + Math.sin(ang) * oy + Math.cos(ang) * ox;
            const last = queue ? (u.queue[u.queue.length - 1] ?? u.order) : u.order,
                from = queue && last.x !== undefined ? { x: last.x, y: last.y! } : { x: u.x, y: u.y };
            this.give(
                u,
                {
                    type: 'move',
                    x: n > 1 ? gx : x,
                    y: n > 1 ? gy : y,
                    amove: amove || patrol,
                    back: patrol ? from : undefined,
                },
                queue,
            );
        });
    }

    // Context sensitive right-click on an entity.
    command(us: Unit[], e: Ent, owner: number, queue = false) {
        const go = (u: Unit, o: Order) => this.give(u, o, queue);
        if (e instanceof Unit && e.owner === owner && e.def.cargo) this.fetch(e, us);
        for (const u of us) {
            if (u.owner !== owner) continue;
            // A loaded transport sails to whatever was clicked on land and puts its troops ashore.
            if (
                u.cargo.length &&
                !(e instanceof Unit && e.naval) &&
                this.map.land(Math.floor(e.x / TILE), Math.floor(e.y / TILE))
            )
                go(u, { type: 'unload', x: e.x, y: e.y, amove: this.hostile(owner, e.owner) });
            else if (!u.naval && e instanceof Unit && e.owner === owner && e.def.cargo)
                go(u, { type: 'board', target: e });
            else if (
                u.def.trade &&
                e instanceof Building &&
                e.built &&
                e.type === (u.naval ? 'dock' : 'market') &&
                !this.hostile(owner, e.owner)
            ) {
                const home = this.tradeHome(u, e);
                go(u, home ? { type: 'trade', target: e, from: home, to: e } : { type: 'move', x: e.x, y: e.y });
            } else if (u.type === 'fishing_ship')
                go(
                    u,
                    e instanceof Resource && (e.type === 'fish' || e.type === 'deep_fish')
                        ? { type: 'gather', target: e }
                        : { type: 'move', x: e.x, y: e.y },
                );
            else if (u.type === 'monk' && e instanceof Resource && e.type === 'relic')
                go(u, { type: 'pickup', target: e });
            else if (
                u.type === 'monk' &&
                u.relic &&
                e instanceof Building &&
                e.owner === owner &&
                e.type === 'monastery'
            )
                go(u, { type: 'garrison', target: e });
            else if (e instanceof Resource && u.type === 'villager' && e.info.rate && e.type !== 'deep_fish')
                go(u, { type: 'gather', target: e });
            else if (e instanceof Building && e.owner === owner && u.type === 'villager') {
                if (e.type === 'farm' && e.built) {
                    const f = this.farmFor(e, u);
                    if (f) f.farmers.push(u);
                    go(u, f ? { type: 'gather', target: f } : { type: 'move', x: e.x, y: e.y });
                } else if (!e.built || e.hp < this.bMax(e)) go(u, { type: 'build', target: e });
                else if (u.carry && e.def.drop?.includes(u.carry.res)) go(u, { type: 'return', target: e });
                else if (e.type === 'town_center' || e.type === 'castle') go(u, { type: 'garrison', target: e });
                else go(u, { type: 'move', x: e.x, y: e.y + (e.size * TILE) / 2 + 12 });
            } else if (e instanceof Unit && u.type === 'monk') {
                if (this.hostile(e.owner, owner) && e.def.tag !== 'animal') go(u, { type: 'convert', target: e });
                else if (this.ally(owner, e.owner)) go(u, { type: 'heal', target: e });
            } else if (this.hostile(e.owner, owner) && !(e instanceof Resource) && this.canHit(u, e)) {
                if ((u.type === 'ram' || u.type === 'trebuchet') && !(e instanceof Building))
                    go(u, { type: 'move', x: e.x, y: e.y });
                else go(u, { type: 'attack', target: e });
            } else if (e instanceof Resource && e.animal && u.def.atk > 0 && u.type !== 'villager') {
                go(
                    u,
                    e.alive && u.def.tag !== 'siege' && !u.naval
                        ? { type: 'attack', target: e }
                        : { type: 'move', x: e.x, y: e.y },
                );
            } else if (
                e instanceof Building &&
                e.owner === owner &&
                (e.type === 'town_center' || e.type === 'castle') &&
                u.def.tag !== 'siege' &&
                u.def.tag !== 'cavalry'
            ) {
                go(u, { type: 'garrison', target: e });
            } else go(u, { type: 'move', x: e.x, y: e.y });
        }
    }

    // Ships meet boarding units at the closest shore.
    private fetch(ship: Unit, us: Unit[]) {
        const land = us.filter((u) => !u.naval);
        if (!land.length || ship.order.type !== 'idle') return;
        const cx = land.reduce((a, u) => a + u.x, 0) / land.length,
            cy = land.reduce((a, u) => a + u.y, 0) / land.length;
        const p = this.landing(ship, cx, cy);
        if (p) this.order(ship, { type: 'move', x: p.x, y: p.y });
    }

    // Water tile next to the landmass at (x, y), reachable by the ship.
    landing(ship: Unit, x: number, y: number) {
        const m = this.map,
            n = this.n,
            want = m.compAt(x, y);
        if (want <= 0) return null;
        const goal = (gx: number, gy: number) => {
            for (let dy = -1; dy <= 1; dy++)
                for (let dx = -1; dx <= 1; dx++)
                    if (
                        m.inside(gx + dx, gy + dy) &&
                        m.comp[(gy + dy) * n + gx + dx] === want &&
                        m.free(gx + dx, gy + dy)
                    )
                        return true;
            return false;
        };
        const r = m.path(
            Math.floor(ship.x / TILE),
            Math.floor(ship.y / TILE),
            goal,
            Math.floor(x / TILE),
            Math.floor(y / TILE),
            true,
        );
        if (!r.ok) return null;
        const last = r.tiles[r.tiles.length - 1];
        return last ?? { x: ship.x, y: ship.y };
    }

    canHit(u: Unit, e: Ent) {
        if (u.def.atk === 0 && u.type !== 'monk') return false;
        if (e instanceof Unit && e.naval !== u.naval && !u.def.range) return false; // melee can't reach across the shore
        return true;
    }

    garrisonCap(b: Building) {
        return b.type === 'castle' ? 20 : 15;
    }

    bell(b: Building) {
        const tcs = this.blds.filter(
            (t) => t.owner === b.owner && t.built && (t.type === 'town_center' || t.type === 'castle'),
        );
        for (const u of this.units) {
            if (u.owner !== b.owner || u.type !== 'villager' || u.garrisoned) continue;
            const t = tcs.sort((a, c) => dist(a.x, a.y, u.x, u.y) - dist(c.x, c.y, u.x, u.y))[0];
            if (t && dist(t.x, t.y, u.x, u.y) < 20 * TILE) this.order(u, { type: 'garrison', target: t });
        }
    }

    ungarrison(b: Building) {
        for (const u of b.garrison) {
            u.garrisoned = null;
            const t = this.freeAround(b, b.rally?.x, b.rally?.y);
            u.x = (t[0] + 0.5) * TILE;
            u.y = (t[1] + 0.5) * TILE;
            if (u.lastRes && this.live(u.lastRes)) this.order(u, { type: 'gather', target: u.lastRes });
            else this.order(u, { type: 'idle' });
        }
        b.garrison = [];
    }

    trade(owner: number, r: Res, buy: boolean): string {
        const p = this.players[owner];
        if (!this.blds.some((b) => b.owner === owner && b.type === 'market' && b.built)) return 'Requires a Market';
        const price = Math.round(p.price[r]);
        if (buy) {
            if (p.res.gold < price) return 'Not enough gold';
            p.res.gold -= price;
            p.res[r] += 100;
            p.price[r] = Math.min(999, p.price[r] + 6);
        } else {
            if (p.res[r] < 100) return `Not enough ${r}`;
            p.res[r] -= 100;
            p.res.gold += Math.floor(price * (1 - p.tradeFee));
            p.price[r] = Math.max(25, p.price[r] - 6);
        }
        return '';
    }

    // Send resources to an ally, minus the tribute fee. Needs a Market, as in the classic game.
    tribute(from: number, to: number, r: Res, amt: number): string {
        const p = this.players[from],
            q = this.players[to];
        if (from === to || !this.ally(from, to) || !q.active || q.defeated) return 'Choose an ally';
        if (!this.blds.some((b) => b.owner === from && b.type === 'market' && b.built)) return 'Requires a Market';
        if (p.res[r] < amt) return `Not enough ${r}`;
        const got = Math.floor(amt * (1 - p.tributeFee));
        p.res[r] -= amt;
        q.res[r] += got;
        this.emit({ type: 'tribute', from, to, res: r, amt: got });
        return '';
    }

    // Own market (or dock) a trader cashes in at: the nearest one it can reach that is not the partner.
    private tradeHome(u: Unit, partner: Building) {
        let best: Building | null = null,
            bd = Infinity;
        for (const b of this.blds) {
            if (b.owner !== u.owner || b.type !== partner.type || !b.built || b === partner || !this.reaches(u, b))
                continue;
            const d = dist(b.x, b.y, u.x, u.y);
            if (d < bd) {
                bd = d;
                best = b;
            }
        }
        return best;
    }

    // Gold for one round trip: grows with the distance between the markets, a quarter more with an ally's.
    tradeValue(owner: number, home: Ent, partner: Ent) {
        return Math.round(
            (dist(home.x, home.y, partner.x, partner.y) / TILE) * 0.8 * (partner.owner !== owner ? 1.25 : 1),
        );
    }

    // Travel between the two markets: load goods at the partner, cash in gold at home.
    private tradeRun(u: Unit, dt: number) {
        const o = u.order,
            home = o.from as Building,
            partner = o.to as Building,
            dest = o.target as Building;
        for (const b of [home, partner])
            if (!this.live(b) || !b.built || this.hostile(u.owner, b.owner)) {
                u.carry = null;
                return this.done(u);
            }
        const a = this.approach(u, dest, u.naval ? MELEE_REACH + 12 : MELEE_REACH, dt);
        if (a === null) {
            u.path = [];
            u.repath = 0;
            return;
        } // jammed in traffic: keep trying, a trader does not give up its route
        if (!a) return;
        if (dest === home) {
            if (u.carry?.amt) {
                const p = this.players[u.owner],
                    amt = u.carry.amt;
                p.res.gold += amt;
                p.stats.gathered += amt;
                if (u.owner === 1)
                    this.parts.push({
                        x: u.x,
                        y: u.y - 14,
                        vx: 0,
                        vy: -16,
                        z: 0,
                        vz: 0,
                        life: 1.4,
                        max: 1.4,
                        color: RES_COLORS.gold,
                        size: 12,
                        kind: 'text',
                        text: `+${amt}`,
                    });
                u.carry = null;
            }
            o.target = partner;
        } else {
            u.carry = { res: 'gold', amt: this.tradeValue(u.owner, home, partner) };
            o.target = home;
        }
        u.path = [];
        u.repath = 0;
    }

    // Ruins: the first player to reach them finds a treasure.
    private search() {
        for (const r of this.res) {
            if (r.dead || r.type !== 'ruins') continue;
            let by = 0;
            this.near(r.x, r.y, 1.6 * TILE, (u) => {
                if (!by && u.owner !== WILD && u.def.tag !== 'animal' && !u.naval) by = u.owner;
            });
            if (!by) continue;
            const p = this.players[by];
            p.res.gold += 100;
            p.res.food += 100;
            p.stats.gathered += 200;
            r.dead = true;
            for (let i = 0; i < 8; i++) this.puff(r.x, r.y, '#ffd84a', 'spark');
            this.emit({ type: 'ruins', owner: by, x: r.x, y: r.y });
        }
    }

    // An AI side's view of a spot: 0 unexplored, 1 explored, 2 in sight now. Humans are not limited here:
    // they see their own fog.
    private sight(owner: number, x: number, y: number) {
        const s = this.seen[owner];
        if (!s) return 2;
        const m = Math.ceil(this.n / SEEN),
            i = Math.floor(x / TILE / SEEN),
            j = Math.floor(y / TILE / SEEN);
        return i >= 0 && j >= 0 && i < m && j < m ? s[j * m + i] : 0;
    }

    // Has this AI side explored the spot?
    known(owner: number, x: number, y: number) {
        return this.sight(owner, x, y) > 0;
    }

    // Does this AI side see the spot right now? Units are only known while in sight, as for a human.
    sees(owner: number, x: number, y: number) {
        return this.sight(owner, x, y) === 2;
    }

    // Mark what each AI side sees now, its own and its allies' sight; what it saw before stays explored.
    private explore() {
        const m = Math.ceil(this.n / SEEN),
            ais = this.active().filter((p) => !p.human);
        for (const p of ais) {
            const s = (this.seen[p.id] ??= new Uint8Array(m * m));
            for (let i = 0; i < s.length; i++) if (s[i] === 2) s[i] = 1;
        }
        const stamp = (s: Uint8Array, x: number, y: number, r: number) => {
            const cx = x / TILE / SEEN,
                cy = y / TILE / SEEN,
                rc = r / SEEN + 0.5;
            for (let j = Math.max(0, Math.floor(cy - rc)); j <= Math.min(m - 1, Math.floor(cy + rc)); j++)
                for (let i = Math.max(0, Math.floor(cx - rc)); i <= Math.min(m - 1, Math.floor(cx + rc)); i++)
                    if ((i + 0.5 - cx) ** 2 + (j + 0.5 - cy) ** 2 <= rc * rc) s[j * m + i] = 2;
        };
        for (const e of [...this.units, ...this.blds] as (Unit | Building)[]) {
            if (!e.owner || e.owner === WILD || (e instanceof Unit && e.garrisoned)) continue;
            const r = e instanceof Unit ? this.los(e) : this.buildingLos(e);
            for (const p of ais) if (this.ally(p.id, e.owner)) stamp(this.seen[p.id], e.x, e.y, r);
        }
    }

    kill(e: Ent) {
        this.damage(e, 1e6, null);
    }

    // ---------- simulation ----------
    // Runs on after the game is over too, for whoever looks on; the end is decided only once.
    update(dt: number) {
        this.time += dt;
        this.room.clear();
        this.rebuildHash();
        for (const u of this.units) {
            if (u.dead || u.garrisoned) continue;
            const ox = u.x,
                oy = u.y;
            this.updateUnit(u, dt);
            u.vx = dt ? (u.x - ox) / dt : 0;
            u.vy = dt ? (u.y - oy) / dt : 0;
        }
        this.separate();
        this.map.who = 0;
        for (const b of this.blds) if (!b.dead) this.updateBuilding(b, dt);
        for (const r of this.res) if (r.animal && !r.dead) this.updateAnimal(r, dt);
        if ((this.ruinT -= dt) <= 0) {
            this.ruinT = 0.5;
            this.search();
        }
        if ((this.seenT -= dt) <= 0) {
            this.seenT = 1;
            this.explore();
        }
        this.updateProjectiles(dt);
        this.updateParticles(dt);
        this.units = this.units.filter((u) => !u.dead);
        this.blds = this.blds.filter((b) => !b.dead);
        if (this.res.some((r) => r.dead)) {
            this.res = this.res.filter((r) => !r.dead);
            this.resGrid = null;
        }
        this.decals = this.decals.filter((d) => (d.t += dt) < decalLife(d));
        if ((this.fogT -= dt) <= 0) {
            this.fogT = 0.2;
            this.updateFog();
        }
        if ((this.defeatT -= dt) <= 0) {
            this.defeatT = 1;
            this.checkDefeat();
        }
        if (Math.floor(this.time / SAMPLE) !== Math.floor((this.time - dt) / SAMPLE)) this.sample();
    }

    private rebuildHash() {
        this.hash.clear();
        for (const u of this.units) {
            if (u.dead || u.garrisoned) continue;
            const k = Math.floor(u.x / CELL) + Math.floor(u.y / CELL) * 1024;
            let a = this.hash.get(k);
            if (!a) this.hash.set(k, (a = []));
            a.push(u);
        }
    }

    near(x: number, y: number, r: number, fn: (u: Unit) => void) {
        const x0 = Math.floor((x - r) / CELL),
            x1 = Math.floor((x + r) / CELL);
        const y0 = Math.floor((y - r) / CELL),
            y1 = Math.floor((y + r) / CELL);
        for (let cy = y0; cy <= y1; cy++)
            for (let cx = x0; cx <= x1; cx++) {
                const a = this.hash.get(cx + cy * 1024);
                if (a) for (const u of a) if (!u.dead && Math.abs(u.x - x) <= r && Math.abs(u.y - y) <= r) fn(u);
            }
    }

    // Distance from a point to the edge of an entity.
    edge(x: number, y: number, e: Ent) {
        if (e instanceof Building || (e instanceof Resource && !e.loose)) {
            const [w, h] = e instanceof Building ? [e.w, e.h] : [1, 1];
            const x0 = e.tx * TILE,
                y0 = e.ty * TILE,
                x1 = x0 + w * TILE,
                y1 = y0 + h * TILE;
            const dx = Math.max(x0 - x, 0, x - x1),
                dy = Math.max(y0 - y, 0, y - y1);
            return Math.hypot(dx, dy);
        }
        return Math.max(0, dist(x, y, e.x, e.y) - (e instanceof Unit ? e.radius : 8));
    }

    private pathTo(u: Unit, e: Ent | null, reach: number, px?: number, py?: number) {
        const m = this.map,
            nav = u.naval,
            sx = Math.floor(u.x / TILE),
            sy = Math.floor(u.y / TILE);
        let goal: (x: number, y: number) => boolean, hx: number, hy: number, box: [number, number, number, number];
        if (e) {
            hx = Math.floor(e.x / TILE);
            hy = Math.floor(e.y / TILE);
            goal = (x, y) => this.edge((x + 0.5) * TILE, (y + 0.5) * TILE, e) <= reach + 4;
            // Every tile in reach lies within this many pixels of its center.
            const ext = (e instanceof Building ? (Math.max(e.w, e.h) * TILE) / 2 : 16) + reach + 4 + TILE;
            box = [
                Math.floor((e.x - ext) / TILE),
                Math.floor((e.y - ext) / TILE),
                Math.floor((e.x + ext) / TILE),
                Math.floor((e.y + ext) / TILE),
            ];
        } else {
            let tx = Math.floor(px! / TILE),
                ty = Math.floor(py! / TILE);
            if (!m.free(tx, ty, nav)) {
                const f = m.nearestFree(tx, ty, 6, nav);
                if (f) [tx, ty] = f;
            }
            hx = tx;
            hy = ty;
            goal = (x, y) => x === tx && y === ty;
            box = [tx, ty, tx, ty];
        }
        const res = m.path(sx, sy, goal, hx, hy, nav, box);
        const pts = res.tiles;
        if (!e && res.ok && m.freeAt(px!, py!, nav)) pts.push({ x: px!, y: py! });
        // Greedy string pulling.
        const out: { x: number; y: number }[] = [];
        let cx = u.x,
            cy = u.y,
            i = 0;
        while (i < pts.length) {
            let j = pts.length - 1;
            while (j > i && !m.line(cx, cy, pts[j].x, pts[j].y, nav)) j--;
            out.push(pts[j]);
            cx = pts[j].x;
            cy = pts[j].y;
            i = j + 1;
        }
        u.path = out;
        return res.ok;
    }

    // No way through: an attacking unit turns on the enemy wall or gate in its way, then carries on to (gx, gy).
    private breach(u: Unit, gx: number, gy: number) {
        const o = u.order;
        if (!(o.type === 'attack' || o.amove) || o.hold || !u.def.atk || u.type === 'villager' || u.naval) return false;
        const m = this.map,
            end = u.path[u.path.length - 1] ?? u,
            ex = Math.floor(end.x / TILE),
            ey = Math.floor(end.y / TILE);
        const ids = new Set<number>();
        for (let y = ey - 3; y <= ey + 3; y++)
            for (let x = ex - 3; x <= ex + 3; x++)
                if (m.inside(x, y) && m.occ[y * m.n + x]) ids.add(m.occ[y * m.n + x]);
        // A wall where the way runs out; else, in a forest say, where it may end well short, the one on the way
        // to the goal that is the shortest detour.
        const toGoal = dist(u.x, u.y, gx, gy);
        let best: Building | null = null,
            bd = Infinity;
        for (const b of this.blds) {
            if (!b.def.wall || b.dead || !this.hostile(u.owner, b.owner) || !this.canHit(u, b)) continue;
            const near = ids.has(b.id);
            if (!near && dist(b.x, b.y, gx, gy) >= toGoal) continue;
            const d = near
                ? dist(b.x, b.y, end.x, end.y) + dist(b.x, b.y, gx, gy)
                : 1e6 + dist(b.x, b.y, u.x, u.y) + dist(b.x, b.y, gx, gy);
            if (d < bd) {
                bd = d;
                best = b;
            }
        }
        if (!best) return false;
        // What barely scratches it (arrows on stone) goes up to it to cover those breaking through.
        if (this.dmg(u, best) <= 1) {
            if (dist(u.x, u.y, best.x, best.y) < 4 * TILE) return false;
            this.order(u, { type: 'move', x: best.x, y: best.y, amove: true, back: o.back });
        } else this.order(u, { type: 'attack', target: best, amove: true, x: gx, y: gy, back: o.back });
        return true;
    }

    // Move along the current path. Returns true when the path is exhausted.
    private follow(u: Unit, dt: number) {
        const p = u.path[0];
        if (!p) {
            u.moving = false;
            return true;
        }
        this.step(u, p.x, p.y, dt);
        if (dist(u.x, u.y, p.x, p.y) < 4) u.path.shift();
        return !u.path.length;
    }

    // Walk the path to a spot: true once there, or once it can no longer get nearer (the last stretch blocked by
    // a new building or a corner it cannot squeeze into) - after a few tries at a fresh path.
    private travel(u: Unit, dt: number) {
        if (this.follow(u, dt)) return true;
        const end = u.path[u.path.length - 1],
            d = dist(u.x, u.y, end.x, end.y);
        if ((u.stuck += dt) > 1.5) {
            u.stuck = 0;
            if (d > u.sx - 6) {
                u.fails++;
                u.path = [];
                u.repath = 0;
            } else u.fails = 0;
            u.sx = d;
        }
        if (u.fails > 3) {
            u.fails = 0;
            u.path = [];
            return true;
        }
        return false;
    }

    private step(u: Unit, x: number, y: number, dt: number) {
        const d = dist(u.x, u.y, x, y);
        if (d < 0.5) return;
        if (u.deploy > 0) {
            u.deploy = Math.max(0, u.deploy - dt / 3);
            u.moving = false;
            return;
        } // pack up first
        const sp = this.stat(u).speed * dt,
            k = Math.min(1, sp / d);
        const nx = u.x + (x - u.x) * k,
            ny = u.y + (y - u.y) * k;
        const m = this.map,
            nav = u.naval,
            r = nav ? 6 : 4,
            blocked = !m.open(u.x, u.y, r, nav);
        if (blocked || m.open(nx, ny, r, nav)) {
            u.x = nx;
            u.y = ny;
        } else if (m.open(nx, u.y, r, nav)) u.x = nx;
        else if (m.open(u.x, ny, r, nav)) u.y = ny;
        u.facing = Math.atan2(y - u.y, x - u.x);
        u.moving = true;
        u.walk += dt * 10;
    }

    // Move toward an entity until within reach. Returns true once in reach.
    private approach(u: Unit, e: Ent, reach: number, dt: number) {
        const d = this.edge(u.x, u.y, e);
        if (d <= reach) {
            u.path = [];
            u.moving = false;
            u.stuck = 0;
            return true;
        }
        u.repath -= dt;
        const moving = e instanceof Unit || (e instanceof Resource && e.loose);
        if ((!u.path.length && u.repath <= 0) || (moving && u.repath <= 0)) {
            u.repath = 1.2 + this.rand();
            if (!this.pathTo(u, e, reach) && this.breach(u, e.x, e.y)) return false;
        }
        if (u.path.length) this.follow(u, dt);
        else {
            // Close the last gap directly.
            const tx = e instanceof Building ? Math.max(e.tx * TILE, Math.min(u.x, (e.tx + e.w) * TILE)) : e.x;
            const ty = e instanceof Building ? Math.max(e.ty * TILE, Math.min(u.y, (e.ty + e.h) * TILE)) : e.y;
            this.step(u, tx, ty, dt);
        }
        // Stuck detection: no progress toward the target for a while.
        u.stuck += dt;
        if (u.stuck > 1.5) {
            u.stuck = 0;
            if (d > u.sx - 6) {
                u.fails += 1;
                u.repath = 0;
                u.path = [];
            } else u.fails = 0;
            u.sx = d;
        }
        if (u.fails > 4) {
            u.fails = 0;
            return null;
        } // give up
        return false;
    }

    private updateUnit(u: Unit, dt: number) {
        this.map.who = u.owner;
        if (u.relic) {
            u.relic.x = u.x;
            u.relic.y = u.y;
        }
        for (const c of u.cargo) {
            c.x = u.x;
            c.y = u.y;
        }
        u.cd -= dt;
        u.anim -= dt;
        u.hitFlash -= dt;
        if (u.type === 'berserk' && u.hp < this.uMax(u)) u.hp = Math.min(this.uMax(u), u.hp + dt * 0.4);
        const o = u.order;
        switch (o.type) {
            case 'idle':
                return this.idle(u, dt);
            case 'move': {
                if (o.amove && (u.scan -= dt) <= 0) {
                    u.scan = 0.5;
                    const t = this.findEnemy(u, this.stat(u).range * TILE + this.los(u) * TILE * 0.8, true);
                    if (t) {
                        u.order = { ...o, type: 'attack', target: t };
                        u.path = [];
                        return;
                    }
                }
                if (!u.path.length && u.repath <= 0) {
                    const ok = this.pathTo(u, null, 0, o.x, o.y);
                    u.repath = 1;
                    if (!ok && this.breach(u, o.x!, o.y!)) return;
                    if (!u.path.length || (!ok && dist(u.x, u.y, o.x!, o.y!) < 40)) {
                        if (!u.path.length) o.back = undefined;
                        return this.done(u);
                    }
                }
                u.repath -= dt;
                if (this.travel(u, dt)) this.done(u);
                return;
            }
            case 'attack':
                return this.attack(u, dt);
            case 'gather':
                return this.gather(u, dt);
            case 'return':
                return this.returnRes(u, dt);
            case 'build':
                return this.build(u, dt);
            case 'pickup': {
                const r = o.target as Resource;
                if (!this.live(r) || r.held || u.relic) return this.done(u);
                const a = this.approach(u, r, 14, dt);
                if (a === null) return this.done(u);
                if (a) {
                    u.relic = r;
                    r.held = true;
                    const m = this.blds
                        .filter((b) => b.owner === u.owner && b.type === 'monastery' && b.built)
                        .sort((x, y) => dist(x.x, x.y, u.x, u.y) - dist(y.x, y.y, u.x, u.y))[0];
                    if (m) this.order(u, { type: 'garrison', target: m });
                    else this.done(u);
                }
                return;
            }
            case 'garrison': {
                const b = o.target as Building;
                if (this.live(b) && b.type === 'monastery') {
                    if (!u.relic || b.owner !== u.owner || !b.built) return this.done(u);
                    const a = this.approach(u, b, MELEE_REACH, dt);
                    if (a === null) return this.done(u);
                    if (a) {
                        b.relics++;
                        u.relic.dead = true;
                        u.relic = null;
                        this.done(u);
                    }
                    return;
                }
                if (!this.live(b) || b.owner !== u.owner || !b.built || b.garrison.length >= this.garrisonCap(b))
                    return this.done(u);
                const r = this.approach(u, b, MELEE_REACH, dt);
                if (r === null) return this.done(u);
                if (r) {
                    if (u.carry && b.def.drop?.includes(u.carry.res)) this.deposit(u);
                    u.garrisoned = b;
                    b.garrison.push(u);
                    u.path = [];
                    u.order = { type: 'idle' };
                }
                return;
            }
            case 'convert':
            case 'heal':
                return this.monk(u, dt);
            case 'trade':
                return this.tradeRun(u, dt);
            case 'board': {
                const ship = o.target as Unit;
                if (!this.live(ship) || ship.owner !== u.owner || ship.cargo.length >= this.capacity(ship.owner))
                    return this.done(u);
                const a = this.approach(u, ship, 30, dt);
                // A ship still on its way to the shore is no reason to give up: wait for it to land.
                if (a === null) return ship.order.type === 'idle' ? this.done(u) : undefined;
                if (a) {
                    u.garrisoned = ship;
                    ship.cargo.push(u);
                    u.path = [];
                    u.order = { type: 'idle' };
                }
                return;
            }
            case 'unload': {
                if (!u.cargo.length) return this.done(u);
                if (!u.path.length && u.repath <= 0) {
                    const p = this.landing(u, o.x!, o.y!);
                    if (!p) return this.done(u);
                    u.repath = 99;
                    if (dist(u.x, u.y, p.x, p.y) > 6) {
                        this.pathTo(u, null, 0, p.x, p.y);
                        if (u.path.length) return;
                    }
                    return this.drop(u, o.x!, o.y!, !!o.amove);
                }
                if (this.travel(u, dt)) this.drop(u, o.x!, o.y!, !!o.amove);
                return;
            }
        }
    }

    capacity(owner: number) {
        return (UNITS.transport_ship.cargo ?? 0) + this.players[owner].cargo;
    }

    // Put everyone ashore next to the ship and send them on to (x, y).
    drop(ship: Unit, x: number, y: number, amove = false) {
        const out = ship.cargo;
        ship.cargo = [];
        const tx = Math.floor(ship.x / TILE),
            ty = Math.floor(ship.y / TILE),
            want = this.map.compAt(x, y);
        for (const c of out) {
            c.garrisoned = null;
            let spot: [number, number] | null = null;
            for (let r = 1; r <= 3 && !spot; r++)
                for (let dy = -r; dy <= r && !spot; dy++)
                    for (let dx = -r; dx <= r; dx++)
                        if (
                            this.map.free(tx + dx, ty + dy) &&
                            (this.map.comp[(ty + dy) * this.n + tx + dx] === want || want <= 0)
                        ) {
                            spot = [tx + dx, ty + dy];
                            break;
                        }
            spot ??= this.map.nearestFree(tx, ty, 6);
            if (spot) {
                c.x = (spot[0] + 0.5) * TILE + (this.rand() - 0.5) * 10;
                c.y = (spot[1] + 0.5) * TILE + (this.rand() - 0.5) * 10;
            }
            this.order(c, { type: 'idle' });
        }
        if (out.length && want > 0) this.moveGroup(out, x, y, amove);
        this.order(ship, { type: 'idle' });
        this.emit({ type: 'unload', owner: ship.owner, x: ship.x, y: ship.y });
    }

    // The current order is finished: resume an attack-move or patrol, else start the next queued order.
    private done(u: Unit) {
        const o = u.order;
        u.path = [];
        u.moving = false;
        u.repath = 0;
        if (o.amove && o.type === 'attack' && o.x !== undefined) {
            u.order = { type: 'move', x: o.x, y: o.y, amove: true, back: o.back };
            return;
        }
        if (o.type === 'move' && o.back) {
            u.order = { type: 'move', x: o.back.x, y: o.back.y, amove: true, back: { x: o.x!, y: o.y! } };
            return;
        }
        const next = u.queue.shift();
        if (next) this.order(u, next);
        else u.order = { type: 'idle' };
    }

    // Attack order that respects the unit's stance.
    engage(u: Unit, t: Ent): Order {
        if (u.stance === 'stand') return { type: 'attack', target: t, hold: true };
        if (u.stance === 'defensive') return { type: 'attack', target: t, x: u.x, y: u.y, amove: true, leash: true };
        return { type: 'attack', target: t };
    }

    private idle(u: Unit, dt: number) {
        u.moving = false;
        if ((u.scan -= dt) > 0) return;
        u.scan = 0.6 + this.rand() * 0.3;
        if (u.type === 'wolf') {
            let prey: Unit | null = null,
                bd = u.def.los * TILE;
            this.near(u.x, u.y, bd, (v) => {
                if (v.owner !== WILD && v.def.tag !== 'animal') {
                    const d = dist(u.x, u.y, v.x, v.y);
                    if (d < bd) {
                        bd = d;
                        prey = v;
                    }
                }
            });
            if (prey) this.order(u, { type: 'attack', target: prey });
            else if (this.rand() < 0.08)
                this.order(u, { type: 'move', x: u.hx + (this.rand() - 0.5) * 90, y: u.hy + (this.rand() - 0.5) * 90 });
            return;
        }
        if (u.type === 'monk') {
            let best: Unit | null = null,
                bd = u.def.los * TILE;
            this.near(u.x, u.y, bd, (v) => {
                if (this.ally(u.owner, v.owner) && v !== u && v.hp < this.uMax(v) && v.def.tag !== 'siege') {
                    const d = dist(u.x, u.y, v.x, v.y);
                    if (d < bd) {
                        bd = d;
                        best = v;
                    }
                }
            });
            if (best) this.order(u, { type: 'heal', target: best });
            return;
        }
        if (u.type === 'villager' || u.def.atk === 0) return;
        if (u.type === 'fishing_ship') return;
        const range = this.stat(u).range * TILE;
        const t = this.findEnemy(
            u,
            u.stance === 'stand' ? (range || MELEE_REACH) + u.radius : this.los(u) * TILE + range * 0.5,
            false,
        );
        if (t) this.order(u, this.engage(u, t));
    }

    findEnemy(u: Unit, r: number, blds: boolean): Ent | null {
        let best: Ent | null = null,
            bd = Infinity;
        const ram = u.type === 'ram' || u.type === 'trebuchet'; // buildings only
        if (!ram)
            this.near(u.x, u.y, r, (v) => {
                if (!this.hostile(u.owner, v.owner) || !this.canHit(u, v)) return;
                // Prefer military over villagers a little.
                const d = dist(u.x, u.y, v.x, v.y) + (v.type === 'villager' ? 30 : 0);
                if (d < bd && d < r + 30) {
                    bd = d;
                    best = v;
                }
            });
        if (!best && (blds || ram))
            for (const b of this.blds) {
                if (!this.hostile(u.owner, b.owner)) continue;
                const d = this.edge(u.x, u.y, b);
                if (d < r && d < bd && !b.def.wall) {
                    bd = d;
                    best = b;
                }
            }
        return best;
    }

    private reachFor(u: Unit, t: Ent) {
        const range = this.stat(u).range;
        if (range) return range * TILE + (t instanceof Unit ? 0 : 4);
        return t instanceof Unit ? u.radius + 4 : MELEE_REACH;
    }

    private attack(u: Unit, dt: number) {
        const t = u.order.target!,
            game = t instanceof Resource; // hunting: a boar or deer
        if (
            game
                ? !t.alive || t.dead
                : !this.live(t) || !this.hostile(u.owner, t.owner) || (t instanceof Unit && t.garrisoned)
        )
            return this.done(u);
        if (u.def.tag === 'siege' && u.type !== 'mangonel' && !(t instanceof Building)) return this.done(u);
        if (u.type === 'wolf' && dist(u.x, u.y, u.hx, u.hy) > 9 * TILE)
            return this.order(u, { type: 'move', x: u.hx, y: u.hy });
        if (u.owner === 1 && t instanceof Unit && !this.visibleTo(t)) return this.done(u);
        if (t instanceof Building && u.type === 'wolf') return this.done(u);
        if (!this.canHit(u, t)) return this.done(u);
        const reach = this.reachFor(u, t);
        const d = this.edge(u.x, u.y, t);
        const minR = (u.def.minRange ?? 0) * TILE,
            o = u.order;
        if (o.leash && dist(u.x, u.y, o.x!, o.y!) > 6 * TILE) return this.done(u);
        // On attack-move a building is only what was nearest: an enemy unit coming into sight goes first (siege
        // other than the mangonel stays on buildings).
        if (o.amove && t instanceof Building && u.def.tag !== 'siege' && (u.scan -= dt) <= 0) {
            u.scan = 1;
            const v = this.findEnemy(u, this.los(u) * TILE, false);
            if (v) {
                u.order = { ...o, target: v };
                u.path = [];
                return;
            }
        }
        if (d <= reach && d >= minR) {
            u.path = [];
            u.moving = false;
            u.facing = Math.atan2(t.y - u.y, t.x - u.x);
            if (u.type === 'trebuchet' && u.deploy < 1) {
                u.deploy = Math.min(1, u.deploy + dt / 3);
                u.cd = Math.max(u.cd, 1);
                return;
            }
            if (u.cd <= 0) {
                u.cd = u.def.reload;
                u.anim = 0.4;
                if (u.def.projectile) this.fire(u, t);
                else if (game) {
                    this.wound(t, this.stat(u).atk, u);
                    this.emit({ type: 'hit', x: t.x, y: t.y, melee: true });
                } else {
                    this.damage(t, this.dmg(u, t), u);
                    this.emit({ type: 'hit', x: t.x, y: t.y, melee: true });
                    // Trample: the elephant hits everyone around its target for half damage.
                    if (u.def.splash)
                        this.near(t.x, t.y, u.def.splash, (v) => {
                            if (v !== t && !v.naval && !v.garrisoned && this.hostile(u.owner, v.owner))
                                this.damage(v, this.dmg(u, v) / 2, u);
                        });
                }
            }
            return;
        }
        if (d < minR || o.hold) return this.done(u);
        const r = this.approach(u, t, reach, dt);
        if (r === null) this.done(u);
    }

    dmg(u: Unit, t: Ent) {
        const s = this.stat(u);
        let armor = 0,
            tag: Tag | UnitKind = 'building';
        const pierce = !!u.def.projectile && !u.def.melee;
        if (t instanceof Unit) {
            const ts = this.stat(t);
            armor = pierce ? ts.pa : ts.ma;
            tag = t.def.tag;
        } else if (t instanceof Building) armor = pierce ? t.def.pa : t.def.ma;
        const b = u.def.bonus ?? {};
        let bonus = (b[tag] ?? 0) + (t instanceof Unit ? (b[t.type] ?? 0) : 0);
        if (bonus && u.def.bonus?.cavalry) bonus += s.bonus;
        if (t instanceof Building && !(u.def.tag === 'siege')) bonus = Math.min(bonus, 3);
        return (Math.max(1, s.atk - armor) + bonus) * this.hill(u, t);
    }

    // High ground: +25% damage striking downhill, -25% uphill (units only, as in the classic game).
    hill(u: Unit, t: Ent) {
        if (!(t instanceof Unit) || u.naval || t.naval) return 1;
        const d = this.map.heightAt(u.x, u.y) - this.map.heightAt(t.x, t.y);
        return d > HILL_STEP ? 1.25 : d < -HILL_STEP ? 0.75 : 1;
    }

    // Where to shoot at t: where it stands, or with Ballistics where it will be when the shot lands.
    private aim(sx: number, sy: number, t: Ent, speed: number, lead: boolean) {
        let tx = t.x,
            ty = t.y,
            dur = dist(sx, sy, tx, ty) / speed;
        if (lead && t instanceof Unit) {
            tx += t.vx * dur;
            ty += t.vy * dur;
            dur = dist(sx, sy, tx, ty) / speed;
        }
        return { tx, ty, dur: Math.max(0.25, dur) };
    }

    // Shots at units fly to a point and can miss a moving target; shots at buildings always land.
    private shoot(
        src: Unit | Building,
        sx: number,
        sy: number,
        t: Ent,
        delay: number,
        kind: Projectile['kind'],
        atk?: number,
    ) {
        const stone = kind === 'stone',
            a = this.aim(sx, sy, t, stone ? 260 : 420, !stone && this.players[src.owner].techs.has('ballistics'));
        const spread = delay ? (this.rand() - 0.5) * 14 : 0;
        this.proj.push({
            x: sx,
            y: sy,
            sx,
            sy,
            tx: a.tx + spread,
            ty: a.ty + spread,
            t: -delay,
            dur: a.dur,
            target: t instanceof Unit || stone ? null : t,
            owner: src.owner,
            src,
            kind,
            splash: src instanceof Unit ? (src.def.splash ?? 0) : 0,
            atk,
        });
    }

    private fire(u: Unit, t: Ent) {
        for (let i = 0; i < (u.def.shots ?? 1); i++) this.shoot(u, u.x, u.y - 6, t, i * 0.09, u.def.projectile!);
        this.emit({ type: 'shoot', x: u.x, y: u.y });
    }

    private projDmg(p: Projectile, e: Ent) {
        if (p.atk === undefined) return this.dmg(p.src as Unit, e);
        return e instanceof Unit ? Math.max(1, p.atk - this.stat(e).pa) : 1;
    }

    damage(e: Ent, amount: number, src: Unit | Building | null) {
        if (e.dead) return;
        e.hp -= amount;
        if (e instanceof Unit) e.hitFlash = 0.15;
        const owner = e.owner;
        if (src && owner && this.hostile(owner, src.owner)) {
            if (this.time - this.attackT[owner] > 12) {
                this.attackT[owner] = this.time;
                this.emit({ type: 'attacked', owner, x: e.x, y: e.y });
            }
            // Retaliate.
            if (
                e instanceof Unit &&
                src instanceof Unit &&
                e.def.atk > 0 &&
                e.type !== 'monk' &&
                e.order.type === 'idle' && // busy units (a villager running for cover too) keep to their orders
                !(e.type === 'ram')
            )
                this.order(e, this.engage(e, src));
        }
        if (e.hp <= 0) this.die(e, src);
    }

    private die(e: Ent, src: Unit | Building | null) {
        e.dead = true;
        this.emit({ type: 'death', e, x: e.x, y: e.y });
        if (src && e.owner) {
            this.players[src.owner].stats.killed += e instanceof Unit ? 1 : 0;
        }
        if (e instanceof Unit) {
            this.players[e.owner].stats.lost++;
            if (e.relic) {
                e.relic.held = false;
                e.relic.x = e.x;
                e.relic.y = e.y;
                e.relic = null;
            }
            for (const c of e.cargo) {
                c.garrisoned = null;
                c.x = e.x;
                c.y = e.y;
                this.die(c, src);
            }
            e.cargo = [];
            const horse = e.def.tag === 'cavalry';
            this.decals.push({
                x: e.x,
                y: e.y,
                t: 0,
                kind: e.type === 'wolf' ? 'wolf' : horse ? 'horse' : 'corpse',
                size: e.radius,
                color: this.players[e.owner].color,
                facing: e.facing,
            });
            for (let i = 0; i < 6; i++) this.puff(e.x, e.y, '#8a1c1c', 'dot');
        } else if (e instanceof Building) {
            if (src) this.players[src.owner].stats.razed++;
            const s = e.size;
            if (!e.def.walkable)
                for (let y = e.ty; y < e.ty + e.h; y++)
                    for (let x = e.tx; x < e.tx + e.w; x++)
                        if (this.map.occ[y * this.n + x] === e.id) this.map.block(y * this.n + x, 0, 0);
            this.decals.push({
                x: e.x,
                y: e.y,
                t: 0,
                kind: 'rubble',
                size: s,
                color: '',
                facing: 0,
                bld: e.def.wall ? undefined : e.type,
                owner: e.owner,
                age: this.players[e.owner].age,
            });
            for (let i = 0; i < 20 * s; i++)
                this.puff(
                    e.x + (this.rand() - 0.5) * s * TILE,
                    e.y + (this.rand() - 0.5) * s * TILE,
                    '#6b6259',
                    'smoke',
                );
            for (const u of e.garrison) {
                u.garrisoned = null;
                this.eject(u);
                u.x = e.x;
                u.y = e.y;
                this.eject(u);
            }
            e.garrison = [];
            for (let i = 0; i < e.relics; i++) {
                const t = this.map.nearestFree(e.tx + (i % s), e.ty + s) ?? [e.tx, e.ty];
                const r = new Resource('relic', t[0], t[1]);
                r.x += (i - e.relics / 2) * 10;
                this.addRes(r);
            }
            e.relics = 0;
        }
    }

    private gather(u: Unit, dt: number) {
        const p = this.players[u.owner];
        let r = u.order.target!;
        const cap = u.naval ? 15 : 10 + p.carry;
        const isFarm = r instanceof Building;
        if (isFarm) {
            const f = r as Building;
            if (!this.live(f) || f.owner !== u.owner) return this.done(u);
            if (!f.built) return this.order(u, { type: 'build', target: f });
            // A full farm sends the extra villager on to the nearest one with room.
            if (!this.farmRoom(f, u)) {
                const nf = this.farmFor(f, u);
                if (!nf) return this.done(u);
                u.order.target = u.lastRes = nf;
                return;
            }
            if (!f.farmers.includes(u)) f.farmers.push(u);
            if (f.food <= 0) {
                if (u.carry?.amt) {
                    u.lastRes = f;
                    return this.order(u, { type: 'return' });
                } // then back to reseed it
                return this.reseed(u, f);
            }
        } else if (!this.live(r) || (r as Resource).amount <= 0) {
            const nr = this.nearestRes(u, (r as Resource).res, r.x, r.y, 8 * TILE, r as Resource);
            if (nr) {
                u.order.target = nr;
                u.lastRes = nr;
                return;
            }
            if (u.carry?.amt) {
                u.lastRes = null;
                return this.order(u, { type: 'return' });
            }
            return this.done(u);
        }
        const res: Res = isFarm ? 'food' : (r as Resource).res;
        if (u.carry && u.carry.res !== res) u.carry = null;
        if (u.carry && u.carry.amt >= cap) {
            u.lastRes = r;
            return this.order(u, { type: 'return' });
        }
        const reach = isFarm ? 0 : MELEE_REACH;
        const a = this.approach(u, r, reach, dt);
        if (a === null) {
            // Unreachable: try a different one.
            const nr = isFarm ? null : this.nearestRes(u, res, u.x, u.y, 10 * TILE, r as Resource, r as Resource);
            if (nr) {
                u.order.target = nr;
                return;
            }
            return this.done(u);
        }
        if (!a) {
            u.task = res;
            return;
        }
        u.task = res;
        if (isFarm) {
            const f = r as Building;
            // Wander slowly across the field while farming.
            const fx = f.tx * TILE + TILE * (0.6 + 1.8 * (0.5 + 0.5 * Math.sin(this.time * 0.3 + u.id)));
            const fy = f.ty * TILE + TILE * (0.6 + 1.8 * (0.5 + 0.5 * Math.cos(this.time * 0.21 + u.id)));
            u.facing = Math.atan2(fy - u.y, fx - u.x);
            if (dist(u.x, u.y, fx, fy) > 2) {
                u.x += (fx - u.x) * dt * 0.4;
                u.y += (fy - u.y) * dt * 0.4;
            }
        } else u.facing = Math.atan2(r.y - u.y, r.x - u.x);
        const rr = r as Resource;
        if (!isFarm && rr.type === 'boar' && rr.alive) {
            // A boar has to be brought down first, and it fights back. A hunter alone and hurt
            // runs for the nearest Town Center, whose arrows finish the boar, then comes back for the meat.
            // The boar keeps to the first hunter that hurt it (wound): turning on every hunter in turn, it would
            // dart between them and none could land a blow.
            if (u.hp < this.uMax(u) * 0.7) {
                const tc = this.blds
                    .filter((b) => b.owner === u.owner && b.built && b.def.atk && b.type === 'town_center')
                    .sort((a, c) => dist(a.x, a.y, u.x, u.y) - dist(c.x, c.y, u.x, u.y))[0];
                if (tc && dist(tc.x, tc.y, u.x, u.y) < 14 * TILE && dist(tc.x, tc.y, u.x, u.y) > tc.size * TILE) {
                    this.order(u, { type: 'move', x: tc.x, y: tc.y + (tc.size * TILE) / 2 + 10 });
                    u.queue.unshift({ type: 'gather', target: rr });
                    return;
                }
            }
            if (u.cd <= 0) {
                u.cd = 1.5;
                u.anim = 0.4;
                this.wound(rr, this.stat(u).atk, u);
                this.emit({ type: 'hit', x: rr.x, y: rr.y, melee: true });
            }
            if (rr.alive) return;
        }
        if (!isFarm && rr.animal && rr.alive) this.fell(rr);
        const rate =
            (isFarm ? 0.4 : rr.info.rate * (p.gatherKind[rr.type] ?? 1)) *
            p.gather[res] *
            this.gatherBonus[u.owner] *
            dt;
        const amt = Math.min(rate, isFarm ? (r as Building).food : rr.amount, cap - (u.carry?.amt ?? 0));
        if (isFarm) (r as Building).food -= amt;
        else rr.amount -= amt;
        u.carry = { res, amt: (u.carry?.amt ?? 0) + amt };
        if (u.anim <= 0) {
            u.anim = 0.8;
            this.emit({ type: 'gather', u, res });
            if (res === 'wood') this.puff(rr.x, rr.y - 8, '#a07a4a', 'dot');
        }
        if (!isFarm && rr.amount <= 0.01) {
            rr.dead = true;
            if (!rr.animal) this.map.block(rr.ty * this.n + rr.tx, 0);
        }
    }

    private reseed(u: Unit, f: Building) {
        const p = this.players[u.owner];
        const { tx, ty, owner } = f;
        f.dead = true;
        if (this.afford(p, BLDS.farm.cost)) {
            this.pay(p, BLDS.farm.cost);
            const nf = this.addBuilding('farm', owner, tx, ty);
            // The whole crew goes on to the new farm; whoever is carrying food brings it back to it.
            for (const v of this.units)
                if (v.owner === owner && !v.dead && (v === u || v.order.target === f))
                    this.order(v, { type: 'build', target: nf });
                else if (v.owner === owner && v.lastRes === f) v.lastRes = nf;
        } else {
            this.emit({ type: 'farmOut', owner, x: f.x, y: f.y });
            this.done(u);
        }
    }

    nearestRes(
        u: Unit,
        res: Res,
        x: number,
        y: number,
        r: number,
        exclude?: Resource,
        avoid?: Resource,
    ): Resource | null {
        let best: Resource | null = null,
            bd = r;
        // On land, trees and mines are ranked by how far it is to walk to an open side, not by straight line:
        // the tree just behind the one cut down may be a long way round the forest. That is never shorter than
        // the straight line less a tile, so the nearest in a straight line are tried first, in rings of chunks
        // going out until none can be nearer, and the walk is only worked out as far as the best one so far.
        const walk = u.naval ? null : this.walkField(x, y, Math.ceil(r / TILE) + 1, u.owner);
        const g = this.resIndex(),
            k = RES_CHUNK * TILE,
            ox = Math.floor(x / k),
            oy = Math.floor(y / k);
        // Chunks q rings out are at least (q - 1) chunks away; what moves is looked at with the first ring.
        for (let q = 0; (q - 1) * k - TILE < bd; q++) {
            const near: [number, number][] = [];
            const add = (list?: number[]) => {
                if (list)
                    for (const i of list) {
                        const s = this.res[i];
                        if (s.dead || s === exclude || s === avoid || s.res !== res || s.amount <= 0) continue;
                        const sd = dist(x, y, s.x, s.y);
                        if (sd - TILE < bd) near.push([sd, i]);
                    }
            };
            const chunk = (cx: number, cy: number) => add(g.chunks.get(cx + cy * 1024));
            if (!q) add(g.loose);
            for (let j = -q; j <= q; j++) {
                chunk(ox + j, oy - q);
                if (q) chunk(ox + j, oy + q);
                if (Math.abs(j) < q) {
                    chunk(ox - q, oy + j);
                    chunk(ox + q, oy + j);
                }
            }
            near.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
            for (const [sd, i] of near) {
                const s = this.res[i];
                if (sd - TILE >= bd) break;
                if (u.owner === 1 && !this.vis[s.ty * this.n + s.tx] && !s.animal) continue;
                if (!s.info.rate || (s.type === 'boar' && s.alive) || !this.known(u.owner, s.x, s.y)) continue; // no relics or ruins; boar only when told
                const wet = s.type === 'fish' || s.type === 'deep_fish';
                if (
                    u.naval
                        ? !wet || !this.reaches(u, s)
                        : s.type === 'deep_fish' || !this.reaches(u, s) || (!s.animal && !this.reachable(s))
                )
                    continue;
                const d = walk && !s.loose ? walk(s.tx, s.ty, bd) : sd;
                if (d < bd) {
                    bd = d;
                    best = s;
                }
            }
        }
        return best;
    }

    private resIndex() {
        if (!this.resGrid) {
            this.resGrid = { chunks: new Map(), loose: [] };
            for (let i = 0; i < this.res.length; i++) this.indexRes(i);
        }
        return this.resGrid;
    }
    private indexRes(i: number) {
        const s = this.res[i],
            g = this.resGrid!;
        if (s.loose) return g.loose.push(i);
        const c = Math.floor(s.tx / RES_CHUNK) + Math.floor(s.ty / RES_CHUNK) * 1024,
            a = g.chunks.get(c);
        if (a) a.push(i);
        else g.chunks.set(c, [i]);
    }

    // Walking distances over open ground from (x, y), up to r tiles around it. Returns, for a blocked tile
    // (a tree, a mine), the distance to the nearest open tile beside it, or Infinity when none is reached below
    // limit. The field spreads only as far as each question needs: tiles are settled nearest first, so the
    // first open side settled is the nearest.
    private walkField(x: number, y: number, r: number, owner: number) {
        const m = this.map,
            cx = Math.floor(x / TILE),
            cy = Math.floor(y / TILE),
            size = r * 2 + 1,
            x0 = cx - r,
            y0 = cy - r;
        const d = new Float32Array(size * size).fill(Infinity),
            heap = new Heap(d);
        const inField = (tx: number, ty: number) => tx >= x0 && ty >= y0 && tx < x0 + size && ty < y0 + size;
        const open = (tx: number, ty: number) => inField(tx, ty) && m.inside(tx, ty) && m.free(tx, ty);
        m.who = owner;
        // Start from the open ground right around the point: it may be inside a building or a tree.
        for (let ty = cy - 3; ty <= cy + 3; ty++)
            for (let tx = cx - 3; tx <= cx + 3; tx++) {
                if (!open(tx, ty)) continue;
                const i = (ty - y0) * size + tx - x0;
                d[i] = dist(x, y, (tx + 0.5) * TILE, (ty + 0.5) * TILE);
                heap.push(i);
            }
        const done = new Uint8Array(size * size);
        const settle = () => {
            const i = heap.pop();
            if (done[i]) return;
            done[i] = 1;
            const tx = x0 + (i % size),
                ty = y0 + Math.floor(i / size);
            for (let dy = -1; dy <= 1; dy++)
                for (let dx = -1; dx <= 1; dx++) {
                    if ((!dx && !dy) || !open(tx + dx, ty + dy)) continue;
                    if (dx && dy && (!open(tx + dx, ty) || !open(tx, ty + dy))) continue; // no cutting corners
                    const j = i + dy * size + dx,
                        nd = d[i] + (dx && dy ? 1.414 : 1) * TILE;
                    if (nd < d[j]) {
                        d[j] = nd;
                        heap.push(j);
                    }
                }
        };
        const side = (tx: number, ty: number) =>
            inField(tx, ty) && done[(ty - y0) * size + tx - x0] ? d[(ty - y0) * size + tx - x0] : Infinity;
        return (tx: number, ty: number, limit: number) => {
            m.who = owner;
            for (;;) {
                const best = Math.min(side(tx + 1, ty), side(tx - 1, ty), side(tx, ty + 1), side(tx, ty - 1));
                if (best < Infinity) return best + TILE / 2;
                if (!heap.size || d[heap.top] + TILE / 2 >= limit) return Infinity;
                settle();
            }
        };
    }

    reachable(s: Resource) {
        const m = this.map;
        return m.free(s.tx + 1, s.ty) || m.free(s.tx - 1, s.ty) || m.free(s.tx, s.ty + 1) || m.free(s.tx, s.ty - 1);
    }

    dropFor(owner: number, res: Res, x: number, y: number, u?: Unit) {
        let best: Building | null = null,
            bd = Infinity;
        const nav = !!u?.naval;
        for (const b of this.blds) {
            if (b.owner !== owner || !b.built || !b.def.drop?.includes(res) || !!b.def.water !== nav) continue;
            if (u && !this.reaches(u, b)) continue;
            const d = dist(x, y, b.x, b.y);
            if (d < bd) {
                bd = d;
                best = b;
            }
        }
        return best;
    }

    private deposit(u: Unit) {
        if (!u.carry) return;
        const p = this.players[u.owner],
            a = Math.floor(u.carry.amt * 10) / 10;
        p.res[u.carry.res] += a;
        p.stats.gathered += a;
        if (u.owner === 1 && a >= 1)
            this.parts.push({
                x: u.x,
                y: u.y - 14,
                vx: 0,
                vy: -16,
                z: 0,
                vz: 0,
                life: 1.2,
                max: 1.2,
                color: RES_COLORS[u.carry.res],
                size: 11,
                kind: 'text',
                text: `+${Math.round(a)}`,
            });
        u.carry = null;
    }

    private returnRes(u: Unit, dt: number) {
        if (!u.carry) return this.resume(u);
        let b = u.order.target as Building | undefined;
        if (!this.live(b) || !b.built || !b.def.drop?.includes(u.carry.res) || !!b.def.water !== u.naval) {
            b = this.dropFor(u.owner, u.carry.res, u.x, u.y, u) ?? undefined;
            if (!b) return this.done(u);
            u.order.target = b;
        }
        const a = this.approach(u, b, MELEE_REACH, dt);
        if (a === null) return this.done(u);
        if (!a) return;
        this.deposit(u);
        this.resume(u);
    }

    private resume(u: Unit) {
        const r = u.lastRes;
        if (r && this.live(r) && (r instanceof Building ? r.food > 0 || !r.built : (r as Resource).amount > 0))
            this.order(u, { type: 'gather', target: r });
        else if (r && r instanceof Building && !r.dead) this.order(u, { type: 'gather', target: r });
        else if (r && r instanceof Resource) {
            const nr = this.nearestRes(u, r.res, r.x, r.y, 10 * TILE, r);
            if (nr) this.order(u, { type: 'gather', target: nr });
            else this.done(u);
        } else this.done(u);
    }

    private build(u: Unit, dt: number) {
        const b = u.order.target as Building;
        if (!this.live(b) || b.owner !== u.owner) return this.done(u);
        const max = this.bMax(b);
        if (b.built && b.hp >= max) return this.afterBuild(u, b);
        const a = this.approach(u, b, MELEE_REACH, dt);
        if (a === null) return this.done(u);
        if (!a) return;
        u.task = 'build';
        u.facing = Math.atan2(b.y - u.y, b.x - u.x);
        if (u.anim <= 0) {
            u.anim = 0.5;
            this.emit({ type: 'gather', u, res: 'stone' });
        }
        if (!b.built) {
            if (!b.solid) this.claim(b);
            const k = (dt / b.def.time) * this.gatherBonus[u.owner] * (1 + this.players[u.owner].buildSpeed);
            b.progress = Math.min(1, b.progress + k);
            b.hp = Math.min(max, b.hp + max * k);
            if (b.progress >= 1) this.complete(b);
        } else b.hp = Math.min(max, b.hp + dt * 25);
    }

    private complete(b: Building) {
        b.built = true;
        b.hp = this.bMax(b);
        this.onComplete(b, true);
    }

    private onComplete(b: Building, notify: boolean) {
        if (b.type === 'farm') b.food = 250 + this.players[b.owner].farmFood;
        if (notify) this.emit({ type: 'built', owner: b.owner, b });
    }

    // Who is still on a farm: farming it, or carrying its food to a drop site.
    farmCrew(f: Building) {
        return (f.farmers = f.farmers.filter(
            (w) =>
                !w.dead &&
                w.owner === f.owner &&
                (w.order.target === f || (w.order.type === 'return' && w.lastRes === f)),
        ));
    }

    farmRoom(f: Building, u: Unit) {
        const crew = this.farmCrew(f);
        return crew.includes(u) || crew.length < FARM_CREW;
    }

    // The farm itself when it has room, else the nearest farm close by that has.
    farmFor(f: Building, u: Unit): Building | null {
        if (this.farmRoom(f, u)) return f;
        let best: Building | null = null,
            bd = 8 * TILE;
        for (const b of this.blds) {
            if (b.type !== 'farm' || b.owner !== u.owner || !b.built || b.dead || !this.farmRoom(b, u)) continue;
            const d = dist(b.x, b.y, f.x, f.y);
            if (d < bd) {
                bd = d;
                best = b;
            }
        }
        return best;
    }

    private afterBuild(u: Unit, b: Building) {
        u.task = null;
        if (b.type === 'farm' && this.farmRoom(b, u)) {
            b.farmers.push(u);
            return this.order(u, { type: 'gather', target: b });
        }
        if (u.queue.length) return this.done(u); // shift-queued work comes first
        // Continue with nearby foundations.
        let next: Building | null = null,
            bd = 10 * TILE;
        for (const o of this.blds) {
            if (o.owner !== u.owner || o.built || o.dead) continue;
            const d = dist(u.x, u.y, o.x, o.y);
            if (d < bd) {
                bd = d;
                next = o;
            }
        }
        if (next) return this.order(u, { type: 'build', target: next });
        for (const r of b.def.drop ?? []) {
            if (b.type === 'town_center') break;
            const nr = this.nearestRes(u, r, b.x, b.y, 8 * TILE);
            if (nr) return this.order(u, { type: 'gather', target: nr });
        }
        if (u.carry) return this.order(u, { type: 'return' });
        this.done(u);
    }

    private monk(u: Unit, dt: number) {
        const t = u.order.target as Unit;
        const heal = u.order.type === 'heal';
        if (
            !this.live(t) ||
            t.garrisoned ||
            (heal ? !this.ally(u.owner, t.owner) || t.hp >= this.uMax(t) : !this.hostile(u.owner, t.owner))
        )
            return this.done(u);
        const a = this.approach(u, t, this.stat(u).range * TILE, dt);
        if (a === null) return this.done(u);
        if (!a) return;
        u.facing = Math.atan2(t.y - u.y, t.x - u.x);
        u.anim = 0.2;
        if (heal) {
            t.hp = Math.min(this.uMax(t), t.hp + dt * 4 * this.players[u.owner].heal);
            return;
        }
        u.channel += dt;
        if (u.channel > (4 + ((u.id * 7) % 4)) * this.players[t.owner].faith) {
            u.channel = 0;
            const from = t.owner;
            t.owner = u.owner;
            t.hp = Math.min(t.hp, this.uMax(t));
            this.give(t, { type: 'idle' });
            this.emit({ type: 'convert', owner: from, x: t.x, y: t.y });
            for (let i = 0; i < 12; i++) this.puff(t.x, t.y, '#fff6a8', 'spark');
            this.done(u);
        }
    }

    private separate() {
        // Units standing at work (gathering, building, fighting) do not push each other: pushed out of reach
        // they would step back in, and a crowd round one sheep or bush would jostle without end.
        const working = (u: Unit) => !u.moving && u.order.type !== 'idle' && u.order.type !== 'move';
        for (const u of this.units) {
            if (u.dead || u.garrisoned) continue;
            if (u.order.type === 'gather' && u.order.target instanceof Building) continue;
            const busy = working(u);
            this.near(u.x, u.y, 24, (v) => {
                if (v.id <= u.id || v.garrisoned || v.naval !== u.naval || (busy && working(v))) return;
                const dx = v.x - u.x,
                    dy = v.y - u.y,
                    d = Math.hypot(dx, dy) || 0.01;
                const min = (u.radius + v.radius) * 0.85;
                if (d >= min) return;
                const push = (min - d) * 0.25;
                const nx = dx / d,
                    ny = dy / d;
                const wu = u.moving && !v.moving ? 0.2 : !u.moving && v.moving ? 0.8 : 0.5;
                const ux = u.x - nx * push * 2 * wu,
                    uy = u.y - ny * push * 2 * wu;
                const vx = v.x + nx * push * 2 * (1 - wu),
                    vy = v.y + ny * push * 2 * (1 - wu);
                const nav = u.naval,
                    r = nav ? 6 : 4;
                this.map.who = u.owner;
                if (this.map.open(ux, uy, r, nav)) {
                    u.x = ux;
                    u.y = uy;
                }
                this.map.who = v.owner;
                if (this.map.open(vx, vy, r, nav)) {
                    v.x = vx;
                    v.y = vy;
                }
            });
        }
    }

    private updateBuilding(b: Building, dt: number) {
        if (!b.built) return;
        const p = this.players[b.owner];
        const max = this.bMax(b);
        if (b.hp < max * 0.5 && this.rand() < dt * (b.hp < max * 0.25 ? 8 : 3)) {
            const s = b.size * TILE;
            this.puff(
                b.x + (this.rand() - 0.5) * s * 0.6,
                b.y + (this.rand() - 0.5) * s * 0.6 - 10,
                this.rand() < 0.4 ? '#ff8a2a' : '#3a3633',
                'smoke',
            );
        }
        if (b.type === 'blacksmith' && this.rand() < dt * 2) this.puff(b.x + 22, b.y - 40, '#8f8a86', 'smoke');
        for (const u of b.garrison) u.hp = Math.min(this.uMax(u), u.hp + dt);
        if (b.relics) {
            p.res.gold += b.relics * 0.5 * dt;
            p.stats.gathered += b.relics * 0.5 * dt;
        }
        // Production.
        const q = b.queue[0];
        if (q) {
            if (q.unit) {
                const def = UNITS[q.unit];
                const mult = (def.tag === 'villager' ? 1 : 1 + p.trainSpeed) + (p.trainAt[b.type] ?? 0);
                if (q.t < def.time) q.t += dt * mult * this.gatherBonus[b.owner];
                if (q.t >= def.time && this.roomFor(b.owner) > 0) {
                    this.room.set(b.owner, this.roomFor(b.owner) - 1);
                    b.queue.shift();
                    const u = this.spawnNear(b, q.unit);
                    p.stats.trained++;
                    this.emit({ type: 'trained', owner: b.owner, unit: u });
                    this.rallyUnit(u, b);
                }
            } else {
                const t = TECHS[q.tech!];
                q.t += dt * this.gatherBonus[b.owner];
                if (q.t >= t.time) {
                    b.queue.shift();
                    this.finishTech(b.owner, q.tech!);
                }
            }
        }
        // Defensive arrows.
        if (b.def.atk) {
            b.cd -= dt;
            if (b.cd <= 0) {
                const range = (b.def.range! + p.bldRange) * TILE + (b.size * TILE) / 2;
                const targets: Unit[] = [];
                const holes = p.techs.has('murder_holes'); // otherwise enemies hugging the walls are safe
                this.near(b.x, b.y, range, (u) => {
                    if (
                        this.hostile(b.owner, u.owner) &&
                        !u.garrisoned &&
                        dist(u.x, u.y, b.x, b.y) < range &&
                        (holes || this.edge(u.x, u.y, b) > TILE)
                    )
                        targets.push(u);
                });
                if (targets.length) {
                    targets.sort((a, c) => dist(a.x, a.y, b.x, b.y) - dist(c.x, c.y, b.x, b.y));
                    for (let i = 0, n = this.arrows(b); i < n; i++)
                        this.shoot(
                            b,
                            b.x + (this.rand() - 0.5) * 20,
                            b.y - b.size * 12,
                            targets[i % Math.min(targets.length, 3)],
                            i * 0.06,
                            'arrow',
                            this.arrowAttack(b),
                        );
                    this.emit({ type: 'shoot', x: b.x, y: b.y });
                    b.cd = 2;
                } else {
                    // A boar chasing one of ours gets shot too: villagers lure boar to the Town Center.
                    const boar = this.res.find(
                        (r) =>
                            r.type === 'boar' &&
                            r.alive &&
                            r.foe?.owner === b.owner &&
                            dist(r.x, r.y, b.x, b.y) < range,
                    );
                    if (boar) {
                        for (let i = 0, n = this.arrows(b); i < n; i++)
                            this.shoot(
                                b,
                                b.x + (this.rand() - 0.5) * 20,
                                b.y - b.size * 12,
                                boar,
                                i * 0.06,
                                'arrow',
                                this.arrowAttack(b),
                            );
                        b.cd = 2;
                    } else b.cd = 0.4;
                }
            }
        }
        if (b.type === 'wonder' && this.cfg.victory === 'standard') {
            b.wonderTime += dt;
            if (b.wonderTime >= 180) this.finish(this.side(b.owner) === this.side(1), 'wonder');
        }
    }

    // Arrows per volley: the building's own, Town Patrol on Town Centers, and the garrison.
    arrows(b: Building) {
        return (
            (b.def.arrows ?? 0) +
            (b.type === 'town_center' ? this.players[b.owner].bldArrows : 0) +
            Math.floor(b.garrison.length * (b.type === 'castle' ? 1 : 0.7))
        );
    }

    private rallyUnit(u: Unit, b: Building) {
        const r = b.rally;
        if (!r) return;
        if (r.ent && this.live(r.ent)) {
            if (
                u.type === 'villager' &&
                (r.ent instanceof Resource || (r.ent instanceof Building && r.ent.type === 'farm'))
            )
                return this.order(u, { type: 'gather', target: r.ent });
            if (u.type === 'villager' && r.ent instanceof Building && !r.ent.built)
                return this.order(u, { type: 'build', target: r.ent });
            if (
                u.type === 'fishing_ship' &&
                r.ent instanceof Resource &&
                (r.ent.type === 'fish' || r.ent.type === 'deep_fish')
            )
                return this.order(u, { type: 'gather', target: r.ent });
            if (!u.naval && r.ent instanceof Unit && r.ent.owner === u.owner && r.ent.def.cargo)
                return this.order(u, { type: 'board', target: r.ent });
        }
        this.order(u, { type: 'move', x: r.x, y: r.y });
    }

    private updateAnimal(r: Resource, dt: number) {
        if (!r.alive) return;
        // An angry boar charges its hunter and gores it.
        if (r.type === 'boar' && r.foe) {
            const f = r.foe;
            if (
                !this.live(f) ||
                f.garrisoned ||
                dist(f.x, f.y, r.x, r.y) > 7 * TILE ||
                dist(r.x, r.y, (r.tx + 0.5) * TILE, (r.ty + 0.5) * TILE) > 16 * TILE
            )
                r.foe = null;
            else {
                r.bite -= dt;
                const d = dist(r.x, r.y, f.x, f.y);
                r.facing = Math.atan2(f.y - r.y, f.x - r.x);
                // Charges faster than a villager runs.
                if (d > 18) {
                    const nx = r.x + Math.cos(r.facing) * 70 * dt,
                        ny = r.y + Math.sin(r.facing) * 70 * dt; // slides along whatever is in the way
                    if (this.map.open(nx, ny, 6)) {
                        r.x = nx;
                        r.y = ny;
                    } else if (this.map.open(nx, r.y, 6)) r.x = nx;
                    else if (this.map.open(r.x, ny, 6)) r.y = ny;
                } else if (r.bite <= 0) {
                    r.bite = 2;
                    this.damage(f, 3, null);
                    this.emit({ type: 'hit', x: f.x, y: f.y, melee: true });
                }
                return;
            }
        }
        // Deer run from riders: scouts can push them home.
        if (r.type === 'deer' && (r.flee -= dt) <= 0) {
            let rider: Unit | null = null;
            this.near(r.x, r.y, 2.5 * TILE, (v) => {
                if (v.def.tag === 'cavalry' && v.owner !== WILD) rider = v;
            });
            if (rider) {
                const v: Unit = rider,
                    a = Math.atan2(r.y - v.y, r.x - v.x);
                r.flee = 0.6;
                r.wander = 1.5;
                r.wx = r.x + Math.cos(a) * 2.5 * TILE;
                r.wy = r.y + Math.sin(a) * 2.5 * TILE;
                if (!this.map.open(r.wx, r.wy, 6)) {
                    r.wx = r.x;
                    r.wy = r.y;
                }
                r.tx = Math.floor(r.wx / TILE);
                r.ty = Math.floor(r.wy / TILE); // and graze there from now on
            }
        }
        r.wander -= dt;
        if (r.wander <= 0) {
            r.wander = 3 + this.rand() * 6;
            const hx = (r.tx + 0.5) * TILE,
                hy = (r.ty + 0.5) * TILE;
            r.wx = hx + (this.rand() - 0.5) * TILE * 3;
            r.wy = hy + (this.rand() - 0.5) * TILE * 3;
            if (!this.map.open(r.wx, r.wy, 6)) {
                r.wx = r.x;
                r.wy = r.y;
            }
        }
        const d = dist(r.x, r.y, r.wx, r.wy);
        if (d > 1) {
            const sp = (r.type === 'deer' ? (r.flee > 0 ? 70 : 30) : r.type === 'boar' ? 18 : 14) * dt;
            const nx = r.x + ((r.wx - r.x) / d) * Math.min(sp, d),
                ny = r.y + ((r.wy - r.y) / d) * Math.min(sp, d);
            if (this.map.open(nx, ny, 6)) {
                r.x = nx;
                r.y = ny;
            }
            r.facing = Math.atan2(r.wy - r.y, r.wx - r.x);
        }
    }

    // A hit on game: a boar takes damage and turns on a unit that hurts it, a deer falls at once.
    private wound(r: Resource, amt: number, by: Unit | null) {
        if (!r.alive) return;
        if (r.type !== 'boar') return this.fell(r);
        r.hp -= amt;
        if (by && !this.live(r.foe)) r.foe = by;
        if (r.hp <= 0) this.fell(r);
    }

    // The animal is down: what is left is meat for villagers to gather.
    private fell(r: Resource) {
        r.alive = false;
        r.foe = null;
        this.puff(r.x, r.y, '#8a1c1c', 'dot');
    }

    private updateProjectiles(dt: number) {
        for (const p of this.proj) {
            p.t += dt;
            if (p.t < 0) continue;
            const k = Math.min(1, p.t / p.dur);
            p.x = p.sx + (p.tx - p.sx) * k;
            p.y = p.sy + (p.ty - p.sy) * k;
            if (k >= 1) {
                p.t = 1e9;
                if (p.kind === 'stone') {
                    for (let i = 0; i < 10; i++) this.puff(p.tx, p.ty, '#9a8a70', 'smoke');
                    this.emit({ type: 'hit', x: p.tx, y: p.ty, melee: false });
                    this.near(p.tx, p.ty, p.splash, (u) => {
                        if (this.hostile(p.owner, u.owner) && dist(u.x, u.y, p.tx, p.ty) < p.splash + u.radius)
                            this.damage(u, this.projDmg(p, u), p.src);
                    });
                    for (const b of this.blds)
                        if (this.hostile(p.owner, b.owner) && this.edge(p.tx, p.ty, b) < p.splash)
                            this.damage(b, this.projDmg(p, b), p.src);
                } else if (p.target instanceof Resource)
                    this.wound(p.target, p.atk ?? this.stat(p.src as Unit).atk, p.src instanceof Unit ? p.src : null);
                else if (p.target) {
                    if (!p.target.dead) this.damage(p.target, this.projDmg(p, p.target), p.src);
                } else {
                    // The shot hits whoever is on the last stretch of its flight: units running straight at or away
                    // from the shooter are still hit, units crossing sideways dodge (until Ballistics leads them).
                    const len = dist(p.sx, p.sy, p.tx, p.ty) || 1,
                        ux = (p.tx - p.sx) / len,
                        uy = (p.ty - p.sy) / len;
                    const ax = p.sx + (p.tx - p.sx) * 0.5,
                        ay = p.sy + (p.ty - p.sy) * 0.5,
                        bx = p.tx + ux * 20,
                        by = p.ty + uy * 20;
                    let hit: Unit | null = null,
                        bd = Infinity;
                    this.near((ax + bx) / 2, (ay + by) / 2, len / 4 + 40, (v) => {
                        if (v.garrisoned || !this.hostile(p.owner, v.owner)) return;
                        const d = segDist(v.x, v.y, ax, ay, bx, by);
                        if (d < v.radius + 6 && d < bd) {
                            bd = d;
                            hit = v;
                        }
                    });
                    if (hit) this.damage(hit, this.projDmg(p, hit), p.src);
                }
            }
        }
        this.proj = this.proj.filter((p) => p.t < 1e8);
    }

    // r: the renderer's own puffs pass Math.random, so what is on screen never changes the game's dice.
    puff(x: number, y: number, color: string, kind: Particle['kind'], r: () => number = this.rand) {
        if (this.parts.length > 900) return;
        const smoke = kind === 'smoke';
        this.parts.push({
            x,
            y,
            vx: (r() - 0.5) * (smoke ? 14 : 60),
            vy: (r() - 0.5) * (smoke ? 14 : 60) - (smoke ? 10 : 0),
            z: 0,
            vz: smoke ? 0 : 40 + r() * 40,
            life: smoke ? 1.6 + r() : 0.5 + r() * 0.4,
            max: smoke ? 2.4 : 0.9,
            color,
            size: smoke ? 4 + r() * 5 : 1.5 + r() * 1.5,
            kind,
        });
    }

    private updateParticles(dt: number) {
        for (const p of this.parts) {
            p.life -= dt;
            p.x += p.vx * dt;
            p.y += p.vy * dt;
            if (p.kind === 'dot' || p.kind === 'spark') {
                p.z += p.vz * dt;
                p.vz -= 220 * dt;
                if (p.z < 0) {
                    p.z = 0;
                    p.vx *= 0.5;
                    p.vy *= 0.5;
                }
            }
            if (p.kind === 'smoke') p.size += dt * 6;
        }
        this.parts = this.parts.filter((p) => p.life > 0);
    }

    visibleTo(e: Ent) {
        if (this.revealAll) return true;
        const tx = Math.floor(e.x / TILE),
            ty = Math.floor(e.y / TILE);
        return this.vis[ty * this.n + tx] === 2;
    }

    updateFog() {
        const n = this.n,
            v = this.vis;
        for (let i = 0; i < v.length; i++) if (v[i] === 2) v[i] = 1;
        const stamp = (x: number, y: number, r: number) => {
            const cx = x / TILE,
                cy = y / TILE,
                r2 = r * r;
            for (let ty = Math.max(0, Math.floor(cy - r)); ty <= Math.min(n - 1, Math.ceil(cy + r)); ty++)
                for (let tx = Math.max(0, Math.floor(cx - r)); tx <= Math.min(n - 1, Math.ceil(cx + r)); tx++) {
                    const dx = tx + 0.5 - cx,
                        dy = ty + 0.5 - cy;
                    if (dx * dx + dy * dy <= r2) v[ty * n + tx] = 2;
                }
        };
        for (const u of this.units)
            if (u.owner && this.ally(1, u.owner) && !u.garrisoned) stamp(u.x, u.y, this.los(u) + 0.5);
        for (const b of this.blds) if (b.owner && this.ally(1, b.owner)) stamp(b.x, b.y, this.buildingLos(b));
        if (this.revealAll) v.fill(2);
    }

    private checkDefeat() {
        for (const p of this.active()) {
            if (p.defeated) continue;
            // As in AoE2: walls, farms and foundations not yet started do not keep a player in the game.
            const alive =
                this.units.some((u) => u.owner === p.id) ||
                this.blds.some((b) => b.owner === p.id && b.solid && !b.def.wall && b.type !== 'farm');
            if (alive) continue;
            p.defeated = true;
            for (const b of this.blds) if (b.owner === p.id) this.kill(b);
            this.emit({ type: 'defeated', owner: p.id });
            if (p.id === 1) return this.finish(false, 'conquest');
        }
        const sides = new Set(
            this.active()
                .filter((p) => !p.defeated)
                .map((p) => this.side(p.id)),
        );
        if (sides.size === 1 && sides.has(this.side(1))) this.finish(true, 'conquest');
        // Relic victory: one side keeps every relic in its monasteries.
        if (this.cfg.victory === 'standard' && this.relicTotal) {
            const held = new Map<string, number>();
            for (const b of this.blds)
                if (b.relics) held.set(this.side(b.owner), (held.get(this.side(b.owner)) ?? 0) + b.relics);
            const top = [...held].find(([, v]) => v >= this.relicTotal);
            if (top) {
                const owner = this.active().find((p) => this.side(p.id) === top[0])!.id;
                if (this.relicOwner !== owner) {
                    this.relicOwner = owner;
                    this.relicT = 0;
                }
                this.relicT += 1;
                if (this.relicT >= 180) this.finish(top[0] === this.side(1), 'relics');
            } else {
                this.relicOwner = 0;
                this.relicT = 0;
            }
        }
    }

    private finish(win: boolean, reason: 'conquest' | 'wonder' | 'relics') {
        if (this.over) return;
        this.over = true;
        this.won = win;
        this.sample();
        this.emit({ type: 'end', win, reason });
    }

    terrainAt(tx: number, ty: number) {
        return this.map.terr[ty * this.n + tx] as T;
    }
}

function segDist(px: number, py: number, ax: number, ay: number, bx: number, by: number) {
    const dx = bx - ax,
        dy = by - ay,
        k = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy || 1)));
    return dist(px, py, ax + dx * k, ay + dy * k);
}

export const RES_COLORS: Record<Res, string> = { food: '#ff8f7a', wood: '#e0b070', gold: '#ffd84a', stone: '#d6d6d6' };
