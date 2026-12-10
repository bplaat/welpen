/*
 * Copyright (c) 2026 Bastiaan van der Plaat
 *
 * SPDX-License-Identifier: MIT
 */

// Headless checks of AI, battle and economy behavior: npm run test:ai
import { AI, Style } from '../src/ai';
import { FARM_CREW, TECHS, TILE, unitCost } from '../src/defs';
import { Resource } from '../src/entities';
import { World } from '../src/world';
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
    const walls = mine.filter((b) => b.type === 'palisade' && b.built).length,
        gates = mine.filter((b) => b.type === 'palisade_gate' && b.built).length;
    const vils = w.units.filter((u) => u.owner === 1 && u.type === 'villager');
    check(
        walls >= 30 && gates >= 2,
        `Turtle AI walled in: ${walls} palisades, ${gates} gates by ${Math.round(w.time / 60)}m`,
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

// 6c. The next tree is the nearest one to walk to, not the nearest in a straight line.
{
    const w = empty(26),
        c = clear(w, 40, 40);
    for (const r of w.res)
        if (r.res === 'wood') {
            r.dead = true;
            w.map.occ[r.ty * w.n + r.tx] = 0;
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
    w.seen[1]?.fill(1);
    w.update(1 / 30);
    ai.micro();
    check(
        monk.order.type === 'convert' && monk.order.target === knight,
        'monk goes for the knight rather than the swordsman',
    );
}

if (failed) process.exit(1);
