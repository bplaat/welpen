/*
 * Copyright (c) 2026 Bastiaan van der Plaat
 *
 * SPDX-License-Identifier: MIT
 */

import { BLDS, BldKind, CIVS, Cost, FARM_CREW, Res, RES, TECHS, TILE, UNITS, UnitKind } from './defs';
import { Building, Ent, Resource, Unit } from './entities';
import { WILD, World } from './world';
import { dist } from './util';

const RATIOS: Record<Res, number>[] = [
    { food: 0.58, wood: 0.42, gold: 0, stone: 0 },
    { food: 0.43, wood: 0.38, gold: 0.15, stone: 0.04 },
    { food: 0.38, wood: 0.34, gold: 0.21, stone: 0.07 },
    { food: 0.36, wood: 0.3, gold: 0.25, stone: 0.09 },
];
type Pt = { x: number; y: number };
const NO_WALLS = new Set(['arena', 'fortress', 'nomad']); // already walled, or no fixed home
const AGE_TECH = ['feudal', 'castle', 'imperial'];

// Play styles, one per AI and game. Rushers age up early and strike first on a small economy; boomers fill
// their population room with villagers, settle new towns and trade before they fight; turtles wall in
// behind towers and come out late with big waves. Difficulty decides how well the style is played.
export type Style = 'rush' | 'boom' | 'turtle';
const STYLES: Record<
    Style,
    {
        name: string;
        age: number;
        vils: number;
        first: number;
        wave: number;
        towers: number;
        towns: number;
        raid: number;
    }
> = {
    rush: { name: 'Rusher', age: -2, vils: -8, first: 0.7, wave: -1, towers: 0, towns: 0, raid: 0.6 },
    boom: { name: 'Boomer', age: 2, vils: 18, first: 1.4, wave: 2, towers: 1, towns: 2, raid: 1 },
    turtle: { name: 'Turtle', age: 0, vils: 6, first: 1.7, wave: 3, towers: 4, towns: 1, raid: 1.5 },
};
const TECH_ORDER = [
    'gillnets',
    'careening',
    'war_galley',
    'loom',
    'double_bit_axe',
    'horse_collar',
    'wheelbarrow',
    'gold_mining',
    'forging',
    'fletching',
    'scale_mail',
    'man_at_arms',
    'padded_armor',
    'scale_barding',
    'bow_saw',
    'heavy_plow',
    'crossbowman',
    'iron_casting',
    'bodkin_arrow',
    'long_swordsman',
    'pikeman',
    'light_cavalry',
    'hand_cart',
    'ballistics',
    'elite_skirmisher',
    'murder_holes',
    'supplies',
    'stone_mining',
    'treadmill_crane',
    'cavalier',
    'two_handed',
    'champion',
    'arbalest',
    'halberdier',
    'hussar',
    'chemistry',
    'heavy_cav_archer',
    'masonry',
    'architecture',
    'guilds',
    'conscription',
];

export class AI {
    private t = 0;
    private wave = 0;
    private attacking = false;
    private launched = 0;
    private launchT = 0;
    private siegeWait = 0;
    private calm = 0;
    private belled = false;
    private campT = 0;
    private home = { x: 0, y: 0 };
    private isle = 0; // land area of the home base
    private overseas = false; // enemies can only be reached by sea
    private ferry: { troops: Unit[]; t: number; x: number; y: number } | null = null;
    private microT = 0;
    private raid: { units: Unit[]; t: number } | null = null;
    private raidT = 240;
    private wall: { tiles: [number, number][]; gates: Set<number> } | null = null; // palisade ring still to place
    private scout: { u: Unit; route: Pt[]; t: number; roam: number } | null = null; // a scouting trip: fixed route, then roam to unexplored spots
    private rescoutT = 300;
    private scouted = false;
    private teamT = 30;
    private vilCap = 30; // villagers it aims for, from the last think
    private scared = false; // its base was overrun once: it walls in from then on
    // difficulty: 0 easy, 1 normal, 2 hard
    private style: Style;
    constructor(
        private w: World,
        readonly id: number,
        private diff: number,
    ) {
        const s = w.starts[id];
        this.style = (['rush', 'boom', 'turtle'] as Style[])[Math.abs(w.cfg.seed + id * 7) % 3];
        this.home = { x: (s.tx + 2) * TILE, y: (s.ty + 2) * TILE };
        this.isle = w.map.compAt(this.home.x, this.home.y);
        // A small gather edge on Hard; the rest of its strength is play (micro, raids, walls).
        w.gatherBonus[id] = [0.75, 1, 1.1][diff];
    }

    private get p() {
        return this.w.players[this.id];
    }

    // Saves from before play styles boom.
    private get st() {
        return STYLES[this.style ?? 'boom'];
    }

    get styleName() {
        return this.st.name;
    }

    // A fixed roll in 0..1 per AI, game and question k, so each game plays out a little differently.
    private roll(k: number) {
        return (Math.abs(Math.imul(this.w.cfg.seed ^ Math.imul(this.id, 0x9e3779b1), k * 40503 + 1)) % 1000) / 1000;
    }

    // The arm this AI likes best: it gets extra buildings to train from.
    private get fav(): BldKind {
        return (['barracks', 'archery_range', 'stable'] as BldKind[])[Math.floor(this.roll(1) * 3)];
    }

    update(dt: number) {
        if (this.p.defeated) return;
        if (this.diff > 0 && (this.microT -= dt) <= 0) {
            this.microT = this.diff > 1 ? 0.3 : 0.6;
            this.micro();
        }
        if ((this.t -= dt) > 0) return;
        this.t = 0.7;
        this.think();
    }

