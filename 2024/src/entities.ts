/*
 * Copyright (c) 2026 Bastiaan van der Plaat
 *
 * SPDX-License-Identifier: MIT
 */

import { BLDS, BldKind, Cost, Res, TILE, UNITS, UnitKind } from './defs';
import { rng } from './util';

// Seeded per world so a game replays the same from the same seed.
let nextId = 1;
let rand = rng(1);
export function reseed(seed: number) {
    nextId = 1;
    rand = rng(seed);
}
export function idState() {
    return { nextId, s: rand.s };
}
export function setIdState(st: { nextId: number; s: number }) {
    nextId = st.nextId;
    rand.s = st.s;
}
// Run fn without touching the game's ids or random stream (for UI-only entities such as icons).
export function scratch<T>(fn: () => T): T {
    const st = idState();
    try {
        return fn();
    } finally {
        setIdState(st);
    }
}

export abstract class Ent {
    readonly id = nextId++;
    dead = false;
    hp = 1;
    abstract readonly kind: 'unit' | 'bld' | 'res';
    constructor(
        public owner: number,
        public x: number,
        public y: number,
    ) {}
}

export type Stance = 'aggressive' | 'defensive' | 'stand';

export type OrderType =
    | 'idle'
    | 'move'
    | 'attack'
    | 'gather'
    | 'build'
    | 'return'
    | 'garrison'
    | 'convert'
    | 'heal'
    | 'pickup'
    | 'board'
    | 'unload'
    | 'trade';

export interface Order {
    type: OrderType;
    target?: Ent;
    x?: number;
    y?: number;
    amove?: boolean; // attack-move
    back?: { x: number; y: number }; // patrol: the other end of the route
    leash?: boolean; // defensive stance: give up a chase far from (x, y)
    hold?: boolean; // stand ground: only hit what is already in reach
    from?: Ent;
    to?: Ent; // trade: own market (cashes in) and partner market (loads goods)
}

export class Unit extends Ent {
    readonly kind = 'unit';
    order: Order = { type: 'idle' };
    path: { x: number; y: number }[] = [];
    facing = rand() * Math.PI * 2;
    cd = 0; // attack cooldown
    anim = 0; // swing animation timer
    walk = 0; // walk cycle
    moving = false;
    carry: { res: Res; amt: number } | null = null;
    task: Res | 'build' | null = null; // what the villager is currently doing (for visuals)
    lastRes: Ent | null = null; // resource to return to after drop-off
    scan = rand(); // target scan timer
    repath = 0;
    stuck = 0;
    sx = Infinity; // distance sample for stuck detection
    channel = 0; // monk conversion progress
    fails = 0;
    garrisoned: Ent | null = null;
    hitFlash = 0;
    relic: Resource | null = null;
    cargo: Unit[] = []; // units aboard a transport
    deploy = 0; // trebuchet: 0 packed, 1 ready to fire
    stance: Stance = 'aggressive';
    queue: Order[] = []; // shift-queued orders
    vx = 0;
    vy = 0; // velocity, for leading shots
    hx: number;
    hy: number; // home, used by wolves
    constructor(
        public type: UnitKind,
        owner: number,
        x: number,
        y: number,
    ) {
        super(owner, x, y);
        this.hx = x;
        this.hy = y;
    }
    get def() {
        return UNITS[this.type];
    }
    get radius() {
        return this.def.radius;
    }
    get naval() {
        return !!this.def.naval;
    }
}

export interface QueueItem {
    unit?: UnitKind;
    tech?: string;
    t: number; // progress seconds
    paid?: Cost; // what was paid, refunded on cancel
}

// Footprint of a building kind in tiles, [w, h]: square, or a gate's length along its wall line.
export function foot(kind: BldKind, vert = false): [number, number] {
    const d = BLDS[kind],
        l = d.long ?? d.size;
    return vert ? [d.size, l] : [l, d.size];
}

export class Building extends Ent {
    readonly kind = 'bld';
    built = false;
    progress = 0;
    queue: QueueItem[] = [];
    rally: { x: number; y: number; ent?: Ent } | null = null;
    garrison: Unit[] = [];
    food = 0; // farms
    farmers: Unit[] = []; // villagers working this farm, at most FARM_CREW
    cd = 0;
    burn = 0;
    wonderTime = 0;
    relics = 0;
    solid = false; // takes its tiles: a foundation only does once building has started, as in AoE2
    constructor(
        public type: BldKind,
        owner: number,
        public tx: number,
        public ty: number,
        public vert = false, // a gate across a north-south wall line: long from north to south
    ) {
        super(owner, (tx + foot(type, vert)[0] / 2) * TILE, (ty + foot(type, vert)[1] / 2) * TILE);
    }
    get def() {
        return BLDS[this.type];
    }
    get size() {
        return BLDS[this.type].size;
    }
    // Footprint in tiles.
    get w() {
        return foot(this.type, this.vert)[0];
    }
    get h() {
        return foot(this.type, this.vert)[1];
    }
}

