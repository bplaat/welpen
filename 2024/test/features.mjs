/*
 * Copyright (c) 2026 Bastiaan van der Plaat
 *
 * SPDX-License-Identifier: MIT
 */

// Browser user test for gates, trebuchets, rally onto resources and the Rivers/Baltic maps:
// node test/features.mjs <chromium|firefox> <outdir>
import { launch } from './browser.mjs';
const kind = process.argv[2],
    out = process.argv[3];
const { page, log, ff, screen, done } = await launch(kind);
await page.waitForTimeout(500);
for (const m of ['rivers', 'baltic']) {
    await page.selectOption('#o-map', m);
    await page.waitForTimeout(400);
    await page.locator('#preview').screenshot({ path: `${out}/pv-${m}.png` });
}
await page.selectOption('#o-map', 'arabia');
await page.selectOption('[data-s="1"] [data-f="type"]', '0');
await page.selectOption('#o-startAge', '3');
await page.selectOption('#o-resources', '2');
await page.selectOption('#o-reveal', 'explored'); // room to find a clear line for the test wall
await page.evaluate(
    (s) => {
        window.game.setup.seed = s;
    },
    Number(process.env.SEED ?? 1234),
);
await page.click('#start');
await page.waitForTimeout(500);

// Gates: drag a palisade line east of the Town Center, then place a gate on it with the build menu.
const wall = await page.evaluate(() => {
    const g = window.game,
        w = g.w,
        tc = w.blds.find((b) => b.owner === 1 && b.type === 'town_center');
    // A vertical line 8 tiles right of the TC that is clear of obstacles.
    for (const dx of [7, -4, 8, -5, 9, -6, 10, -7, 11, 12, 13, 14]) {
        const x = tc.tx + dx,
            ys = [];
        for (let y = tc.ty - 5; y <= tc.ty + 8; y++) ys.push(y);
        if (x > 4 && x < w.n - 5 && ys.every((y) => w.canPlace('palisade', x, y, 1))) {
            g.select(
                w.units.filter((u) => u.owner === 1 && u.type === 'villager'),
                false,
            );
            g.centerOn((x + 0.5) * 32, (tc.ty + 1.5) * 32);
            return { x, y0: tc.ty - 5, y1: tc.ty + 8, mid: tc.ty + 1 };
        }
    }
    return null;
});
log('wall line', JSON.stringify(wall));
await page.waitForTimeout(200);
await page.keyboard.press('q');
await page.waitForTimeout(300);
await page.keyboard.press('y'); // nothing bound: make sure stray keys do no harm
await page.click('#cmds [data-i="5"]'); // Palisade Wall
let a = await screen((wall.x + 0.5) * 32, (wall.y0 + 0.5) * 32),
    b = await screen((wall.x + 0.5) * 32, (wall.y1 + 0.5) * 32);
await page.mouse.move(a.x, a.y);
await page.mouse.down();
await page.mouse.move(b.x, b.y, { steps: 6 });
await page.mouse.up();
await ff(60);
const walls = await page.evaluate(
    () => window.game.w.blds.filter((b) => b.owner === 1 && b.type === 'palisade' && b.built).length,
);
log('palisade tiles built', walls);
await page.evaluate(() => {
    const g = window.game;
    g.select(g.w.units.filter((u) => u.owner === 1 && u.type === 'villager').slice(0, 3), false);
});
await page.waitForTimeout(150);
await page.keyboard.press('q');
await page.waitForTimeout(300);
await page.click('#cmds [data-i="6"]'); // Palisade Gate
const gp = await screen((wall.x + 0.5) * 32, (wall.mid + 0.5) * 32);
await page.mouse.move(gp.x, gp.y);
await page.waitForTimeout(150);
await page.screenshot({ path: `${out}/${kind}-gate-ghost.png` });
await page.mouse.click(gp.x, gp.y);
await ff(30);
const gate = await page.evaluate((w) => {
    const g = window.game.w.blds.find((b) => b.type === 'palisade_gate');
    return g && { built: g.built, tx: g.tx, ty: g.ty };
}, wall);
log('gate', JSON.stringify(gate));
// A friendly unit walks through the gate; an enemy unit has to go around (or can't get in).
const pass = await page.evaluate((wl) => {
    const g = window.game,
        w = g.w;
    const me = w.spawn('militia', 1, (wl.x - 2.5) * 32, (wl.mid + 0.5) * 32),
        foe = w.spawn('militia', 2, (wl.x - 2.5) * 32, (wl.mid + 1.5) * 32);
    w.order(me, { type: 'move', x: (wl.x + 3.5) * 32, y: (wl.mid + 0.5) * 32 });
    w.order(foe, { type: 'move', x: (wl.x + 3.5) * 32, y: (wl.mid + 1.5) * 32 });
    let meThrough = -1,
        foeThroughGate = false;
    for (let i = 0; i < 30 * 12; i++) {
        w.update(1 / 30);
        if (meThrough < 0 && me.x > (wl.x + 1) * 32) meThrough = i / 30;
        const ftx = Math.floor(foe.x / 32),
            fty = Math.floor(foe.y / 32);
        if (ftx === wl.x && fty === wl.mid) foeThroughGate = true;
    }
    return {
        meThrough: +meThrough.toFixed(1),
        foeThroughGate,
        foeX: Math.round(foe.x / 32 - wl.x),
        foePath: foe.path.length,
    };
}, wall);
log(
    'friendly passes in',
    pass.meThrough,
    's; enemy used the gate',
    pass.foeThroughGate,
    '; enemy offset from wall (tiles)',
    pass.foeX,
);
if (pass.meThrough < 0 || pass.foeThroughGate) throw new Error('FAILED: the gate must let only friendly units through');
await page.evaluate((wl) => {
    const g = window.game;
    g.sel.clear();
    g.centerOn((wl.x + 0.5) * 32, (wl.mid + 0.5) * 32);
}, wall);
await page.waitForTimeout(300);
await page.screenshot({ path: `${out}/${kind}-gate.png` });