    private think() {
        const w = this.w,
            me = this.id,
            p = this.p;
        const mine = w.units.filter((u) => u.owner === me);
        const vils = mine.filter((u) => u.type === 'villager');
        this.scouting(mine);
        const raiders = new Set(this.raid?.units);
        if (this.scout) raiders.add(this.scout.u);
        const army = mine.filter((u) => u.type !== 'villager' && !u.naval && !u.def.trade && !raiders.has(u));
        const blds = w.blds.filter((b) => b.owner === me);
        const tc = blds.find((b) => b.type === 'town_center' && b.built);
        if (tc) {
            this.home = { x: tc.x, y: tc.y };
            this.isle = w.map.compAt(tc.x, tc.y + (tc.size * TILE) / 2 + TILE);
        }
        const foe = this.target(this.home.x, this.home.y, true) ?? this.guess();
        this.overseas = !!foe && !this.landReach(foe);
        const ships = mine.filter((u) => u.naval);
        const count = (k: BldKind) => blds.filter((b) => b.type === k).length;
        const built = (k: BldKind) => blds.some((b) => b.type === k && b.built);
        const next = AGE_TECH[p.age];
        const ageing = blds.some((b) => b.queue.some((q) => q.tech && TECHS[q.tech].ageUp));
        const ageVils = [14, 19, 24][p.age] - this.diff + this.st.age;
        const wantAge = !!next && vils.length >= ageVils && !ageing;
        // A new town is saved for like an age-up: other spending waits until both are paid for.
        const towns = blds.filter((b) => b.type === 'town_center');
        const wantTown =
            this.diff > 0 &&
            p.age >= 2 &&
            !this.overseas &&
            vils.length >= 26 &&
            towns.length < 1 + Math.min(this.st.towns, this.diff) &&
            towns.every((b) => b.built);
        // Overseas, troops waiting at home need boats before more troops.
        const wantBoat =
            this.overseas &&
            p.age >= 1 &&
            army.length >= 3 &&
            this.landArmy(blds) &&
            blds.some((b) => b.type === 'dock' && b.built) &&
            mine.filter((u) => u.type === 'transport_ship').length < this.boats();
        const reserve: Cost = {};
        for (const c of [
            wantAge ? TECHS[next].cost : {},
            wantTown ? BLDS.town_center.cost : {},
            wantBoat ? UNITS.transport_ship.cost : {},
        ])
            for (const r of RES) reserve[r] = (reserve[r] ?? 0) + (c[r] ?? 0);
        const spare = (c: Cost) => RES.every((r) => !c[r] || p.res[r] - (reserve[r] ?? 0) >= c[r]!);

        // Age up.
        if (wantAge && tc && !tc.queue.length && w.afford(p, TECHS[next].cost)) w.research(tc, next);

        // Villagers, from every town while there is room: each town adds to what the economy can use.
        const settled = towns.filter((b) => b.built);
        // Scaled to the game's population limit (200 by default), so larger limits mean larger economies.
        const maxVils = (this.vilCap = Math.round(
            (Math.max(
                12,
                [25, 40, 50][this.diff] +
                    p.age * 5 +
                    this.st.vils +
                    (settled.length - 1) * 8 +
                    Math.round(this.roll(3) * 8) -
                    4,
            ) *
                p.popLimit) /
                200,
        ));
        // Saving for the next age: villagers keep coming until most of it is there (for Feudal, a few more
        // villagers at most), then the food goes to the age-up first.
        const cost = next ? TECHS[next].cost : {},
            close = RES.every((r) => p.res[r] >= (cost[r] ?? 0) * 0.7);
        const saving = wantAge && vils.length >= ageVils + 4 && !w.afford(p, cost) && (p.age === 0 || close);
        for (const t of settled)
            if (
                vils.length < maxVils &&
                t.queue.length < 2 &&
                !(t === tc && ageing) &&
                !saving &&
                w.afford(p, UNITS.villager.cost)
            )
                w.train(t, 'villager');
        if (!tc && vils.length && blds.every((b) => b.type !== 'town_center'))
            this.build('town_center', vils, this.home.x, this.home.y, 0, 12);

        // Houses.
        const pop = mine.length,
            cap = w.popCap(me);
        const pending = blds.filter((b) => !b.built && b.type === 'house').length;
        const boom = this.style === 'boom' ? 1 : 0; // boomers build houses ahead
        if (cap < p.popLimit && cap - pop <= 3 + p.age * 3 + boom * 4 && pending < 1 + p.age + boom)
            this.build('house', vils, this.home.x, this.home.y, 4, 12);

        this.navy(ships, blds, spare);

        // Economy buildings.
        const plan: [BldKind, boolean][] = [
            ['lumber_camp', vils.length >= 5 && !count('lumber_camp')],
            ['mill', vils.length >= 7 && !count('mill')],
            ['mining_camp', vils.length >= 11 && !count('mining_camp')],
            ['barracks', vils.length >= (this.style === 'rush' ? 9 : 13) && !count('barracks')],
            ['archery_range', p.age >= 1 && !count('archery_range')],
            ['blacksmith', p.age >= 1 && vils.length >= 20 && !count('blacksmith')],
            ['stable', p.age >= 1 && this.diff > 0 && vils.length >= 22 && !count('stable')],
            ['siege_workshop', p.age >= 2 && !count('siege_workshop')],
            ['monastery', p.age >= 2 && this.diff > 1 && !count('monastery')],
            ['university', p.age >= 2 && this.diff > 0 && vils.length >= 30 && !count('university')],
            ['castle', p.age >= 2 && this.diff > 0 && !count('castle') && p.res.stone >= 650],
            ['archery_range', p.age >= 2 && count('archery_range') < 2],
            [this.fav, this.diff > 0 && p.age >= 1 && count(this.fav) < 1 + p.age],
            ['barracks', p.age >= 3 && count('barracks') < 2],
            ['stable', p.age >= 2 && count('stable') < 1 + (this.diff > 1 ? 1 : 0)],
            [
                'tower',
                p.age >= 1 &&
                    (this.diff > 1 || (this.diff > 0 && this.st.towers > 1)) &&
                    count('tower') < 1 + this.st.towers &&
                    p.res.stone > 200,
            ],
            ['market', ((p.age >= 2 && this.diff > 0) || (p.age >= 1 && this.overseas)) && !count('market')],
            [
                'dock',
                !count('dock') &&
                    (this.overseas ? vils.length >= 9 : p.age >= 1 && vils.length >= 18 && this.fishNear()),
            ],
            ['dock', this.overseas && p.age >= 2 && count('dock') < 2],
        ];
        for (const [k, want] of plan) {
            if (!want || w.buildReq(me, k) || !spare(BLDS[k].cost)) continue;
            if (this.placeEco(k, vils)) break;
        }
        if ((this.campT -= 0.7) <= 0) {
            this.campT = 20;
            this.extendCamps(vils);
            this.expand(vils, blds, wantTown);
        }

        // Farms when wild food runs out.
        const farmers = vils.filter((u) => u.order.target instanceof Building && u.order.target.type === 'farm').length;
        const farms = blds.filter((b) => b.type === 'farm');
        const wild = w.res.some(
            (r) =>
                r.res === 'food' &&
                r.amount > 0 &&
                r.info.rate &&
                !(r.type === 'boar' && r.alive) &&
                w.known(me, r.x, r.y) &&
                dist(r.x, r.y, this.home.x, this.home.y) < 16 * TILE,
        );
        if (
            (!wild || vils.length > 16) &&
            farms.length <
                Math.min(
                    Math.ceil(farmers / FARM_CREW) + 1,
                    Math.ceil((vils.length * RATIOS[p.age].food) / FARM_CREW),
                ) &&
            built('mill') &&
            spare(BLDS.farm.cost) &&
            blds.filter((b) => b.type === 'farm' && !b.built).length < 2
        ) {
            const mill = blds.find((b) => b.type === 'mill' && b.built) ?? tc;
            if (mill) this.build('farm', vils, mill.x, mill.y, 1, 9, 0);
        }

        // Assign idle villagers.
        this.assign(vils, reserve);
        this.boar(vils);

        // Technologies.
        for (const id of TECH_ORDER) {
            const t = TECHS[id];
            if (w.techState(me, id) !== 'ok' || !spare(t.cost)) continue;
            const b = blds.find((b) => b.type === t.at && b.built && !b.queue.length);
            if (b && (this.diff > 0 || this.rand() < 0.4)) {
                w.research(b, id);
                break;
            }
        }

        // Military production, countering what the enemy fields.
        const mix = this.enemyMix();
        if (army.length < this.armyCap())
            // Castle first: while it saves up for a trebuchet, the cheap units wait.
            for (const b of [...blds].sort((a, c) => +(c.type === 'castle') - +(a.type === 'castle'))) {
                if (!b.built || b.queue.length >= 2 || b.type === 'town_center' || b.type === 'dock') continue;
                const k = this.pickUnit(b.type, mix, army);
                if (!k || w.canTrain(b, k)) continue;
                if (spare(UNITS[k].cost)) w.train(b, k);
                else if (k === 'trebuchet') break;
            }

        this.walls(vils, spare);
        this.wonder(vils, blds);
        this.military(army, vils);
        if (this.diff > 0) this.raids(army);
        this.relics(army);
        this.market(blds, spare);
        if ((this.teamT -= 0.7) <= 0) {
            this.teamT = 30;
            this.share(blds);
        }
    }