export type ResKind =
    | 'tree'
    | 'pine'
    | 'gold'
    | 'stone'
    | 'berry'
    | 'sheep'
    | 'deer'
    | 'boar'
    | 'fish'
    | 'deep_fish'
    | 'relic'
    | 'ruins';

export const RES_INFO: Record<
    ResKind,
    { res: Res; amt: number; rate: number; name: string; animal?: boolean; item?: boolean }
> = {
    tree: { res: 'wood', amt: 100, rate: 0.6, name: 'Tree' },
    pine: { res: 'wood', amt: 100, rate: 0.6, name: 'Pine Tree' },
    gold: { res: 'gold', amt: 600, rate: 0.5, name: 'Gold Mine' },
    stone: { res: 'stone', amt: 350, rate: 0.5, name: 'Stone Mine' },
    berry: { res: 'food', amt: 125, rate: 0.45, name: 'Forage Bush' },
    sheep: { res: 'food', amt: 100, rate: 0.6, name: 'Sheep', animal: true },
    deer: { res: 'food', amt: 140, rate: 0.6, name: 'Deer', animal: true },
    boar: { res: 'food', amt: 340, rate: 0.6, name: 'Wild Boar', animal: true },
    fish: { res: 'food', amt: 200, rate: 0.55, name: 'Shore Fish' },
    deep_fish: { res: 'food', amt: 300, rate: 0.6, name: 'Deep-Sea Fish' },
    relic: { res: 'gold', amt: 1, rate: 0, name: 'Relic', item: true },
    ruins: { res: 'gold', amt: 1, rate: 0, name: 'Ancient Ruins', item: true }, // walkable; the first unit to reach them finds a treasure
};

export class Resource extends Ent {
    readonly kind = 'res';
    amount: number;
    alive = true; // animals
    held = false; // relic carried by a monk
    variant = rand();
    facing = rand() * Math.PI * 2;
    wander = rand() * 5;
    wx = 0;
    wy = 0;
    foe: Unit | null = null; // boar: the hunter it is fighting
    bite = 0; // boar attack cooldown
    flee = 0; // deer: time left running from riders
    constructor(
        public type: ResKind,
        public tx: number,
        public ty: number,
    ) {
        super(0, (tx + 0.5) * TILE, (ty + 0.5) * TILE);
        this.amount = RES_INFO[type].amt;
        if (type === 'boar') this.hp = 30;
        this.wx = this.x;
        this.wy = this.y;
    }
    get info() {
        return RES_INFO[this.type];
    }
    get res() {
        return RES_INFO[this.type].res;
    }
    get animal() {
        return !!RES_INFO[this.type].animal;
    }
    // Not tile-bound: animals and relics move or can be carried.
    get loose() {
        return !!(RES_INFO[this.type].animal || RES_INFO[this.type].item);
    }
}

export interface Projectile {
    x: number;
    y: number;
    sx: number;
    sy: number;
    tx: number;
    ty: number;
    t: number;
    dur: number;
    target: Ent | null; // locked target (only for buildings being shot)
    owner: number;
    src: Unit | Building; // damage comes from the shooter's stats
    atk?: number; // building arrows
    kind: 'arrow' | 'stone' | 'axe';
    splash: number;
}

export interface Particle {
    x: number;
    y: number;
    vx: number;
    vy: number;
    z: number;
    vz: number;
    life: number;
    max: number;
    color: string;
    size: number;
    kind: 'dot' | 'smoke' | 'spark' | 'text' | 'ring';
    text?: string;
}

// bld, owner and age: the building that collapses into this rubble, drawn sinking for its first moments.
export interface Decal {
    x: number;
    y: number;
    t: number;
    kind: 'corpse' | 'rubble' | 'horse' | 'wolf';
    size: number;
    color: string;
    facing: number;
    bld?: BldKind;
    owner?: number;
    age?: number;
}

// Seconds a decal stays, fading out over that time: rubble clears sooner than the fallen.
export const decalLife = (d: Decal) => (d.kind === 'rubble' ? 20 : 40);
