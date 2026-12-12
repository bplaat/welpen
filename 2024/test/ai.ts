/*
 * Copyright (c) 2026 Bastiaan van der Plaat
 *
 * SPDX-License-Identifier: MIT
 */

// Headless checks of AI, battle and economy behavior: npm run test:ai
import { AI, Style } from '../src/ai';
import { FARM_CREW, TECHS, TILE, unitCost } from '../src/defs';
import { Building, Resource } from '../src/entities';
import { biomeFor, T } from '../src/map';
import { REAL_AREAS, realWater } from '../src/realmaps';
import { WILD, World } from '../src/world';
import { dist } from '../src/util';

let failed = false;
const check = (ok: boolean, what: string) => {
    console.log(`${ok ? 'ok' : 'FAILED'}: ${what}`);
    failed ||= !ok;
};
// Give an AI a play style instead of the one the game picks.
const style = (a: AI, s: Style) => ((a as unknown as { style: Style }).style = s);

const world = (seed: number, diffs = [1, 1], map = 'arabia', teams = diffs.map(() => 0)) => {
    const slots = diffs.map((diff, i) => ({
        human: false,
        civ: ['franks', 'britons', 'persians', 'teutons'][i],
        color: i,
        team: teams[i],
        diff,
        name: `P${i + 1}`,
    }));
    const w = new World({
        seed,
        map,
        size: 96,
        slots,
        resources: 0,
        startAge: 0,
        reveal: 'normal',
        popLimit: 200,
        victory: 'conquest',
    });
    w.vis.fill(1);
    return w;
};
const run = (w: World, secs: number, each?: (t: number) => void) => {
    for (let i = 0; i < secs * 30 && !w.over; i++) {
        each?.(i / 30);
        w.update(1 / 30);
    }
};

// 1. Attackers break through a closed wall instead of standing at it.
{
    const w = world(11),
        tc = w.blds.find((b) => b.owner === 2 && b.type === 'town_center')!;
    const cx = tc.tx + 2,
        cy = tc.ty + 2;
    for (let y = cy - 7; y <= cy + 7; y++)
        for (let x = cx - 7; x <= cx + 7; x++)
            if ((Math.abs(x - cx) === 7 || Math.abs(y - cy) === 7) && w.canPlace('palisade', x, y, 2))
                w.addBuilding('palisade', 2, x, y, true);
    const walls = w.blds.filter((b) => b.owner === 2 && b.def.wall).length;
    for (const v of w.units.filter((u) => u.owner === 2)) w.kill(v); // nobody to repair or fight
    const [fx, fy] = w.map.nearestFree(cx + 11, cy, 4)!;
    const knights = Array.from({ length: 5 }, () => w.spawn('knight', 1, (fx + 0.5) * TILE, (fy + 0.5) * TILE));
    w.command(knights, tc, 1);
    let opened = 0;
    run(w, 150, () => {
        opened ||= tc.hp < w.bMax(tc) ? walls - w.blds.filter((b) => b.owner === 2 && b.def.wall && !b.dead).length : 0;
    });
    check(
        opened > 0 && opened < 6 && tc.dead,
        `knights broke ${opened} palisade piece${opened > 1 ? 's' : ''} to get in, then razed the Town Center`,
    );
}

// 2. Archers that step back from swordsmen between shots do better than archers that stand.
{
    const fight = (diff: number) => {
        const w = world(5, [diff, 1]),
            ai = new AI(w, 1, diff),
            micro = ai as unknown as { micro(): void };
        for (const u of [...w.units]) w.kill(u);
        const x = 48 * TILE,
            y = 48 * TILE;
        const archers = Array.from({ length: 8 }, (_, i) =>
            w.spawn('archer', 1, x + (i % 4) * 12, y + Math.floor(i / 4) * 12),
        );
        const militia = Array.from({ length: 6 }, (_, i) =>
            w.spawn('militia', 2, x + 5 * TILE + (i % 3) * 12, y + Math.floor(i / 3) * 12),
        );
        for (const a of archers) w.order(a, { type: 'attack', target: militia[0] });
        for (const m of militia) w.order(m, { type: 'attack', target: archers[0] });
        let tick = 0;
        run(w, 90, () => {
            if (diff && tick++ % 9 === 0) micro.micro();
        });
        return { archers: archers.filter((u) => !u.dead).length, militia: militia.filter((u) => !u.dead).length };
    };
    const plain = fight(0),
        kite = fight(2);
    check(
        kite.archers > plain.archers || kite.militia < plain.militia,
        `kiting: archers left ${plain.archers} -> ${kite.archers}, swordsmen left ${plain.militia} -> ${kite.militia}`,
    );
}

// 3. A Turtle AI walls in early, with gates, and its economy keeps flowing through them.
{
    const w = world(3, [2, 1]),
        ais = w.active().map((p) => new AI(w, p.id, p.diff));
    style(ais[0], 'turtle');
    // Most villagers working outside the wall at once, checked every 10 s once it is closed.
    let outside = 0;
    const home = w.blds.find((b) => b.owner === 1 && b.type === 'town_center')!;
    run(w, 22 * 60, (t) => {
        for (const a of ais) a.update(1 / 30);
        if (t > 15 * 60 && Math.round(t * 30) % 300 === 0)
            outside = Math.max(
                outside,
                w.units.filter(
                    (v) =>
                        v.owner === 1 &&
                        v.type === 'villager' &&
                        dist(v.x, v.y, home.x, home.y) > 15 * TILE &&
                        (v.order.type === 'gather' || v.order.type === 'return'),
                ).length,
            );
    });
    const mine = w.blds.filter((b) => b.owner === 1);
    const walls = mine.filter((b) => b.def.wall && !b.def.gate && b.built).length,
        gates = mine.filter((b) => b.def.gate && b.built).length;
    const vils = w.units.filter((u) => u.owner === 1 && u.type === 'villager');
    // Sealed: an enemy, for whom the gates stay shut, cannot walk from inside the wall to its own Town Center.
    // Pieces going up count as closed: a foundation only blocks once started, and one may be waiting on builders.
    const m = w.map,
        cx = Math.floor(home.x / TILE),
        cy = Math.floor(home.y / TILE),
        todo = [[cx, cy + 3]],
        seen = new Set([(cy + 3) * m.n + cx]),
        foe = w.blds.find((b) => b.owner === 2 && b.type === 'town_center')!;
    m.who = 2;
    let out = false;
    while (todo.length && !out) {
        const [x, y] = todo.pop()!;
        for (const [dx, dy] of [
            [1, 0],
            [-1, 0],
            [0, 1],
            [0, -1],
        ]) {
            const nx = x + dx,
                ny = y + dy;
            const wall = mine.some((b) => b.def.wall && !b.dead && w.inRect((nx + 0.5) * TILE, (ny + 0.5) * TILE, b));
            if (seen.has(ny * m.n + nx) || !m.free(nx, ny) || wall) continue;
            if (dist((nx + 0.5) * TILE, (ny + 0.5) * TILE, foe.x, foe.y) < 4 * TILE) out = true;
            seen.add(ny * m.n + nx);
            todo.push([nx, ny]);
        }
    }
    m.who = 0;
    check(
        !out && walls >= 10 && gates >= 2,
        `Turtle AI walled in, sealed to enemies: ${walls} walls, ${gates} gates by ${Math.round(w.time / 60)}m`,
    );
    check(
        vils.length >= 25 && outside >= 3,
        `economy flows through the gates: ${vils.length} villagers, up to ${outside} working outside the wall, age ${w.players[1].age}`,
    );
}