// Trebuchet from the castle card, sent at an enemy building.
const treb = await page.evaluate(() => {
    const g = window.game,
        w = g.w,
        tc = w.blds.find((b) => b.owner === 1 && b.type === 'town_center');
    let spot = null;
    for (let r = 5; r < 20 && !spot; r++)
        for (let dy = -r; dy <= r && !spot; dy++)
            for (let dx = -r; dx <= r; dx++)
                if (w.canPlace('castle', tc.tx + dx, tc.ty + dy, 1)) {
                    spot = [tc.tx + dx, tc.ty + dy];
                    break;
                }
    const c = w.addBuilding('castle', 1, spot[0], spot[1], true);
    g.select([c], false);
    return g.hud
        .buildCard()
        .filter(Boolean)
        .map((b) => b.name);
});
log('castle card', treb.join(' | '));
await page.waitForTimeout(200);
await page.keyboard.press('w');
await ff(45);
const tr = await page.evaluate(() => {
    const g = window.game,
        w = g.w,
        t = w.units.find((u) => u.owner === 1 && u.type === 'trebuchet');
    const foe = w.blds.find((b) => b.owner === 2 && b.type === 'town_center');
    if (!t) return null;
    // Park the trebuchet 14 tiles from the enemy Town Center, select it and right-click the TC like a player.
    const ang = Math.atan2(t.y - foe.y, t.x - foe.x);
    t.x = foe.x + Math.cos(ang) * 15 * 32;
    t.y = foe.y + Math.sin(ang) * 15 * 32;
    w.eject(t);
    w.revealAll = true;
    w.updateFog();
    g.r.updateFog();
    g.select([t], false);
    g.centerOn((t.x + foe.x) / 2, (t.y + foe.y) / 2);
    return { foe: { x: foe.x, y: foe.y, hp: foe.hp } };
});
log('trebuchet trained', !!tr);
await page.waitForTimeout(300);
const fs = await screen(tr.foe.x, tr.foe.y);
await page.mouse.click(fs.x, fs.y, { button: 'right' });
await ff(4);
await page.waitForTimeout(200);
await page.screenshot({ path: `${out}/${kind}-treb-deploying.png` });
await ff(30);
const after = await page.evaluate(() => {
    const w = window.game.w,
        t = w.units.find((u) => u.owner === 1 && u.type === 'trebuchet'),
        foe = w.blds.find((b) => b.owner === 2 && b.type === 'town_center');
    return { deploy: t?.deploy, order: t?.order.type, tcHp: foe ? Math.round(foe.hp) : 'destroyed' };
});
log('trebuchet after 34s', JSON.stringify(after), 'TC hp before', Math.round(tr.foe.hp));
await page.waitForTimeout(300);
await page.screenshot({ path: `${out}/${kind}-treb.png` });

// Rally the Town Center onto a gold mine: a new villager goes straight to mining.
const rally = await page.evaluate(() => {
    const g = window.game,
        w = g.w,
        tc = w.blds.find((b) => b.owner === 1 && b.type === 'town_center');
    const gold = w.res
        .filter((r) => r.type === 'gold')
        .sort((a, b) => Math.hypot(a.x - tc.x, a.y - tc.y) - Math.hypot(b.x - tc.x, b.y - tc.y))[0];
    g.select([tc], false);
    g.centerOn(gold.x, gold.y);
    return { x: gold.x, y: gold.y };
});
await page.waitForTimeout(200);
const gs = await screen(rally.x, rally.y);
await page.mouse.click(gs.x, gs.y, { button: 'right' });
await page.keyboard.press('q');
await ff(30);
const vil = await page.evaluate(() => {
    const w = window.game.w,
        v = w.units.filter((u) => u.owner === 1 && u.type === 'villager').pop();
    return { order: v.order.type, task: v.task };
});
log('rallied villager', JSON.stringify(vil));
await done();