    // The opening: the starting rider circles home to find hunt and wood, then looks in on the other
    // starting spots, nearest first. The AI only knows what its side has seen.
    private scouting(mine: Unit[]) {
        const w = this.w,
            s = this.scout;
        if (s) {
            if (s.u.dead || s.u.owner !== this.id || s.u.hp < w.uMax(s.u) * 0.5) {
                if (!s.u.dead) w.order(s.u, { type: 'move', x: this.home.x, y: this.home.y });
                this.scout = null;
                return;
            }
            // Next leg when there (or as near as it gets), or when it takes too long.
            const o = s.u.order,
                there = o.type !== 'move' || dist(s.u.x, s.u.y, o.x!, o.y!) < 2 * TILE;
            if (!there && (s.t += 0.7) < 30) return;
            const next = s.route.shift() ?? (s.roam-- > 0 ? this.guess() : null);
            if (!next) {
                if (!s.route.length) w.order(s.u, { type: 'move', x: this.home.x, y: this.home.y });
                this.scout = null;
                return;
            }
            const f = w.map.nearestFree(Math.floor(next.x / TILE), Math.floor(next.y / TILE), 4);
            s.t = 0;
            w.order(
                s.u,
                f
                    ? { type: 'move', x: (f[0] + 0.5) * TILE, y: (f[1] + 0.5) * TILE }
                    : { type: 'move', x: next.x, y: next.y },
            );
            return;
        }
        // Later on, every few minutes, a rider looks into what is still unexplored (Standard and Hard).
        if (this.scouted) {
            if (this.diff < 1 || this.attacking || (this.rescoutT -= 0.7) > 0) return;
            this.rescoutT = [0, 300, 180][this.diff];
            const r = mine
                .filter((v) => v.def.tag === 'cavalry' && v.order.type === 'idle' && !v.garrisoned && !this.hurt(v))
                .sort((a, b) => w.stat(b).speed - w.stat(a).speed)[0];
            if (r && this.guess()) this.scout = { u: r, route: [], t: 0, roam: 4 };
            return;
        }
        const u = mine.find((v) => v.def.tag === 'cavalry');
        if (!u) return;
        this.scouted = true;
        const h = this.home,
            lim = (v: number) => Math.max(3 * TILE, Math.min((w.n - 3) * TILE, v)),
            route: Pt[] = [];
        for (const r of [8, 13])
            for (let k = 0; k < 8; k++) {
                const a = (k / 8) * Math.PI * 2;
                route.push({ x: lim(h.x + Math.cos(a) * r * TILE), y: lim(h.y + Math.sin(a) * r * TILE) });
            }
        const spots = w
            .active()
            .filter((p) => p.id !== this.id)
            .map((p) => ({ x: (w.starts[p.id].tx + 2) * TILE, y: (w.starts[p.id].ty + 2) * TILE }));
        spots.sort((a, b) => dist(a.x, a.y, h.x, h.y) - dist(b.x, b.y, h.x, h.y));
        this.scout = { u, route: [...route, ...spots, { x: h.x, y: h.y }], t: 0, roam: 0 };
    }

    // Where an enemy not found yet probably is: the nearest unexplored start of a hostile player,
    // else the nearest unexplored land.
    private guess(): Pt | null {
        const w = this.w,
            h = this.home;
        let best: Pt | null = null,
            bd = Infinity;
        const consider = (x: number, y: number) => {
            const d = dist(x, y, h.x, h.y);
            if (d < bd && !w.known(this.id, x, y)) {
                bd = d;
                best = { x, y };
            }
        };
        for (const p of w.active())
            if (!p.defeated && w.hostile(this.id, p.id))
                consider((w.starts[p.id].tx + 2) * TILE, (w.starts[p.id].ty + 2) * TILE);
        if (best) return best;
        const m = w.map;
        for (let y = 2; y < m.n; y += 4)
            for (let x = 2; x < m.n; x += 4) if (m.land(x, y)) consider((x + 0.5) * TILE, (y + 0.5) * TILE);
        return best;
    }

    // Far ahead in the Imperial Age: build a Wonder to close the game out.
    private wonder(vils: Unit[], blds: Building[]) {
        const w = this.w,
            p = this.p;
        if (
            w.cfg.victory !== 'standard' ||
            p.age < 3 ||
            this.diff < 1 ||
            blds.some((b) => b.type === 'wonder') ||
            !w.afford(p, BLDS.wonder.cost)
        )
            return;
        const best = Math.max(
            0,
            ...w
                .active()
                .filter((q) => !q.defeated && w.hostile(this.id, q.id))
                .map((q) => w.score(q)),
        );
        if (w.score(p) < best * 1.5) return;
        const b = this.build('wonder', vils, this.home.x, this.home.y, 4, 14);
        if (b) for (const v of this.builders(vils, 6, b.x, b.y)) w.give(v, { type: 'build', target: b }, false);
    }

    // Team play: send a short ally some of what piles up here.
    private share(blds: Building[]) {
        const w = this.w,
            p = this.p;
        if (!p.team || this.diff < 1 || !blds.some((b) => b.type === 'market' && b.built)) return;
        for (const q of w.active()) {
            if (q.id === this.id || q.defeated || !w.ally(this.id, q.id)) continue;
            const r = RES.find((r) => q.res[r] < 100 && p.res[r] > 700);
            if (r) {
                w.tribute(this.id, q.id, r, 200);
                return;
            }
        }
    }

    // Can a land unit from home walk to e?
    private landReach(e: Ent | Pt) {
        const m = this.w.map,
            b = e instanceof Building ? e : null,
            s = b ? b.size : 1;
        const x0 = b ? b.tx : Math.floor(e.x / TILE),
            y0 = b ? b.ty : Math.floor(e.y / TILE);
        for (let y = y0 - 1; y <= y0 + s; y++)
            for (let x = x0 - 1; x <= x0 + s; x++) if (m.inside(x, y) && m.comp[y * m.n + x] === this.isle) return true;
        return false;
    }

    private fishNear() {
        return this.w.res.some(
            (r) =>
                (r.type === 'fish' || r.type === 'deep_fish') && dist(r.x, r.y, this.home.x, this.home.y) < 30 * TILE,
        );
    }

    private navy(ships: Unit[], blds: Building[], spare: (c: Cost) => boolean) {
        const w = this.w,
            p = this.p,
            n = (k: UnitKind) => ships.filter((u) => u.type === k).length;
        const docks = blds.filter((b) => b.type === 'dock' && b.built);
        if (docks.length) {
            const enemyShips = w.units.filter((u) => u.naval && w.hostile(u.owner, this.id) && u.def.atk > 0).length;
            const fishers = this.fishNear() ? (this.overseas ? 4 + p.age * 2 : 3) : 0;
            // Overseas, the land army wins the game: warships and transports wait for a barracks, range or
            // stable to train it from, unless enemy warships are about.
            const land = this.landArmy(blds);
            const fleet = !this.overseas || land || enemyShips > 0;
            const want: [UnitKind, boolean][] = [
                ['fishing_ship', n('fishing_ship') < Math.min(2, fishers)],
                ['transport_ship', this.overseas && land && p.age >= 1 && n('transport_ship') < this.boats()],
                ['fire_ship', p.age >= 2 && n('fire_ship') < Math.min(6, Math.ceil(enemyShips / 2))],
                [
                    'longboat',
                    fleet && p.age >= 2 && (this.overseas || enemyShips > 0) && n('longboat') < [2, 3, 4][this.diff],
                ],
                [
                    'galley',
                    fleet && p.age >= 1 && n('galley') < (this.overseas ? [2, 4, 6][this.diff] : enemyShips ? 4 : 0),
                ],
                ['fishing_ship', n('fishing_ship') < fishers],
            ];
            for (const d of docks) {
                if (d.queue.length >= 2) continue;
                // A transport is what the reserve is kept for: it may use it.
                const k = want.find(
                    ([k, ok]) =>
                        ok &&
                        !w.canTrain(d, k) &&
                        (k === 'transport_ship' ? w.afford(p, UNITS[k].cost) : spare(UNITS[k].cost)),
                );
                if (k) w.train(d, k[0]);
            }
        }
        for (const u of ships) {
            if (u.order.type !== 'idle') continue;
            if (u.type === 'transport_ship' && u.cargo.length && !this.ferry) {
                const t = this.target(u.x, u.y, true);
                if (t) w.order(u, { type: 'unload', x: t.x, y: t.y, amove: true });
            } else if (u.type === 'fishing_ship') {
                const f = w.nearestRes(u, 'food', u.x, u.y, 45 * TILE);
                if (f) w.order(u, { type: 'gather', target: f });
            } else if (u.type === 'galley' || u.type === 'fire_ship' || u.type === 'longboat') {
                // Patrol: hunt enemy ships and docks, otherwise shell the nearest coast.
                const t = this.seaTarget(u);
                if (
                    t &&
                    (this.attacking ||
                        dist(t.x, t.y, this.home.x, this.home.y) < 30 * TILE ||
                        ships.filter((s) => s.def.atk > 0).length >= 5)
                )
                    w.order(u, { type: 'move', x: t.x, y: t.y, amove: true });
            }
        }
    }