// 4. A farmer whose farm runs dry drops off the food, comes back and reseeds it when there is wood.
{
    const w = world(8),
        p = w.players[1],
        tc = w.blds.find((b) => b.owner === 1 && b.type === 'town_center')!;
    const v = w.units.find((u) => u.owner === 1 && u.type === 'villager')!,
        f = w.addBuilding('farm', 1, tc.tx + 5, tc.ty, true);
    f.food = 3;
    p.res.wood = 100;
    w.order(v, { type: 'gather', target: f });
    run(w, 40);
    const nf = w.blds.find((b) => b.type === 'farm' && b.tx === f.tx && b.ty === f.ty && !b.dead);
    check(
        !!nf && nf !== f && p.res.wood === 40 && v.order.target === nf,
        `expired farm reseeded for 60 wood and farmed again (${v.order.type})`,
    );
}

// 4b. FARM_CREW villagers to a farm: more sent to it go on to the nearest farm with room.
{
    const w = world(9),
        tc = w.blds.find((b) => b.owner === 1 && b.type === 'town_center')!;
    const a = w.addBuilding('farm', 1, tc.tx + 5, tc.ty, true),
        b = w.addBuilding('farm', 1, tc.tx + 5, tc.ty + 3, true);
    const vils = Array.from({ length: FARM_CREW + 1 }, () => w.spawn('villager', 1, a.x - 2 * TILE, a.y));
    w.command(vils, a, 1);
    run(w, 10);
    const on = (f: typeof a) => vils.filter((v) => v.order.target === f || v.lastRes === f).length;
    check(
        on(a) === FARM_CREW && on(b) === 1 && w.farmCrew(a).length === FARM_CREW,
        `${vils.length} villagers sent to one farm: ${on(a)} farm it, ${on(b)} moved to the next one`,
    );
    const late = w.spawn('villager', 1, b.x, b.y + 2 * TILE),
        more = w.spawn('villager', 1, b.x, b.y + 2 * TILE);
    w.command([late, more], b, 1);
    run(w, 5);
    check(
        w.farmCrew(b).length === FARM_CREW && w.farmCrew(a).length === FARM_CREW,
        `full farms take nobody else (${w.farmCrew(a).length} and ${w.farmCrew(b).length})`,
    );
}

// A world with nobody in it but what a test spawns, on flat open grass.
const empty = (seed: number, diffs = [1, 1], teams?: number[]) => {
    const w = world(seed, diffs, 'arabia', teams);
    for (const u of [...w.units]) w.kill(u);
    for (const b of [...w.blds]) w.kill(b);
    w.active().forEach((p, i) => {
        const t = w.map.nearestFree(4 + i * 4, w.n - 6, 6)!;
        w.addBuilding('house', p.id, t[0], t[1], true);
    }); // keeps everyone in the game
    w.update(1 / 30);
    w.map.height.fill(0);
    w.revealAll = true; // player 1 is an AI here: let it see what it fights
    return w;
};
const clear = (w: World, x: number, y: number) => {
    const t = w.map.nearestFree(x, y, 6)!;
    return { x: (t[0] + 0.5) * TILE, y: (t[1] + 0.5) * TILE, tx: t[0], ty: t[1] };
};
const research = (w: World, owner: number, ...ids: string[]) => {
    for (const id of ids) {
        w.players[owner].techs.add(id);
        TECHS[id].apply(w.players[owner]);
    }
};

// 5. Trade carts earn more between farther markets, and more again with an ally's.
{
    const earn = (ally: boolean) => {
        const w = empty(21, [1, 1, 1], [1, 1, 2]),
            p = w.players[1];
        const a = clear(w, 30, 48),
            b = clear(w, 62, 48);
        const home = w.addBuilding('market', 1, a.tx, a.ty, true),
            far = w.addBuilding('market', ally ? 2 : 1, b.tx, b.ty, true);
        const cart = w.spawn('trade_cart', 1, home.x, home.y + 3 * TILE);
        w.command([cart], far, 1);
        const g0 = p.res.gold;
        run(w, 180);
        return { gold: p.res.gold - g0, trip: w.tradeValue(1, home, far), order: cart.order.type };
    };
    const own = earn(false),
        ally = earn(true);
    check(
        own.gold > 0 && own.order === 'trade',
        `trade cart between own markets: +${own.gold} gold in 3 minutes (${own.trip} a trip)`,
    );
    check(
        ally.trip > own.trip && ally.gold > own.gold,
        `an ally's market pays more: ${ally.trip} vs ${own.trip} a trip`,
    );

    // Trade Cogs do the same between docks.
    const w = world(30, [1, 1], 'mediterranean'),
        p = w.players[1],
        docks: { x: number; y: number }[] = [];
    for (let k = 0; k < 4000 && docks.length < 2; k++) {
        const tx = Math.floor(w.rand() * (w.n - 6)) + 3,
            ty = Math.floor(w.rand() * (w.n - 6)) + 3;
        if (w.canPlace('dock', tx, ty, 1) && docks.every((d) => Math.hypot(d.x - tx, d.y - ty) > 25)) {
            w.addBuilding('dock', 1, tx, ty, true);
            docks.push({ x: tx, y: ty });
        }
    }
    const [d1, d2] = w.blds.filter((b) => b.type === 'dock');
    const cog = w.spawn('trade_cog', 1, d1.x, d1.y);
    w.command([cog], d2, 1);
    const g0 = p.res.gold;
    run(w, 150);
    check(
        cog.order.type === 'trade' && p.res.gold > g0,
        `trade cog between docks: +${Math.round(p.res.gold - g0)} gold in 150s`,
    );
}

// 6. Economy techs: Supplies, Guilds, Coinage and Banking.
{
    const w = empty(22, [1, 1, 1], [1, 1, 2]),
        p = w.players[1],
        q = w.players[2];
    const m = clear(w, 40, 40);
    w.addBuilding('market', 1, m.tx, m.ty, true);
    const before = unitCost(p, 'militia').food;
    const bk = clear(w, 50, 40);
    const rax = w.addBuilding('barracks', 1, bk.tx, bk.ty, true);
    p.res.food = 60;
    p.res.gold = 20;
    w.train(rax, 'militia');
    research(w, 1, 'supplies');
    check(
        before === 60 && unitCost(p, 'militia').food === 45,
        `Supplies: militia ${before} -> ${unitCost(p, 'militia').food} food`,
    );
    w.cancel(rax, 0);
    check(p.res.food === 60, `cancelling a militia queued before Supplies refunds what was paid: ${p.res.food} food`);
    p.res.wood = 1000;
    p.res.gold = 0;
    p.price.wood = 100;
    w.trade(1, 'wood', false);
    const plain = p.res.gold;
    research(w, 1, 'guilds');
    p.res.gold = 0;
    p.price.wood = 100;
    w.trade(1, 'wood', false);
    check(plain === 70 && p.res.gold === 85, `Guilds: selling 100 wood pays ${plain} -> ${p.res.gold}`);
    const send = () => {
        const f0 = q.res.food;
        p.res.food = 100;
        w.tribute(1, 2, 'food', 100);
        return q.res.food - f0;
    };
    const t0 = send();
    research(w, 1, 'coinage');
    const t1 = send();
    research(w, 1, 'banking');
    const t2 = send();
    check(
        t0 === 70 && t1 === 80 && t2 === 100 && w.tribute(1, 3, 'food', 1) !== '',
        `tribute after fees: ${t0}, Coinage ${t1}, Banking ${t2}; enemies get nothing`,
    );
}

// 6b. Arrows per volley: the Town Center's own, Town Patrol, and 0.7 per garrisoned unit (1 in castles).
{
    const w = empty(24),
        c = clear(w, 40, 40);
    const tc = w.addBuilding('town_center', 1, c.tx, c.ty, true);
    for (let i = 0; i < 3; i++) tc.garrison.push(w.spawn('villager', 1, tc.x, tc.y));
    const plain = w.arrows(tc);
    research(w, 1, 'town_patrol');
    check(
        plain === 3 && w.arrows(tc) === 4,
        `Town Center with 3 inside fires ${plain} arrows, ${w.arrows(tc)} with Town Patrol`,
    );
}

// Building upgrades follow the owner, including when sharing vision with an ally.
{
    const w = empty(24, [1, 1, 1], [1, 1, 2]),
        c = clear(w, 40, 40),
        tc = w.addBuilding('town_center', 2, c.tx, c.ty, true);
    w.revealAll = false;
    const sees = (distance: number) => {
        w.updateFog();
        return w.vis[Math.floor(tc.y / TILE) * w.n + Math.floor(tc.x / TILE) + distance] === 2;
    };
    research(w, 1, 'town_watch');
    check(!sees(11), 'our Town Watch does not upgrade an allied Town Center');
    research(w, 2, 'town_watch');
    check(sees(13) && !sees(14), 'allied Town Watch extends shared sight by four tiles');
    research(w, 2, 'town_patrol');
    check(sees(17) && !sees(18), 'Town Patrol extends shared sight again');
    research(w, 2, 'fletching', 'bodkin_arrow', 'chemistry');
    check(w.arrowAttack(tc) === tc.def.atk! + 3, 'all three arrow upgrades increase building damage');

    const p = w.players[2];
    p.res.food = 500;
    p.res.gold = 100;
    w.train(tc, 'villager', 10);
    check(
        w.research(tc, 'loom') === 'Queue is full' && p.res.gold === 100 && tc.queue.length === 10,
        'research respects the production queue limit without charging gold',
    );
}

{
    const w = empty(25, [1, 1, 1], [1, 1, 2]),
        c = clear(w, 40, 40),
        monk = w.spawn('monk', 1, c.x, c.y),
        ally = w.spawn('villager', 2, c.x + TILE, c.y),
        enemy = w.spawn('villager', 3, c.x, c.y + TILE);
    ally.hp = 5;
    w.command([monk], ally, 1);
    run(w, 0.5);
    check(ally.hp > 5, 'monks heal allied units on command');
    w.give(monk, { type: 'idle' });
    run(w, 2);
    check(ally.hp > 8, 'idle monks also heal allies');
    w.give(enemy, { type: 'move', x: c.x + 200, y: c.y });
    w.give(enemy, { type: 'move', x: c.x, y: c.y }, true);
    w.command([monk], enemy, 1);
    monk.channel = 10;
    w.update(1 / 30);
    check(enemy.owner === 1 && !enemy.queue.length, 'conversion clears orders from the former owner');
}

// 6c. The next tree is the nearest one to walk to, not the nearest in a straight line.
{
    const w = empty(26),
        c = clear(w, 40, 40);
    for (const r of w.res)
        if (r.res === 'wood') {
            r.dead = true;
            w.map.block(r.ty * w.n + r.tx, 0);
        }
    // A stone wall 2 tiles east of the villager, a tree just behind it, and another tree in the open 4 tiles west.
    for (let dy = -6; dy <= 6; dy++) w.addRes(new Resource('stone', c.tx + 2, c.ty + dy));
    const behind = new Resource('tree', c.tx + 3, c.ty),
        open = new Resource('tree', c.tx - 4, c.ty);
    w.addRes(behind);
    w.addRes(open);
    const v = w.spawn('villager', 1, c.x, c.y);
    w.seen[1]?.fill(1); // its side has explored the area
    run(w, 0.2);
    const got = w.nearestRes(v, 'wood', v.x, v.y, 12 * TILE);
    check(
        got === open,
        `next tree is the one in the open (${got === behind ? 'behind the wall' : got === open ? 'open' : 'none'})`,
    );
}

// 6c2. A spot no one can reach (here ringed by stone) is walked up to as near as it gets, without searching the
// whole map for a way in first.
{
    const w = empty(26),
        c = clear(w, 40, 40);
    for (let dy = -3; dy <= 3; dy++)
        for (let dx = -3; dx <= 3; dx++)
            if (Math.max(Math.abs(dx), Math.abs(dy)) === 3) {
                const i = (c.ty + dy) * w.n + c.tx + dx;
                if (w.map.occ[i]) w.map.block(i, 0);
                w.addRes(new Resource('stone', c.tx + dx, c.ty + dy));
            }
    const v = w.spawn('villager', 1, c.x - 10 * TILE, c.y);
    w.order(v, { type: 'move', x: c.x, y: c.y });
    run(w, 8);
    const left = Math.max(Math.abs(v.x - c.x), Math.abs(v.y - c.y)) / TILE;
    check(
        v.order.type === 'idle' && left < 4.5,
        `a villager sent into a closed ring stops at its edge (${left.toFixed(1)} tiles from the middle)`,
    );
}

// 6d. As in AoE2, buildings need others first: a Barracks for the Blacksmith, range and stable, then a
// Blacksmith for the University, and a Market for the Monastery.
{
    const w = empty(27),
        c = clear(w, 40, 40);
    w.players[1].age = 3;
    const chain = [
        ['barracks', ['blacksmith', 'archery_range', 'stable']],
        ['blacksmith', ['university', 'siege_workshop']],
        ['market', ['monastery']],
    ] as const;
    const steps = chain.map(([need, kinds], i) => {
        const before = kinds.map((k) => w.buildReq(1, k));
        w.addBuilding(need, 1, c.tx + i * 5, c.ty, true);
        return kinds.every((k) => w.buildReq(1, k) === '') && before.every((r) => r.startsWith('Requires'));
    });
    check(steps.every(Boolean), `building chains: ${chain.map(([n, k]) => `${n} -> ${k.join(', ')}`).join('; ')}`);
}