    private seaTarget(u: Unit): Ent | null {
        const w = this.w;
        let best: Ent | null = null,
            bd = Infinity;
        for (const e of [...w.units, ...w.blds] as Ent[]) {
            if (
                !w.hostile(e.owner, this.id) ||
                e.owner === WILD ||
                (e instanceof Unit && e.garrisoned) ||
                !w.known(this.id, e.x, e.y)
            )
                continue;
            const wet = e instanceof Unit ? e.naval : e instanceof Building && e.def.water;
            if (!wet && u.type === 'fire_ship') continue;
            const d = dist(e.x, e.y, u.x, u.y) - (wet ? 400 : 0);
            if (d < bd) {
                bd = d;
                best = e;
            }
        }
        return best;
    }

    // Bigger armies in the Imperial Age, so late games end.
    // The army fills what population the villagers leave: more of it each age, and more on harder levels.
    private armyCap() {
        const room = this.p.popLimit - (this.vilCap ?? 30);
        return Math.max(10, Math.round(room * [0.35, 0.75, 1][this.diff] * [0.4, 0.4, 0.7, 1][this.p.age]));
    }
    // Waves grow, but never past what the army cap allows, or the AI would wait forever.
    private waveSize() {
        return Math.min(
            Math.max(3, [4, 6, 8][this.diff] + this.st.wave) + this.wave * [2, 3, 4][this.diff],
            Math.round(this.armyCap() * 0.6),
        );
    }

    // Transports needed to carry a wave.
    private boats() {
        return Math.min(4, Math.ceil(this.waveSize() / this.w.capacity(this.id)));
    }

    // A barracks, range or stable to train the land army from.
    private landArmy(blds: Building[]) {
        return blds.some(
            (b) => b.built && (b.type === 'barracks' || b.type === 'archery_range' || b.type === 'stable'),
        );
    }

    // Carry an attack wave across the water.
    private sail(troops: Unit[], to: Pt) {
        const w = this.w;
        const boats = w.units.filter(
            (u) => u.owner === this.id && u.type === 'transport_ship' && !u.cargo.length && u.order.type === 'idle',
        );
        if (!boats.length) return false;
        let i = 0;
        for (const b of boats) {
            const room = w.capacity(this.id);
            const group = troops.slice(i, i + room);
            if (!group.length) break;
            i += room;
            w.command(group, b, this.id);
        }
        this.ferry = { troops: troops.slice(0, i), t: 0, x: to.x, y: to.y };
        return true;
    }

    private ferrying() {
        const f = this.ferry,
            w = this.w;
        if (!f) return;
        f.t += 0.7;
        const waiting = f.troops.filter((u) => !u.dead && !u.garrisoned && u.order.type === 'board');
        if (waiting.length && f.t < 45) return;
        for (const b of w.units)
            if (b.owner === this.id && b.type === 'transport_ship' && b.cargo.length && b.order.type !== 'unload')
                w.order(b, { type: 'unload', x: f.x, y: f.y, amove: true });
        this.ferry = null;
    }

    private relics(army: Unit[]) {
        const w = this.w;
        const mon = w.blds.find((b) => b.owner === this.id && b.type === 'monastery' && b.built);
        if (!mon) return;
        for (const u of army) {
            if (u.type !== 'monk' || u.order.type !== 'idle') continue;
            if (u.relic) {
                w.order(u, { type: 'garrison', target: mon });
                continue;
            }
            const r = w.res
                .filter((x) => x.type === 'relic' && !x.held && w.reaches(u, x))
                .sort((a, b) => dist(a.x, a.y, u.x, u.y) - dist(b.x, b.y, u.x, u.y))[0];
            if (r && !w.units.some((o) => o.owner === this.id && o.order.target === r))
                w.order(u, { type: 'pickup', target: r });
        }
    }

    private market(blds: Building[], spare: (c: Cost) => boolean) {
        if (!blds.some((b) => b.type === 'market' && b.built)) return;
        const p = this.p;
        for (const r of ['food', 'wood', 'stone'] as Res[])
            if (p.res[r] > 1600 && p.res.gold < 500) {
                this.w.trade(this.id, r, false);
                return;
            }
        if (p.res.stone > 900) {
            this.w.trade(this.id, 'stone', false);
            return;
        }
        if (p.res.wood < 150 && p.res.gold > 400) {
            this.w.trade(this.id, 'wood', true);
            return;
        }
        if (p.res.gold > 1500)
            for (const r of ['food', 'wood'] as Res[])
                if (p.res[r] < 300) {
                    this.w.trade(this.id, r, true);
                    return;
                }
        this.caravans(blds, spare);
    }

    // Trade carts to the farthest market of our own or an ally on the same land.
    private caravans(blds: Building[], spare: (c: Cost) => boolean) {
        const w = this.w,
            mk = blds.find((b) => b.type === 'market' && b.built);
        if (!mk || this.diff < 1 || this.p.age < 2) return;
        const isle = w.map.compAt(mk.x, mk.y + (mk.size * TILE) / 2 + TILE);
        let partner: Building | null = null,
            bd = 20 * TILE;
        for (const b of w.blds) {
            if (
                b.type !== 'market' ||
                !b.built ||
                b === mk ||
                !(b.owner === this.id || w.ally(this.id, b.owner)) ||
                w.map.compAt(b.x, b.y + (b.size * TILE) / 2 + TILE) !== isle
            )
                continue;
            const d = dist(b.x, b.y, mk.x, mk.y);
            if (d > bd) {
                bd = d;
                partner = b;
            }
        }
        if (!partner) return;
        const carts = w.units.filter((u) => u.owner === this.id && u.type === 'trade_cart');
        if (carts.length < [0, 5, 8][this.diff] && !mk.queue.length && spare(UNITS.trade_cart.cost))
            w.train(mk, 'trade_cart');
        const idle = carts.filter((u) => u.order.type === 'idle');
        if (idle.length) w.command(idle, partner, this.id);
    }

    // Boomers and turtles settle more towns in the Castle Age where wood and gold are, with a market there to trade with.
    private expand(vils: Unit[], blds: Building[], wantTown: boolean) {
        const towns = blds.filter((b) => b.type === 'town_center');
        const far = towns.find((b) => b.built && dist(b.x, b.y, this.home.x, this.home.y) > 14 * TILE);
        if (far && this.diff > 0 && blds.filter((b) => b.type === 'market').length === 1)
            this.build('market', vils, far.x, far.y, 3, 10);
        if (!wantTown || !this.w.afford(this.p, BLDS.town_center.cost)) return;
        const at = this.site(towns);
        if (at) this.build('town_center', vils, at.x, at.y, 0, 6);
    }

    // Where a new town goes: the most wood, gold and stone around, 16 to 34 tiles from home,
    // away from the towns we have and from enemy buildings we know of.
    private site(towns: Building[]): Pt | null {
        const w = this.w,
            h = this.home,
            B = 4,
            m = Math.ceil(w.n / B),
            score = new Float32Array(m * m);
        for (const r of w.res) {
            if (r.dead || r.loose || r.amount <= 0 || r.type === 'fish' || r.type === 'deep_fish') continue;
            if (!w.known(this.id, r.x, r.y)) continue;
            score[Math.floor(r.ty / B) * m + Math.floor(r.tx / B)] += r.res === 'wood' ? 1 : 4;
        }
        const foes = w.blds.filter((b) => w.hostile(this.id, b.owner) && w.known(this.id, b.x, b.y));
        let best: Pt | null = null,
            bs = 12; // only worth it with a fair amount around
        for (let cy = 1; cy < m - 1; cy++)
            for (let cx = 1; cx < m - 1; cx++) {
                const x = (cx + 0.5) * B * TILE,
                    y = (cy + 0.5) * B * TILE,
                    d = dist(x, y, h.x, h.y);
                if (d < 16 * TILE || d > 34 * TILE || w.map.compAt(x, y) !== this.isle) continue;
                if (
                    towns.some((t) => dist(t.x, t.y, x, y) < 14 * TILE) ||
                    foes.some((b) => dist(b.x, b.y, x, y) < 16 * TILE)
                )
                    continue;
                let sc = -d / TILE / 2;
                for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) sc += score[(cy + dy) * m + cx + dx];
                if (sc > bs) {
                    bs = sc;
                    best = { x, y };
                }
            }
        return best;
    }

    private rand() {
        return this.w.rand();
    }

    // Share of each kind of enemy military.
    private enemyMix() {
        const m = { cav: 0, arch: 0, inf: 0, spear: 0, skirm: 0, n: 0 };
        for (const u of this.w.units) {
            if (!this.w.hostile(u.owner, this.id) || u.owner === WILD || u.type === 'villager' || u.naval) continue;
            m.n++;
            const t = u.def.tag;
            if (t === 'cavalry') m.cav++;
            else if (t === 'archer') m.arch++;
            else if (t === 'infantry') m.inf++;
            if (u.type === 'spearman') m.spear++;
            if (u.type === 'skirmisher') m.skirm++;
        }
        const k = Math.max(1, m.n);
        return { cav: m.cav / k, arch: m.arch / k, inf: m.inf / k, spear: m.spear / k, skirm: m.skirm / k, n: m.n };
    }

    private pickUnit(at: BldKind, mix: ReturnType<AI['enemyMix']>, army: Unit[]): UnitKind | null {
        const age = this.p.age,
            n = (k: UnitKind) => army.filter((u) => u.type === k).length;
        const smart = this.diff > 0 && mix.n >= 4; // Easy only reacts to raw numbers
        switch (at) {
            // Spears answer cavalry; swordsmen everything else.
            case 'barracks':
                return age >= 1 && (smart ? mix.cav > 0.3 : mix.cav * mix.n > 3 && this.rand() < 0.6)
                    ? 'spearman'
                    : 'militia';
            // Skirmishers answer archers; archers answer infantry, but not into a skirmisher wall.
            case 'archery_range':
                if (smart && mix.skirm > 0.35 && mix.arch < 0.2)
                    return age >= 2 && mix.spear < 0.2 && this.rand() < 0.4 ? 'cavalry_archer' : null;
                if (
                    age >= 2 &&
                    smart &&
                    mix.inf > 0.4 &&
                    mix.spear < 0.2 &&
                    n('cavalry_archer') < 8 &&
                    this.rand() < 0.35
                )
                    return 'cavalry_archer';
                return (smart ? mix.arch > 0.3 : mix.arch * mix.n > 4 && this.rand() < 0.5) ? 'skirmisher' : 'archer';
            // Knights avoid pike walls.
            case 'stable':
                if (smart && mix.spear > 0.35) return this.rand() < 0.25 ? 'knight' : null;
                return age >= 2 ? 'knight' : 'scout';
            // Mangonels break massed archers and infantry; rams for buildings.
            case 'siege_workshop':
                if (smart && (mix.arch + mix.inf) * mix.n > 10 && n('mangonel') < 4) return 'mangonel';
                return n('ram') < 3 ? 'ram' : n('mangonel') < 2 ? 'mangonel' : null;
            case 'castle':
                return age >= 3 && n('trebuchet') < [1, 2, 3][this.diff] ? 'trebuchet' : CIVS[this.p.civ].uu;
            case 'monastery':
                return n('monk') < 3 ? 'monk' : null;
            default:
                return null;
        }
    }

    private assign(vils: Unit[], reserve: Cost) {
        const w = this.w,
            p = this.p;
        const by: Record<Res, number> = { food: 0, wood: 0, gold: 0, stone: 0 };
        const busy = (u: Unit) => u.order.type !== 'idle';
        for (const u of vils) {
            const t = u.order.target;
            if (u.order.type === 'gather' && t) by[t instanceof Building ? 'food' : (t as Resource).res]++;
            else if (u.order.type === 'return' && u.carry) by[u.carry.res]++;
        }
        // Fishing ships feed the economy too.
        by.food += w.units.filter((u) => u.owner === this.id && u.type === 'fishing_ship').length;
        const ratio = RATIOS[p.age];
        // Lean away from resources that are piling up.
        // Lean toward what the next age still needs.
        const gap = (r: Res) =>
            by[r] - ratio[r] * vils.length + Math.min(5, p.res[r] / 300) - (p.res[r] < (reserve[r] ?? 0) ? 3 : 0);
        for (const u of vils) {
            if (busy(u)) continue;
            const need = [...RES].sort((a, b) => gap(a) - gap(b));
            for (const r of need) {
                if (ratio[r] === 0) continue;
                if (this.sendGather(u, r)) {
                    by[r]++;
                    break;
                }
            }
        }
        // Slow rebalance from over-assigned resources.
        if (this.rand() < 0.25) {
            const over = RES.find((r) => gap(r) > 3);
            const under = RES.find((r) => ratio[r] > 0 && gap(r) < -2);
            if (over && under) {
                const u = vils.find(
                    (v) =>
                        v.order.type === 'gather' &&
                        v.order.target &&
                        !(v.order.target instanceof Building) &&
                        (v.order.target as Resource).res === over,
                );
                if (u) this.sendGather(u, under);
            }
        }
    }

    // A boar near home is hunted by three food gatherers at once, so it falls before it hurts anyone badly.
    private boar(vils: Unit[]) {
        const w = this.w,
            h = this.home;
        if (!vils.length) return;
        const b = w.res.find(
            (r) =>
                r.type === 'boar' &&
                r.alive &&
                w.known(this.id, r.x, r.y) &&
                dist(r.x, r.y, h.x, h.y) < 16 * TILE &&
                w.reaches(vils[0], r),
        );
        if (!b || vils.some((v) => v.order.target === b)) return;
        const crew = vils
            .filter((v) => v.task === 'food' && v.order.type === 'gather' && !(v.order.target instanceof Building))
            .sort((x, y) => dist(x.x, x.y, b.x, b.y) - dist(y.x, y.y, b.x, b.y))
            .slice(0, 3);
        if (crew.length === 3) for (const v of crew) w.order(v, { type: 'gather', target: b });
    }

    private sendGather(u: Unit, r: Res) {
        const w = this.w;
        if (r === 'food') {
            const farm = w.blds.find((b) => b.owner === this.id && b.type === 'farm' && (!b.built || w.farmRoom(b, u)));
            if (farm) {
                if (farm.built) farm.farmers.push(u);
                w.order(u, { type: farm.built ? 'gather' : 'build', target: farm });
                return true;
            }
        }
        const drop = w.dropFor(this.id, r, u.x, u.y);
        const ox = drop?.x ?? this.home.x,
            oy = drop?.y ?? this.home.y;
        const res = w.nearestRes(u, r, ox, oy, (r === 'food' ? 16 : 40) * TILE);
        if (!res) return false;
        w.order(u, { type: 'gather', target: res });
        return true;
    }

    private builders(vils: Unit[], n: number, x: number, y: number) {
        const idle = vils.filter((u) => u.order.type === 'idle');
        const pool = [
            ...idle,
            ...vils.filter((u) => u.task === 'wood' || (u.task === 'food' && !(u.order.target instanceof Building))),
        ];
        pool.sort(
            (a, b) =>
                dist(a.x, a.y, x, y) -
                dist(b.x, b.y, x, y) +
                (a.order.type === 'idle' ? -400 : 0) -
                (b.order.type === 'idle' ? -400 : 0),
        );
        return pool.slice(0, n);
    }

    private build(k: BldKind, vils: Unit[], x: number, y: number, r0: number, r1: number, margin = 1): Building | null {
        const w = this.w;
        if (!vils.length || !w.afford(this.p, BLDS[k].cost)) return null;
        const spot = this.spot(k, x, y, r0, r1, margin) ?? (margin ? this.spot(k, x, y, r0, r1 + 8, 0) : null);
        if (!spot) return null;
        const n = k === 'castle' || k === 'town_center' ? 4 : BLDS[k].size >= 3 ? 2 : 1;
        const b = w.place(this.id, k, spot[0], spot[1], this.builders(vils, n, x, y));
        return typeof b === 'string' ? null : b;
    }

    private spot(k: BldKind, x: number, y: number, r0: number, r1: number, margin: number): [number, number] | null {
        const w = this.w,
            s = BLDS[k].size,
            cx = Math.floor(x / TILE - s / 2),
            cy = Math.floor(y / TILE - s / 2);
        for (let r = r0; r <= r1; r++) {
            const cand: [number, number][] = [];
            for (let dy = -r; dy <= r; dy++)
                for (let dx = -r; dx <= r; dx++)
                    if (Math.max(Math.abs(dx), Math.abs(dy)) === r) cand.push([cx + dx, cy + dy]);
            cand.sort(() => this.rand() - 0.5);
            for (const [tx, ty] of cand) {
                if (!w.canPlace(k, tx, ty, this.id) || !this.onIsle(tx, ty, s, !!BLDS[k].water)) continue;
                if (BLDS[k].water) return [tx, ty];
                let ok = true;
                for (let yy = ty - margin; yy < ty + s + margin && ok; yy++)
                    for (let xx = tx - margin; xx < tx + s + margin; xx++)
                        if (!w.map.free(xx, yy) && !(xx >= tx && yy >= ty && xx < tx + s && yy < ty + s)) {
                            ok = false;
                            break;
                        }
                if (ok) return [tx, ty];
            }
        }
        return null;
    }

    private onIsle(tx: number, ty: number, s: number, edge: boolean) {
        const m = this.w.map;
        if (!edge) return m.comp[ty * m.n + tx] === this.isle;
        if (m.sea && m.comp[ty * m.n + tx] !== m.sea) return false; // not on an inland lake
        for (let y = ty - 1; y <= ty + s; y++)
            for (let x = tx - 1; x <= tx + s; x++) if (m.inside(x, y) && m.comp[y * m.n + x] === this.isle) return true;
        return false;
    }

    private placeEco(k: BldKind, vils: Unit[]): boolean {
        const h = this.home;
        const res: Res | null =
            k === 'lumber_camp' ? 'wood' : k === 'mining_camp' ? 'gold' : k === 'mill' ? 'food' : null;
        const at = k === 'tower' ? this.richest('gold', h.x, h.y) : res ? this.richest(res, h.x, h.y) : null;
        if (at) return !!this.build(k, vils, at.x, at.y, 2, k === 'tower' ? 4 : 5);
        if (k === 'tower') return false;
        return !!this.build(k, vils, h.x, h.y, k === 'dock' ? 3 : 4, k === 'dock' ? 26 : 16);
    }

    // Resource node near home with the most of the same type around it.
    private richest(res: Res, x: number, y: number): Resource | null {
        const w = this.w;
        let best: Resource | null = null,
            bs = -Infinity;
        const cand = w.res.filter(
            (r) =>
                r.res === res &&
                r.amount > 0 &&
                !r.animal &&
                r.type !== 'fish' &&
                r.type !== 'deep_fish' &&
                w.known(this.id, r.x, r.y) &&
                w.reachable(r) &&
                w.map.compAt(r.x, r.y) === this.isle,
        );
        for (const r of cand) {
            const d = dist(r.x, r.y, x, y);
            if (d > 30 * TILE) continue;
            let around = 0;
            for (const o of cand) if (Math.abs(o.x - r.x) < 4 * TILE && Math.abs(o.y - r.y) < 4 * TILE) around++;
            const s = around * 3 - d / TILE;
            if (s > bs) {
                bs = s;
                best = r;
            }
        }
        return best;
    }

    // Build new drop sites when gatherers walk too far.
    private extendCamps(vils: Unit[]) {
        const w = this.w;
        for (const [res, k] of [
            ['wood', 'lumber_camp'],
            ['gold', 'mining_camp'],
            ['stone', 'mining_camp'],
        ] as [Res, BldKind][]) {
            const g = vils.filter(
                (u) => u.order.type === 'gather' && u.order.target instanceof Resource && u.order.target.res === res,
            );
            if (!g.length) continue;
            const t = g[0].order.target as Resource;
            const d = w.dropFor(this.id, res, t.x, t.y);
            if ((!d || dist(d.x, d.y, t.x, t.y) > 8 * TILE) && w.afford(this.p, BLDS[k].cost)) {
                this.build(k, vils, t.x, t.y, 2, 5);
                return;
            }
        }
    }

    private military(army: Unit[], vils: Unit[]) {
        const w = this.w,
            me = this.id;
        // Threat detection around home, and along our trade route: raiders on the carts are fought off too.
        const threats = w.units.filter(
            (u) => w.hostile(u.owner, me) && !u.garrisoned && dist(u.x, u.y, this.home.x, this.home.y) < 18 * TILE,
        );
        const carts = w.units.filter((u) => u.owner === me && u.def.trade && !u.naval);
        const route = carts.length
            ? w.units.filter(
                  (u) =>
                      u.owner !== WILD &&
                      u.def.atk > 0 &&
                      !u.garrisoned &&
                      w.hostile(u.owner, me) &&
                      carts.some((c) => dist(c.x, c.y, u.x, u.y) < 5 * TILE) &&
                      !threats.includes(u),
              )
            : [];
        const foes = [...threats, ...route];
        const wolves = threats.filter((t) => t.owner === WILD).length;
        const tc = w.blds.find((b) => b.owner === me && b.type === 'town_center' && b.built);
        if (foes.length) {
            this.calm = 0;
            const defenders = army.filter(
                (u) => !this.attacking || dist(u.x, u.y, this.home.x, this.home.y) < 25 * TILE,
            );
            for (const u of defenders) {
                if (u.order.type === 'attack' && w.live(u.order.target)) continue;
                if (u.type === 'monk') continue;
                const t = foes.reduce((a, b) => (dist(a.x, a.y, u.x, u.y) < dist(b.x, b.y, u.x, u.y) ? a : b));
                w.order(
                    u,
                    u.def.tag === 'siege' && u.type !== 'mangonel'
                        ? { type: 'move', x: this.home.x, y: this.home.y }
                        : { type: 'attack', target: t },
                );
            }
            const militaryThreat = threats.filter((t) => t.type !== 'villager' && t.type !== 'monk').length;
            // Call the team: allies come to help when a real army shows up.
            const team = this.p.team;
            if (team && militaryThreat - wolves >= 3) {
                const real = threats.filter((t) => t.owner !== WILD);
                w.alarms[team] = {
                    x: real.reduce((a, t) => a + t.x, 0) / real.length,
                    y: real.reduce((a, t) => a + t.y, 0) / real.length,
                    t: w.time,
                    by: me,
                };
            }
            if (tc && !this.belled && militaryThreat - wolves >= 4 && defenders.length < militaryThreat) {
                w.bell(tc);
                this.scared = true;
                this.belled = true;
            }
            // Villagers fight off lone raiders.
            if (militaryThreat <= 2)
                for (const t of threats)
                    for (const v of vils)
                        if (dist(v.x, v.y, t.x, t.y) < 4 * TILE && v.order.type !== 'attack' && this.rand() < 0.3)
                            w.order(v, { type: 'attack', target: t });
        } else if ((this.calm += 0.7) > 8 && this.belled) {
            this.belled = false;
            for (const b of w.blds) if (b.owner === me && b.garrison.length) w.ungarrison(b);
        }

        const first = Math.round([540, 360, 240][this.diff] * this.st.first * (0.85 + this.roll(2) * 0.3));
        const size = this.waveSize();
        const home = army.filter((u) => u.type !== 'monk' || this.attacking);
        if (this.overseas) return this.invade(army, threats.length > 0, first, size);
        const team = this.p.team,
            alarm = team ? w.alarms[team] : undefined,
            plan = team ? w.plans[team] : undefined;
        // An ally's base is under attack: idle troops at home go and help (Easy does not).
        if (!threats.length && !this.attacking && this.diff > 0 && alarm && alarm.by !== me && w.time - alarm.t < 10) {
            const go = home.filter(
                (u) =>
                    u.order.type === 'idle' &&
                    u.type !== 'monk' &&
                    u.type !== 'ram' &&
                    u.type !== 'trebuchet' &&
                    w.map.compAt(u.x, u.y) === w.map.compAt(alarm.x, alarm.y),
            );
            for (const u of go) u.stance = 'aggressive';
            if (go.length) w.moveGroup(go, alarm.x, alarm.y, true);
        } else if (!threats.length && !this.attacking) {
            // Back from helping.
            const far = home.filter(
                (u) => u.order.type === 'idle' && dist(u.x, u.y, this.home.x, this.home.y) > 25 * TILE,
            );
            if (far.length) w.moveGroup(far, this.home.x, this.home.y);
        }
        // Attack together: an ally's fresh attack pulls this army along at a smaller size, onto the same target.
        const joint = !!plan && w.live(plan.target) && w.time - plan.t < 90 && this.diff > 0;
        const joining = joint && w.time - plan!.t < 20;
        // Defensive at home so nobody chases into enemy towers; the attack waves go aggressive.
        if (this.diff > 0) for (const u of army) u.stance = this.attacking ? 'aggressive' : 'defensive';
        // From the Castle Age a wave waits (a while) for siege to break buildings with.
        const siegeReady =
            this.p.age < 2 ||
            home.some((u) => u.def.tag === 'siege') ||
            !w.blds.some((b) => b.owner === me && b.built && (b.type === 'siege_workshop' || b.type === 'castle'));
        const ready =
            !this.attacking && !threats.length && w.time > first && home.length >= (joining ? size * 0.6 : size);
        this.siegeWait = ready && !siegeReady ? this.siegeWait + 0.7 : 0;
        const t =
            ready && (siegeReady || this.siegeWait > 45 || joining)
                ? joint
                    ? plan!.target
                    : (this.target(this.home.x, this.home.y, true) ?? this.guess())
                : null;
        if (t) {
            if (team && t instanceof Building && !joint) w.plans[team] = { target: t, t: w.time };
            for (const u of home) u.stance = 'aggressive';
            w.moveGroup(home, t.x, t.y, true);
            this.attacking = true;
            this.launched = home.length;
            this.launchT = w.time;
        } else if (this.attacking) {
            // Units away from home are the front; new ones at home gather and go out as reinforcements.
            const away = (u: Unit) => dist(u.x, u.y, this.home.x, this.home.y) > 20 * TILE;
            const front = army.filter(away),
                fresh = army.filter(
                    (u) => !away(u) && u.order.type === 'idle' && !u.garrisoned && !this.hurt(u) && u.type !== 'monk',
                );
            if (w.time - this.launchT > 40 && front.length < Math.max(2, this.launched * 0.3) && fresh.length < 4) {
                this.attacking = false;
                this.ferry = null;
                this.wave++;
                w.moveGroup(army, this.home.x, this.home.y);
                return;
            }
            if (front.length && (fresh.length >= 4 || fresh.some((u) => u.def.tag === 'siege'))) {
                const cx = front.reduce((a, u) => a + u.x, 0) / front.length,
                    cy = front.reduce((a, u) => a + u.y, 0) / front.length;
                for (const u of fresh) u.stance = 'aggressive';
                w.moveGroup(fresh, cx, cy, true);
            }
            for (const u of front.length ? front : army) {
                if (u.order.type !== 'idle' || u.garrisoned || this.hurt(u)) continue;
                const siege = u.type === 'ram' || u.type === 'trebuchet';
                const t = this.target(u.x, u.y, siege, u) ?? (siege ? null : this.guess());
                if (!t) continue;
                if (siege && t instanceof Building) w.order(u, { type: 'attack', target: t });
                else w.order(u, { type: 'move', x: t.x, y: t.y, amove: true });
            }
        }
    }

    // Badly hurt valuable units sit out the next wave (Hard), and in a fight they fall back home.
    private hurt(u: Unit) {
        return this.diff > 1 && u.hp < this.w.uMax(u) * 0.3 && (u.def.cost.gold ?? 0) >= 40;
    }

    // Fast tactics: ranged units step back from melee between shots, the badly hurt retreat,
    // shots go to the wounded, mangonels into crowds and monks after costly units.
    private micro() {
        const w = this.w,
            me = this.id,
            h = this.home;
        for (const u of w.units) {
            if (u.owner !== me || u.garrisoned || u.naval) continue;
            if (u.type === 'monk') {
                this.convert(u);
                continue;
            }
            if (u.type === 'mangonel' && u.order.type === 'attack') {
                this.lob(u);
                continue;
            }
            if (u.type === 'villager' || u.def.tag === 'siege' || u.order.type !== 'attack') continue;
            if (this.hurt(u) && u.hp < w.uMax(u) * 0.22 && dist(u.x, u.y, h.x, h.y) > 12 * TILE) {
                w.order(u, { type: 'move', x: h.x, y: h.y });
                continue;
            }
            this.focus(u);
            const s = w.stat(u);
            if (s.range < 3 || u.cd < 0.6) continue;
            let threat: Unit | null = null,
                td = 2.2 * TILE;
            w.near(u.x, u.y, td, (v) => {
                if (
                    v.owner === WILD ||
                    !w.hostile(me, v.owner) ||
                    v.def.range ||
                    !v.def.atk ||
                    v.type === 'villager' ||
                    v.garrisoned
                )
                    return;
                const d = dist(u.x, u.y, v.x, v.y);
                if (d < td && w.stat(v).speed <= s.speed * 1.05) {
                    td = d;
                    threat = v;
                }
            });
            if (!threat) continue;
            const t: Unit = threat,
                a = Math.atan2(u.y - t.y, u.x - t.x),
                x = u.x + Math.cos(a) * 1.5 * TILE,
                y = u.y + Math.sin(a) * 1.5 * TILE;
            if (!w.map.open(x, y)) continue;
            w.order(u, { type: 'move', x, y });
            u.queue = [{ type: 'attack', target: t }];
        }
    }

    // Switch to a clearly weaker enemy within reach, to finish it off.
    private focus(u: Unit) {
        const w = this.w,
            cur = u.order.target;
        if (!(cur instanceof Unit)) return;
        const reach = (w.stat(u).range || 1) * TILE + u.radius + 8;
        let best: Unit | null = null,
            bh = cur.hp * 0.7;
        w.near(u.x, u.y, reach + 16, (v) => {
            if (v.owner === WILD || !w.hostile(this.id, v.owner) || v.garrisoned || v.hp >= bh || !w.canHit(u, v))
                return;
            if (dist(u.x, u.y, v.x, v.y) - v.radius <= reach) {
                bh = v.hp;
                best = v;
            }
        });
        if (best) u.order.target = best;
    }

    // Mangonels: aim at the unit with the most enemies around it and none of our own.
    private lob(u: Unit) {
        const w = this.w,
            splash = u.def.splash ?? 24,
            range = w.stat(u).range * TILE;
        const score = (t: Ent) => {
            let s = 0;
            w.near(t.x, t.y, splash + 8, (v) => {
                if (v.garrisoned || v.owner === WILD) return;
                if (w.hostile(this.id, v.owner)) s++;
                else if (w.ally(this.id, v.owner)) s -= 2;
            });
            return s;
        };
        let best: Unit | null = null,
            bs = u.order.target instanceof Unit ? score(u.order.target) : 2;
        w.near(u.x, u.y, range, (v) => {
            if (
                v.owner === WILD ||
                !w.hostile(this.id, v.owner) ||
                v.garrisoned ||
                (u.def.minRange && dist(u.x, u.y, v.x, v.y) < u.def.minRange * TILE)
            )
                return;
            const s = score(v);
            if (s > bs) {
                bs = s;
                best = v;
            }
        });
        if (best && bs >= 3) u.order.target = best;
    }

    // Monks: turn the costliest enemy nearby (knights, siege, unique units) rather than heal or idle.
    private convert(u: Unit) {
        const w = this.w;
        if (u.order.type === 'convert' || u.relic || u.order.type === 'pickup') return;
        const worth = (v: Unit) => {
            const c = v.def.cost;
            return (c.food ?? 0) + (c.wood ?? 0) + (c.gold ?? 0) * 1.5;
        };
        let best: Unit | null = null,
            bv = 140;
        w.near(u.x, u.y, 9 * TILE, (v) => {
            if (
                v.owner === WILD ||
                !w.hostile(this.id, v.owner) ||
                v.garrisoned ||
                v.type === 'monk' ||
                !w.known(this.id, v.x, v.y)
            )
                return;
            const val = worth(v);
            if (val > bv) {
                bv = val;
                best = v;
            }
        });
        if (best) w.order(u, { type: 'convert', target: best });
    }

    // Raids: a few fast riders go for enemy villagers far from towers, and run home when defenders show up.
    private raids(army: Unit[]) {
        const w = this.w,
            me = this.id;
        const r = this.raid;
        if (r) {
            r.units = r.units.filter((u) => !u.dead && u.owner === me);
            r.t += 0.7;
            const lead = r.units[0];
            let guards = 0;
            if (lead)
                w.near(lead.x, lead.y, 7 * TILE, (v) => {
                    if (
                        v.owner !== WILD &&
                        w.hostile(me, v.owner) &&
                        v.type !== 'villager' &&
                        v.def.atk &&
                        !v.garrisoned
                    )
                        guards++;
                });
            const shot =
                lead &&
                w.blds.some(
                    (b) =>
                        b.def.atk &&
                        b.built &&
                        w.hostile(me, b.owner) &&
                        dist(b.x, b.y, lead.x, lead.y) < (b.def.range ?? 7) * TILE + 2 * TILE,
                );
            if (!lead || r.t > 100 || guards >= r.units.length || shot) {
                w.moveGroup(r.units, this.home.x, this.home.y);
                this.raid = null;
                return;
            }
            for (const u of r.units) {
                if (u.order.type === 'attack' && w.live(u.order.target)) continue;
                const v = this.prey(u);
                if (v) w.order(u, { type: 'attack', target: v });
            }
            return;
        }
        if ((this.raidT -= 0.7) > 0 || this.p.age < 1 || this.overseas || this.attacking) return;
        const riders = army
            .filter((u) => u.def.tag === 'cavalry' && u.def.speed >= 85 && u.order.type === 'idle' && !this.hurt(u))
            .slice(0, [0, 4, 6][this.diff]);
        if (riders.length < 3) return;
        const v = this.prey(riders[0]);
        if (!v) return;
        this.raidT = [0, 240, 150][this.diff] * this.st.raid;
        for (const u of riders) u.stance = 'aggressive';
        this.raid = { units: riders, t: 0 };
        for (const u of riders) w.order(u, { type: 'attack', target: v });
    }

    // The enemy villager best worth raiding: far from towers, castles and town centers, not too far from u.
    private prey(u: Unit): Unit | null {
        const w = this.w,
            forts = w.blds.filter((b) => b.def.atk && b.built && w.hostile(this.id, b.owner));
        let best: Unit | null = null,
            bs = -Infinity;
        for (const v of w.units) {
            if (
                (v.type !== 'villager' && !v.def.trade) ||
                v.naval ||
                v.garrisoned ||
                v.owner === WILD ||
                !w.hostile(this.id, v.owner) ||
                !w.known(this.id, v.x, v.y) ||
                !w.reaches(u, v)
            )
                continue;
            const safe = Math.min(30 * TILE, ...forts.map((b) => dist(b.x, b.y, v.x, v.y) - (b.def.range ?? 7) * TILE));
            if (safe < 2 * TILE) continue;
            const s = safe - dist(u.x, u.y, v.x, v.y) * 0.3 + (v.def.trade ? 8 * TILE : 0); // carts carry gold: worth a detour
            if (s > bs) {
                bs = s;
                best = v;
            }
        }
        return best;
    }

    // Turtles, and anyone whose base was overrun, ring the base with a palisade with gates on the four sides, a few pieces at a time.
    private walls(vils: Unit[], spare: (c: Cost) => boolean) {
        const w = this.w,
            me = this.id,
            m = w.map;
        const walls = this.diff > 0 && (this.style === 'turtle' || this.scared);
        if (!walls || vils.length < 16 || NO_WALLS.has(w.cfg.map) || this.overseas) return;
        if (!this.wall) {
            const cx = Math.floor(this.home.x / TILE),
                cy = Math.floor(this.home.y / TILE),
                rad = 14,
                seen = new Set<number>(),
                tiles: [number, number][] = [],
                gates = new Set<number>();
            for (let k = 0; k < 720; k++) {
                const a = (k / 720) * Math.PI * 2,
                    x = Math.round(cx + Math.cos(a) * rad),
                    y = Math.round(cy + Math.sin(a) * rad),
                    i = y * m.n + x;
                if (seen.has(i) || !m.inside(x, y)) continue;
                seen.add(i);
                tiles.push([x, y]);
                if (x === cx || y === cy) gates.add(i);
            }
            this.wall = { tiles, gates };
        }
        const pending = w.blds.filter((b) => b.owner === me && b.def.wall && !b.built).length;
        if (pending >= 4 || !spare({ wood: 45 })) return;
        const crew = this.builders(vils, 2, this.home.x, this.home.y);
        let placed = 0;
        while (this.wall.tiles.length && placed < 6) {
            const [x, y] = this.wall.tiles.shift()!,
                gate = this.wall.gates.has(y * m.n + x),
                k: BldKind = gate ? 'palisade_gate' : 'palisade';
            if (!w.canPlace(k, x, y, me) || m.comp[y * m.n + x] !== this.isle) {
                const next = this.wall.tiles[0]; // a gate that cannot go here moves one tile along, so no side stays shut
                if (gate && next) this.wall.gates.add(next[1] * m.n + next[0]);
                continue;
            }
            const b = w.place(me, k, x, y, []);
            if (typeof b === 'string') continue;
            for (const u of crew) w.give(u, { type: 'build', target: b }, placed > 0);
            placed++;
        }
    }

    // Overseas war: ship boatloads over as they become ready, landed troops push on.
    private invade(army: Unit[], threatened: boolean, first: number, size: number) {
        const w = this.w;
        this.ferrying();
        if (!threatened && !this.ferry && w.time > first) {
            const troops = army.filter(
                (u) =>
                    u.type !== 'monk' &&
                    u.order.type === 'idle' &&
                    !u.garrisoned &&
                    w.map.compAt(u.x, u.y) === this.isle,
            );
            const boats = w.units.filter(
                (u) => u.owner === this.id && u.type === 'transport_ship' && !u.cargo.length && u.order.type === 'idle',
            ).length;
            const room = boats * w.capacity(this.id);
            const t = this.target(this.home.x, this.home.y, true) ?? this.guess();
            if (t && room && troops.length >= Math.min(size, room) && this.sail(troops, t)) {
                this.attacking = true;
                this.wave++;
            }
        }
        for (const u of army) {
            if (u.order.type !== 'idle' || u.garrisoned || w.map.compAt(u.x, u.y) === this.isle) continue;
            const siege = u.type === 'ram' || u.type === 'trebuchet';
            const t = this.target(u.x, u.y, siege, u) ?? this.guess();
            if (t)
                w.order(
                    u,
                    siege && t instanceof Building
                        ? { type: 'attack', target: t }
                        : { type: 'move', x: t.x, y: t.y, amove: true },
                );
        }
    }

    private target(x: number, y: number, bldOnly = false, by?: Unit): Ent | null {
        const w = this.w;
        let best: Ent | null = null,
            bd = Infinity;
        for (const b of w.blds) {
            if (!w.hostile(b.owner, this.id) || b.def.wall || b.type === 'farm' || !w.known(this.id, b.x, b.y))
                continue;
            if (by && !w.reaches(by, b)) continue;
            const d = dist(b.x, b.y, x, y) - (b.type === 'town_center' ? 200 : 0);
            if (d < bd) {
                bd = d;
                best = b;
            }
        }
        if (bldOnly) return best;
        for (const u of w.units) {
            if (
                !w.hostile(u.owner, this.id) ||
                u.garrisoned ||
                u.owner === WILD ||
                u.naval ||
                !w.known(this.id, u.x, u.y)
            )
                continue;
            if (by && !w.reaches(by, u)) continue;
            const d = dist(u.x, u.y, x, y) + 120;
            if (d < bd) {
                bd = d;
                best = u;
            }
        }
        return best;
    }
}