// 6e. The AI knows only what it sees, as a human does: enemy units while in sight, buildings once seen
// until it sees them gone, warships it has spotted. Ground it explored before is not watched.
{
    const w = empty(28),
        ai = new AI(w, 1, 1) as unknown as {
            observe(): void;
            target(x: number, y: number, bldOnly?: boolean): unknown;
            fleetSeen: { n: number };
        },
        c = clear(w, 50, 40),
        s = clear(w, 60, 20),
        look = (v: number) => {
            w.seen[1]!.fill(v); // 1: explored but out of sight, 2: in sight
            ai.observe();
        };
    const knight = w.spawn('knight', 2, c.x, c.y);
    look(1);
    const dark = ai.target(c.x, c.y);
    look(2);
    const lit = ai.target(c.x, c.y);
    w.kill(knight);
    const tower = w.addBuilding('tower', 2, c.tx + 3, c.ty, true);
    look(1);
    const unseen = ai.target(c.x, c.y, true);
    look(2);
    const seen = ai.target(c.x, c.y, true);
    w.kill(tower);
    look(1);
    const remembered = ai.target(c.x, c.y, true);
    look(2);
    const forgotten = ai.target(c.x, c.y, true);
    w.spawn('galley', 2, s.x, s.y);
    look(1);
    const ships = ai.fleetSeen.n;
    check(
        dark === null && lit === knight,
        'the AI does not see enemy units in ground it explored before, only those in sight',
    );
    check(
        unseen !== tower && seen === tower && remembered === tower && forgotten !== tower,
        'the AI targets only buildings it has seen, and keeps them in mind until it sees they are gone',
    );
    check(ships === 0, `the AI does not count warships it has not seen (${ships})`);
}

// 6f. A player who loses their only Town Center can always build a new one, even in the Dark Age.
{
    const w = world(29, [1, 1]),
        p = w.players[1],
        tc = w.blds.find((b) => b.owner === 1 && b.type === 'town_center')!;
    const before = w.buildReq(1, 'town_center');
    w.kill(tc);
    w.update(1 / 30);
    const after = w.buildReq(1, 'town_center');
    p.res.wood = p.res.stone = 0;
    const broke = w.place(1, 'town_center', tc.tx, tc.ty, []);
    Object.assign(p.res, { wood: 1000, stone: 1000 });
    const built = w.place(1, 'town_center', tc.tx, tc.ty, []);
    check(
        p.age === 0 &&
            before.startsWith('Requires') &&
            after === '' &&
            typeof broke === 'string' &&
            broke.startsWith('Not enough') &&
            built instanceof Building,
        `a lost Town Center can be rebuilt in the Dark Age (${after || 'allowed'}; without resources: ${broke})`,
    );
}

// 6g. As in AoE2, a foundation can be walked over until building starts; then it blocks and units on it step
// aside. A gate is two tiles long and turns to run along the wall it is put in.
{
    const w = empty(30),
        m = w.map,
        c = clear(w, 40, 40);
    w.players[1].res.wood = 1000;
    const house = w.place(1, 'house', c.tx, c.ty, []) as Building;
    const walker = w.spawn('militia', 2, (c.tx + 0.5) * TILE, (c.ty + 0.5) * TILE);
    const open = m.free(c.tx, c.ty);
    const vil = w.spawn('villager', 1, (c.tx - 1) * TILE, (c.ty + 0.5) * TILE);
    w.order(vil, { type: 'build', target: house });
    run(w, 3);
    const shut = !m.free(c.tx, c.ty) && house.solid && !w.inRect(walker.x, walker.y, house);
    check(open && shut, `a foundation is walkable until building starts, then blocks (${open}, ${shut})`);

    const g = clear(w, 60, 40);
    for (let y = g.ty - 3; y <= g.ty + 4; y++) w.addBuilding('palisade', 1, g.tx, y, true);
    const vert = w.gateVert(g.tx, g.ty, 1);
    const gate = w.place(1, 'palisade_gate', g.tx, g.ty, [], vert) as Building;
    gate.progress = 0.99;
    const v2 = w.spawn('villager', 1, (g.tx - 1) * TILE, (g.ty + 1) * TILE);
    w.order(v2, { type: 'build', target: gate });
    run(w, 3);
    m.who = 2;
    const enemy = !m.free(g.tx, g.ty) && !m.free(g.tx, g.ty + 1);
    m.who = 1;
    const friend = m.free(g.tx, g.ty) && m.free(g.tx, g.ty + 1);
    m.who = 0;
    check(
        vert && gate.built && gate.w === 1 && gate.h === 2 && enemy && friend,
        `a gate on a north-south wall runs along it, two tiles long, open to its side only (${gate.w}x${gate.h})`,
    );
}

// 6h. The AI claims ancient ruins it finds near its units, and allied AIs go for one victim together.
{
    const w = world(31, [1, 1]),
        ais = w.active().map((p) => new AI(w, p.id, p.diff));
    const tc = w.blds.find((b) => b.owner === 1 && b.type === 'town_center')!,
        c = clear(w, tc.tx + 10, tc.ty + 2),
        ruin = new Resource('ruins', c.tx, c.ty);
    w.addRes(ruin);
    w.seen[1]?.fill(1);
    const gold = w.players[1].res.gold;
    run(w, 60, () => ais.forEach((a) => a.update(1 / 30)));
    check(ruin.dead && w.players[1].res.gold >= gold + 100, `the AI claims ruins near its base (${ruin.dead})`);

    const t = world(32, [1, 1, 1, 1], 'arabia', [1, 1, 2, 2]),
        team = t.active().map((p) => new AI(t, p.id, p.diff) as unknown as { plan(): void; foe: number });
    team[0].plan();
    team[1].plan();
    check(
        team[0].foe > 2 && team[1].foe === team[0].foe,
        `allied AIs pick one victim together (P${team[0].foe}, P${team[1].foe})`,
    );
}

// 6i. A gate goes over its owner's wall: foundations not yet started make way at once and are paid back,
// standing wall stays shut until the gate is going up. Enemies on it then are pushed out, friends may stay.
{
    const w = empty(33),
        m = w.map,
        p = w.players[1],
        c = clear(w, 50, 50);
    p.res.wood = 1000;
    for (let y = c.ty - 3; y <= c.ty + 4; y++) w.place(1, 'palisade', c.tx, y, []);
    const wood = p.res.wood;
    const g1 = w.place(1, 'palisade_gate', c.tx, c.ty, [], true);
    const onFoundations = g1 instanceof Building && p.res.wood === wood - 30 + 2 * 2;
    const d = clear(w, 70, 50);
    for (let y = d.ty - 3; y <= d.ty + 4; y++) w.addBuilding('palisade', 1, d.tx, y, true);
    const g2 = w.place(1, 'palisade_gate', d.tx, d.ty, [], true) as Building;
    m.who = 2;
    const shutBefore = !m.free(d.tx, d.ty) && !m.free(d.tx, d.ty + 1);
    m.who = 0;
    const foe = w.spawn('militia', 2, (d.tx + 0.5) * TILE, (d.ty + 0.5) * TILE),
        friend = w.spawn('villager', 1, (d.tx + 0.5) * TILE, (d.ty + 1.5) * TILE);
    const vil = w.spawn('villager', 1, (d.tx - 1) * TILE, (d.ty + 1) * TILE);
    w.order(vil, { type: 'build', target: g2 });
    run(w, 2);
    check(
        onFoundations && shutBefore && g2.solid && !w.inRect(foe.x, foe.y, g2) && w.inRect(friend.x, friend.y, g2),
        `gates over walls: on foundations ${onFoundations}, shut until started ${shutBefore}, enemy pushed out ${!w.inRect(foe.x, foe.y, g2)}, friend stays ${w.inRect(friend.x, friend.y, g2)}`,
    );
}

// 6j. As in AoE2, a foundation not yet started does not keep a player in the game: losing everything else
// ends it, on to the achievements.
{
    const w = world(34, [1, 1]),
        c = clear(w, 30, 30);
    for (const u of w.units.filter((u) => u.owner === 1)) w.kill(u);
    for (const b of w.blds.filter((b) => b.owner === 1)) w.kill(b);
    w.addBuilding('house', 1, c.tx, c.ty);
    run(w, 2);
    check(w.players[1].defeated && w.over && !w.won, `only a foundation left: defeated, game over (${w.over})`);
}

// 6k. AI bases keep up as they grow: a new lumber camp goes up where the woodcutters have walked off to, and
// a building put up past the wall line moves the line out around it.
{
    const w = world(3, [1, 1]),
        ai = new AI(w, 1, 1) as unknown as {
            extendCamps(v: unknown[]): void;
            walls(v: unknown[], b: Building[], spare: () => boolean): void;
            wallPlan(b: Building[]): { box: number[] };
            wall: { box: number[]; old?: number[]; t?: number } | null;
            home: { x: number; y: number };
        },
        p = w.players[1];
    p.res.wood = p.res.food = p.res.stone = 2000;
    const h = ai.home,
        trees = w.res
            .filter((r) => r.res === 'wood' && !r.loose && dist(r.x, r.y, h.x, h.y) > 14 * TILE)
            .sort((a, b) => dist(a.x, a.y, h.x, h.y) - dist(b.x, b.y, h.x, h.y))
            .slice(0, 3);
    const cutters = trees.map((t) => {
        const u = w.spawn('villager', 1, t.x, t.y + TILE);
        u.order = { type: 'gather', target: t };
        return u;
    });
    ai.extendCamps(cutters);
    const camp = w.blds.find((b) => b.owner === 1 && b.type === 'lumber_camp');
    const near = !!camp && dist(camp.x, camp.y, trees[0].x, trees[0].y) < 8 * TILE;

    style(ai as unknown as AI, 'turtle');
    const mine = () => w.blds.filter((b) => b.owner === 1 && !b.dead);
    ai.wall = ai.wallPlan(mine());
    // A smaller line from earlier, 12 tiles out, and a Barracks put up just past it.
    const cx = Math.floor(h.x / TILE),
        cy = Math.floor(h.y / TILE);
    ai.wall.box = [cx - 12, cy - 12, cx + 12, cy + 12];
    const before = ai.wall.box.join(),
        cand: [number, number][] = [];
    for (let y = cy - 15; y <= cy + 13; y++)
        for (let x = cx - 15; x <= cx + 13; x++)
            if (
                (x <= cx - 12 || y <= cy - 12 || x + 2 >= cx + 12 || y + 2 >= cy + 12) &&
                w.canPlace('barracks', x, y, 1)
            )
                cand.push([x, y]);
    const [bx, by] = cand.sort(
        (a, b) => dist(a[0] * TILE, a[1] * TILE, h.x, h.y) - dist(b[0] * TILE, b[1] * TILE, h.x, h.y),
    )[0];
    const rax = w.addBuilding('barracks', 1, bx, by, true);
    ai.wall.t = -100;
    const vils = Array.from({ length: 16 }, () => w.spawn('villager', 1, h.x, h.y + 3 * TILE));
    ai.walls(vils, mine(), () => true);
    const box = ai.wall.box;
    check(
        near &&
            rax.tx > box[0] &&
            rax.ty > box[1] &&
            rax.tx + rax.w - 1 < box[2] &&
            rax.ty + rax.h - 1 < box[3] &&
            !!ai.wall.old,
        `AI base grows: camp by the far woodcutters ${near}, wall line moved out around a new Barracks (${before} -> ${box.join()})`,
    );
}

// 6l. The AI repairs what is damaged, its Town Center first.
{
    const w = world(5, [1, 1]),
        ais = w.active().map((p) => new AI(w, p.id, p.diff));
    run(w, 60, () => ais.forEach((a) => a.update(1 / 30)));
    const tc = w.blds.find((b) => b.owner === 1 && b.type === 'town_center')!,
        house = w.blds.find((b) => b.owner === 1 && b.type === 'house' && b.built)!;
    tc.hp = w.bMax(tc) * 0.4;
    house.hp = w.bMax(house) * 0.5;
    // A mining camp far out, with a miner at it, is looked after too.
    const far = clear(w, Math.floor(tc.x / TILE) + (tc.x < w.n * 16 ? 34 : -34), Math.floor(tc.y / TILE)),
        camp = w.addBuilding('mining_camp', 1, far.tx, far.ty, true),
        miner = w.spawn('villager', 1, camp.x, camp.y + 2 * TILE);
    camp.hp = w.bMax(camp) * 0.5;
    for (const u of [...w.units]) if (u.owner === WILD && dist(u.x, u.y, camp.x, camp.y) < 16 * TILE) w.kill(u); // repair, not hunting
    let first = '';
    run(w, 40, () => {
        ais.forEach((a) => a.update(1 / 30));
        first ||= w.units.some((u) => u.owner === 1 && u.order.target === tc)
            ? 'town_center'
            : w.units.some((u) => u.owner === 1 && u.order.target === house)
              ? 'house'
              : '';
    });
    check(
        first === 'town_center' &&
            tc.hp > w.bMax(tc) * 0.8 &&
            house.hp > w.bMax(house) * 0.8 &&
            camp.hp > w.bMax(camp) * 0.8 &&
            !miner.dead,
        `the AI repairs, its Town Center first (${first}): TC ${Math.round((tc.hp / w.bMax(tc)) * 100)}%, house ${Math.round((house.hp / w.bMax(house)) * 100)}%, far mining camp ${Math.round((camp.hp / w.bMax(camp)) * 100)}%`,
    );
}

// 6o. A crowd on one berry bush stands still while it picks: no endless jostling.
{
    const w = empty(43),
        a = clear(w, 40, 40),
        bush = new Resource('berry', a.tx + 4, a.ty);
    bush.amount = 5000;
    w.addRes(bush);
    w.addBuilding('mill', 1, a.tx + 7, a.ty - 1, true);
    const crew = Array.from({ length: 12 }, (_, i) => w.spawn('villager', 1, a.x + (i % 4) * 12, a.y + (i >> 2) * 12));
    w.command(crew, bush, 1);
    let drift = 0;
    const was = crew.map((v) => ({ x: v.x, y: v.y, still: false }));
    run(w, 40, (t) =>
        crew.forEach((v, k) => {
            const still = !v.moving && v.order.type === 'gather';
            if (t > 10 && still && was[k].still) drift += Math.hypot(v.x - was[k].x, v.y - was[k].y);
            was[k] = { x: v.x, y: v.y, still };
        }),
    );
    const per = drift / crew.length / 30;
    check(per < 1.5, `12 villagers at one bush drift ${per.toFixed(2)} px/s each while picking`);
}

// 6n. Islands: an AI with no room for more towns at home ships settlers to another island and founds one there.
{
    const w = world(5, [2, 0], 'islands');
    w.revealAll = true;
    const p = w.players[1],
        ai = new AI(w, 1, 2);
    style(ai, 'rush'); // a rusher wants no second town at home: any new town is a colony
    p.age = 2;
    p.res.food = p.res.wood = p.res.gold = p.res.stone = 4000;
    const tc = w.blds.find((b) => b.owner === 1 && b.type === 'town_center')!,
        isle = w.map.compAt(tc.x, tc.y + 3 * TILE);
    for (let i = 0; i < 30; i++) w.spawn('villager', 1, tc.x + ((i % 6) - 3) * 12, tc.y + 3 * TILE + (i / 6) * 12);
    const dock = (ai as unknown as { spot(...a: unknown[]): [number, number] | null }).spot(
        'dock',
        tc.x,
        tc.y,
        3,
        25,
        0,
        isle,
    )!;
    w.addBuilding('dock', 1, dock[0], dock[1], true);
    const abroad = () =>
        w.blds.find((b) => b.owner === 1 && b.type === 'town_center' && w.map.compAt(b.x, b.y + 3 * TILE) !== isle);
    for (let i = 0; i < 480 * 30; i++) {
        // On past the end of the game (the rusher may beat the idle player 2 first): this is about settling.
        ai.update(1 / 30);
        w.update(1 / 30);
        p.res.wood = Math.max(p.res.wood, 1000);
    }
    const t = abroad(),
        there = t ? w.units.filter((u) => u.owner === 1 && u.type === 'villager' && w.reaches(u, t)).length : 0;
    check(
        !!t && there >= 3,
        `settlers found a Town Center on another island (${t ? (t.built ? 'built' : 'going up') : 'none'}, ${there} villagers there)`,
    );
}

// 6m. Engine rules: research raises current hit points with the maximum, both farmers move on to a reseeded
// farm, a team bonus counts once per civilization, and a spot that cannot be reached ends the move.
{
    const w = empty(41),
        p = w.players[1],
        a = clear(w, 40, 40);
    const tc = w.addBuilding('town_center', 1, a.tx, a.ty, true),
        house = w.addBuilding('house', 1, a.tx + 6, a.ty, true);
    house.hp = w.bMax(house) / 2;
    const hurt = w.bMax(house) - house.hp;
    p.res.food = p.res.wood = p.res.gold = p.res.stone = 5000;
    p.age = 2;
    const uni = w.addBuilding('university', 1, a.tx, a.ty - 5, true);
    w.research(uni, 'masonry');
    run(w, 90);
    check(
        p.techs.has('masonry') && tc.hp === w.bMax(tc) && Math.abs(w.bMax(house) - house.hp - hurt) < 1,
        `Masonry: a whole Town Center stays whole (${Math.round(tc.hp)}/${w.bMax(tc)}), a damaged house gains as much (${Math.round(house.hp)}/${w.bMax(house)}, ${house.dead ? 'dead' : 'standing'}, was ${hurt} short)`,
    );

    const f = w.addBuilding('farm', 1, a.tx, a.ty + 6, true);
    f.food = 0.5;
    const crew = [0, 1].map(() => w.spawn('villager', 1, f.x, f.y));
    for (const v of crew) w.order(v, { type: 'gather', target: f });
    run(w, 20);
    const nf = w.blds.find((b) => b.type === 'farm' && !b.dead);
    check(
        !!nf && nf !== f && crew.every((v) => v.order.target === nf),
        `both farmers move on to the reseeded farm (${crew.map((v) => v.order.type).join(', ')})`,
    );

    const t2 = world(42, [1, 1, 1], 'arabia', [1, 1, 2]);
    t2.players[1].civ = t2.players[2].civ = 'teutons';
    const teams = new World({
        ...t2.cfg,
        slots: t2.cfg.slots.map((s, i) => ({ ...s, civ: i < 2 ? 'teutons' : 'franks' })),
    });
    check(
        teams.players[1].faith === teams.players[3].faith + 0.5,
        `two Teutons on a team: their team bonus counts once (faith ${teams.players[1].faith} vs ${teams.players[3].faith})`,
    );

    const u = w.spawn('villager', 1, a.x - 4 * TILE, a.y + 3 * TILE);
    w.order(u, { type: 'move', x: tc.x, y: tc.y }); // the middle of a building
    run(w, 30);
    check(u.order.type === 'idle' && !u.moving, `a spot that cannot be reached ends the move (${u.order.type})`);
}

// 7. High ground: +25% damage down the hill, -25% up it.
{
    const w = empty(23),
        a = clear(w, 40, 40),
        b = clear(w, 43, 40);
    const top = w.spawn('archer', 1, a.x, a.y),
        low = w.spawn('archer', 2, b.x, b.y);
    const flat = w.dmg(top, low);
    for (let y = 0; y < w.n; y++) for (let x = 0; x < 42; x++) w.map.height[y * w.n + x] = 0.6;
    check(
        w.dmg(top, low) === flat * 1.25 && w.dmg(low, top) === flat * 0.75,
        `hill damage: flat ${flat}, downhill ${w.dmg(top, low)}, uphill ${w.dmg(low, top)}`,
    );
}

// 8. Gaia: a boar fights back but falls, deer run from riders, ruins pay the first finder.
{
    const w = empty(24),
        p = w.players[1],
        a = clear(w, 40, 40);
    const boar = new Resource('boar', a.tx + 3, a.ty);
    w.addRes(boar);
    const vils = [0, 1].map((i) => w.spawn('villager', 1, a.x, a.y + i * 12));
    for (const v of vils) w.order(v, { type: 'gather', target: boar });
    const hp0 = vils.map((v) => v.hp).reduce((x, y) => x + y);
    run(w, 30);
    const hurt =
        hp0 -
        vils
            .filter((v) => !v.dead)
            .map((v) => v.hp)
            .reduce((x, y) => x + y, 0);
    check(
        !boar.alive && hurt > 0 && vils.every((v) => !v.dead) && boar.amount < 340,
        `boar brought down by two villagers, who lost ${hurt} HP and are butchering it`,
    );

    // Four hunters: the boar keeps to the one that hurt it first, so it holds still and they bring it down
    // quickly, instead of it darting between them all.
    {
        const w2 = empty(26),
            b = clear(w2, 40, 40),
            boar2 = new Resource('boar', b.tx + 3, b.ty);
        w2.addRes(boar2);
        const hunters = [0, 1, 2, 3].map((i) => w2.spawn('villager', 1, b.x, b.y + i * 10));
        for (const v of hunters) w2.order(v, { type: 'gather', target: boar2 });
        let turns = 0,
            foe: unknown = null,
            down = 0;
        run(w2, 20, (t) => {
            if (boar2.foe && boar2.foe !== foe) turns++;
            foe = boar2.foe;
            if (!down && !boar2.alive) down = t;
        });
        check(
            down > 0 && down < 14 && turns <= 2,
            `four hunters bring a boar down in ${down.toFixed(1)}s, the boar turning on ${turns} of them`,
        );
    }

    // One hunter alone runs the boar back to the Town Center, whose arrows bring it down.
    {
        const w2 = empty(31),
            c = clear(w2, 30, 30),
            tc = w2.addBuilding('town_center', 1, c.tx, c.ty, true);
        const bt = clear(w2, c.tx + 15, c.ty + 2),
            b2 = new Resource('boar', bt.tx, bt.ty);
        w2.addRes(b2);
        const hunter = w2.spawn('villager', 1, bt.x - 40, bt.y),
            d0 = dist(b2.x, b2.y, tc.x, tc.y);
        w2.order(hunter, { type: 'gather', target: b2 });
        let lured = false;
        run(w2, 60, () => {
            lured ||= b2.alive && w2.proj.some((q) => q.target === b2);
        });
        const d1 = dist(b2.x, b2.y, tc.x, tc.y);
        check(
            lured && !b2.alive && !hunter.dead && d1 < d0 - TILE,
            `lone hunter lured the boar from ${(d0 / TILE).toFixed(1)} to ${(d1 / TILE).toFixed(1)} tiles from the Town Center, arrows helped, hunter alive with ${Math.round(hunter.hp)} HP`,
        );
    }

    const d = clear(w, 60, 60),
        deer = new Resource('deer', d.tx, d.ty);
    w.addRes(deer);
    const rider = w.spawn('scout', 1, d.x - 2 * TILE, d.y);
    w.order(rider, { type: 'move', x: d.x + 3 * TILE, y: d.y });
    run(w, 4);
    check(
        deer.x > d.x + TILE && deer.tx > d.tx,
        `deer pushed ${((deer.x - d.x) / TILE).toFixed(1)} tiles by a rider, and grazes there`,
    );

    // Soldiers hunt: a right-click on game attacks it, and the meat stays for villagers.
    const k = clear(w, 80, 40),
        boar2 = new Resource('boar', k.tx, k.ty);
    w.addRes(boar2);
    const men = [w.spawn('militia', 1, k.x - 3 * TILE, k.y), w.spawn('archer', 1, k.x, k.y - 4 * TILE)];
    w.command(men, boar2, 1);
    const hunted = men.every((m) => m.order.type === 'attack');
    run(w, 20);
    const dk = clear(w, 80, 48),
        deer2 = new Resource('deer', dk.tx, dk.ty);
    w.addRes(deer2);
    w.command([men[1]], deer2, 1);
    run(w, 6);
    check(
        hunted &&
            !boar2.alive &&
            !boar2.dead &&
            boar2.amount > 300 &&
            !deer2.alive &&
            men.every((m) => !m.dead && m.order.type === 'idle'),
        `soldiers ordered onto a boar fight it down (${Math.round(boar2.amount)} food left), an archer drops a deer`,
    );

    const r = clear(w, 30, 70),
        ruins = new Resource('ruins', r.tx, r.ty);
    w.addRes(ruins);
    const g0 = p.res.gold,
        s = w.spawn('scout', 1, r.x - 4 * TILE, r.y);
    w.order(s, { type: 'move', x: r.x - TILE, y: r.y });
    run(w, 6);
    check(ruins.dead && p.res.gold === g0 + 100, `ruins found: +${p.res.gold - g0} gold`);
    const gen = world(25, [1, 1, 1, 1]);
    check(
        gen.res.filter((x) => x.type === 'boar').length >= 4 &&
            gen.res.some((x) => x.type === 'ruins') &&
            gen.map.height.some((h) => h > 0.3),
        `maps have boar (${gen.res.filter((x) => x.type === 'boar').length}), ruins (${gen.res.filter((x) => x.type === 'ruins').length}) and hills`,
    );
}

// 9. The AI starts blind: its scout finds hunt and the enemy before it can attack.
{
    const w = world(26, [1, 1]),
        ais = w.active().map((p) => new AI(w, p.id, p.diff));
    style(ais[0], 'boom'); // a Rusher stops at fewer villagers
    const etc = w.blds.find((b) => b.owner === 2 && b.type === 'town_center')!;
    const blind = !w.known(1, etc.x, etc.y);
    let found = 0;
    run(w, 8 * 60, (t) => {
        for (const a of ais) a.update(1 / 30);
        if (!found && w.known(1, etc.x, etc.y)) found = t;
    });
    const vils = w.units.filter((u) => u.owner === 1 && u.type === 'villager').length;
    check(blind && found > 0, `AI starts without knowing the enemy base, its scout finds it at ${Math.round(found)}s`);
    check(vils >= 20, `the AI economy runs on what it explored: ${vils} villagers at 8m`);
}

// 10. Allies: idle troops answer a teammate's alarm, and attacks share one target.
{
    const w = world(27, [1, 1, 1], 'arabia', [1, 1, 2]),
        ais = w.active().map((p) => new AI(w, p.id, p.diff));
    const tc2 = w.blds.find((b) => b.owner === 2 && b.type === 'town_center')!,
        tc1 = w.blds.find((b) => b.owner === 1 && b.type === 'town_center')!;
    const help = Array.from({ length: 4 }, (_, i) => {
        const t = clear(w, tc1.tx + 2 + i, tc1.ty + 6);
        return w.spawn('militia', 1, t.x, t.y);
    });
    const t = clear(w, tc2.tx + 2, tc2.ty + 7);
    for (let i = 0; i < 5; i++) w.spawn('knight', 3, t.x + i * 8, t.y);
    let came = 0;
    run(w, 60, () => {
        for (const a of ais) a.update(1 / 30);
        came = Math.max(came, help.filter((u) => !u.dead && dist(u.x, u.y, tc2.x, tc2.y) < 14 * TILE).length);
    });
    check(!!w.alarms[1] && came >= 2, `ally under attack: alarm raised, ${came} of 4 idle militia came to help`);

    const w2 = world(28, [1, 1, 1], 'arabia', [1, 1, 2]),
        b = w2.blds.find((x) => x.owner === 3 && x.type === 'town_center')!;
    w2.plans[1] = { target: b, t: w2.time };
    const ai = new AI(w2, 2, 1) as unknown as { attacking: boolean; military(a: unknown[], v: unknown[]): void };
    const army = Array.from({ length: 6 }, (_, i) => {
        const p = clear(w2, 20 + i, 20);
        return w2.spawn('militia', 2, p.x, p.y);
    });
    w2.time = 600;
    w2.plans[1].t = 600;
    ai.military(army, []);
    check(
        ai.attacking && army.every((u) => u.order.type === 'move' && dist(u.order.x!, u.order.y!, b.x, b.y) < 4 * TILE),
        "an ally's fresh attack pulls a smaller army onto the same target",
    );
}

// 10b. An enemy about to win by Wonder or relics: every army, however small and whatever the plan, goes for
// the Wonder, or for the monastery holding the relics.
{
    for (const kind of ['wonder', 'relics'] as const) {
        const w = world(29, [1, 1]);
        w.cfg.victory = 'standard'; // where a Wonder or relics can win
        const tc2 = w.blds.find((b) => b.owner === 2 && b.type === 'town_center')!,
            at = clear(w, tc2.tx + 6, tc2.ty + 6);
        const doom = w.addBuilding(kind === 'wonder' ? 'wonder' : 'monastery', 2, at.tx, at.ty, true);
        if (kind === 'relics') {
            doom.relics = w.relicTotal = 1;
            w.relicOwner = 2;
            w.relicT = 1;
        }
        const ai = new AI(w, 1, 1) as unknown as { attacking: boolean; military(a: unknown[], v: unknown[]): void };
        const army = Array.from({ length: 2 }, (_, i) => {
            const p = clear(w, 20 + i, 20);
            return w.spawn('militia', 1, p.x, p.y);
        });
        ai.military(army, []);
        check(
            ai.attacking && army.every((u) => u.order.type === 'attack' && u.order.target === doom),
            `an enemy ${kind === 'wonder' ? 'Wonder' : 'relic victory'} sends the whole army at it at once`,
        );
    }
}

// 11. Targeting: shots go to the wounded, mangonels into crowds, monks after knights.
{
    const w = empty(29, [2, 1]),
        ai = new AI(w, 1, 2) as unknown as { micro(): void };
    const a = clear(w, 40, 40);
    const archer = w.spawn('archer', 1, a.x, a.y);
    const fresh = w.spawn('militia', 2, a.x + 3 * TILE, a.y),
        weak = w.spawn('militia', 2, a.x + 3 * TILE, a.y + 20);
    weak.hp = 8;
    w.order(archer, { type: 'attack', target: fresh });
    w.update(1 / 30);
    ai.micro();
    check(archer.order.target === weak, 'archer switches to the wounded swordsman in range');

    const m = clear(w, 40, 70),
        mango = w.spawn('mangonel', 1, m.x, m.y);
    const lone = w.spawn('militia', 2, m.x + 5 * TILE, m.y - 3 * TILE);
    const pack = Array.from({ length: 5 }, (_, i) =>
        w.spawn('archer', 2, m.x + 6 * TILE + (i % 3) * 10, m.y + 2 * TILE + Math.floor(i / 3) * 10),
    );
    w.order(mango, { type: 'attack', target: lone });
    w.update(1 / 30);
    ai.micro();
    check(pack.includes(mango.order.target as never), 'mangonel aims at the pack of archers, not the lone swordsman');

    const k = clear(w, 70, 40),
        monk = w.spawn('monk', 1, k.x, k.y);
    w.spawn('militia', 2, k.x + 3 * TILE, k.y);
    const knight = w.spawn('knight', 2, k.x + 5 * TILE, k.y);
    w.seen[1]?.fill(2); // its side sees the area
    w.update(1 / 30);
    ai.micro();
    check(
        monk.order.type === 'convert' && monk.order.target === knight,
        'monk goes for the knight rather than the swordsman',
    );
}

{
    // Map looks: most maps take one of the three from the seed, a few always have their own.
    const looks = new Set(Array.from({ length: 30 }, (_, seed) => biomeFor('arabia', seed)));
    check(looks.size === 3, `Arabia cycles through all three looks (${[...looks]})`);
    check(
        biomeFor('oasis', 1) === 'desert' &&
            biomeFor('tundra', 1) === 'snow' &&
            biomeFor('low_countries', 2) === 'grass',
        'Oasis is always desert, Tundra always snow, a real map its own look',
    );
    // Real maps: every start on land, all on one landmass, with water from the real coast around.
    for (const map of Object.keys(REAL_AREAS))
        for (const players of [2, 8]) {
            const w = new World({
                seed: 7,
                map,
                size: 256, // as setup sizes them
                slots: Array.from({ length: players }, (_, i) => ({
                    human: false,
                    civ: 'franks',
                    color: i,
                    team: 0,
                    diff: 1,
                    name: `P${i + 1}`,
                })),
                resources: 0,
                startAge: 0,
                reveal: 'normal',
                popLimit: 200,
                victory: 'conquest',
            });
            const tcs = w.blds.filter((b) => b.type === 'town_center'),
                comps = new Set(tcs.map((b) => w.map.comp[(b.ty + 1) * w.n + b.tx + 1])),
                wet = w.map.terr.filter((t) => t === T.WATER).length / w.map.terr.length,
                sea = realWater(map, w.n),
                bridged = sea.filter((v, i) => v === 1 && w.map.terr[i] === T.SHALLOW).length;
            const gap = Math.min(
                ...tcs.flatMap((a, i) => tcs.slice(i + 1).map((b) => Math.hypot(a.tx - b.tx, a.ty - b.ty))),
            );
            if (
                !(
                    tcs.length === players &&
                    (comps.size === 1 || REAL_AREAS[map].isles) &&
                    !comps.has(0) &&
                    wet > 0.05 &&
                    gap > (players > 2 ? 20 : 40) &&
                    !bridged
                )
            )
                check(
                    false,
                    `${map} with ${players} players: ${tcs.length} towns, landmasses ${[...comps]}, water ${wet.toFixed(2)}, closest ${gap.toFixed(0)}, fords across the sea ${bridged}`,
                );
        }
    check(
        true,
        'real maps put starts on one landmass (or large isles), spread out, real coast around, no fords across the sea',
    );
}

if (failed) process.exit(1);
