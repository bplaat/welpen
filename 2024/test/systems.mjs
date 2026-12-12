/*
 * Copyright (c) 2026 Bastiaan van der Plaat
 *
 * SPDX-License-Identifier: MIT
 */

// Browser user test for stances, patrol, shift-queued waypoints, the University and Ballistics,
// the new civilizations, saving and loading, and the post-game timeline: node test/systems.mjs <chromium|firefox> <outdir>
import { launch } from './browser.mjs';
const kind = process.argv[2],
    out = process.argv[3];
const { page, log, check, ff, screen, done } = await launch(kind);
const shot = (name) => page.screenshot({ path: `${out}/${kind}-${name}.png` });
await page.waitForTimeout(500);
await page.evaluate(() => localStorage.clear());
await page.selectOption('[data-s="0"] [data-f="civ"]', 'vikings');
check(
    (await page.textContent('#civ-info')).includes('Team bonus: Transport Ships carry +5 units'),
    'setup shows the Viking team bonus',
);
await page.selectOption('[data-s="1"] [data-f="civ"]', 'persians');
await page.selectOption('[data-s="2"] [data-f="type"]', '0');
await page.selectOption('[data-s="2"] [data-f="civ"]', 'japanese');
await page.selectOption('[data-s="0"] [data-f="team"]', '1');
await page.selectOption('[data-s="2"] [data-f="team"]', '1');
await page.selectOption('[data-s="1"] [data-f="team"]', '2');
await page.selectOption('#o-startAge', '2');
await page.selectOption('#o-resources', '2');
await page.click('#start');
await page.waitForTimeout(400);
check(
    await page.evaluate(() => window.game.w.players[1].cargo === 5 && window.game.w.players[3].cargo === 5),
    'the Japanese ally gets the Viking team bonus',
);

// Army: stance buttons, shift-queued waypoints, patrol.
const tc = await page.evaluate(() => {
    const g = window.game,
        w = g.w,
        tc = w.blds.find((b) => b.owner === 1 && b.type === 'town_center');
    const army = [];
    for (let i = 0; i < 6; i++)
        army.push(w.spawn(i < 3 ? 'berserk' : 'cavalry_archer', 1, tc.x - 60 + i * 24, tc.y + 110));
    g.select(army, false);
    g.centerOn(tc.x, tc.y + 80);
    return { x: tc.x, y: tc.y };
});
await page.waitForTimeout(200);
await page.click('#cmds [data-i="6"]');
check(
    await page.evaluate(() => [...window.game.sel].every((u) => u.stance === 'defensive')),
    'Defensive stance button sets every selected unit',
);
await page.waitForTimeout(150);
check(
    await page.locator('#cmds [data-i="6"]').evaluate((el) => el.classList.contains('on')),
    'active stance is highlighted',
);
await page.keyboard.press('d');
check(await page.evaluate(() => [...window.game.sel].every((u) => u.stance === 'stand')), 'D hotkey sets Stand Ground');
const pts = [
    [tc.x + 160, tc.y + 120],
    [tc.x + 220, tc.y + 220],
    [tc.x + 60, tc.y + 260],
];
for (const [i, [x, y]] of pts.entries()) {
    const s = await screen(x, y);
    if (i === 1) await page.keyboard.down('Shift');
    await page.mouse.click(s.x, s.y, { button: 'right' });
}
await page.keyboard.up('Shift');
check(
    await page.evaluate(() => [...window.game.sel].every((u) => u.queue.length === 2)),
    'shift-right-clicks queue two more waypoints',
);
await page.waitForTimeout(300);
await shot('waypoints');
await ff(25);
check(
    await page.evaluate(
        ([x, y]) => [...window.game.sel].every((u) => Math.hypot(u.x - x, u.y - y) < 80 && !u.queue.length),
        pts[2],
    ),
    'units walked all waypoints in order',
);
await page.keyboard.press('f');
let s = await screen(tc.x + 260, tc.y + 120);
await page.mouse.click(s.x, s.y);
check(await page.evaluate(() => [...window.game.sel].every((u) => u.order.back)), 'patrol order set');
await ff(8);
await page.evaluate(() => window.game.select([[...window.game.sel][0]], false));
await page.waitForTimeout(250);
check(
    (await page.textContent('#info')).includes('Patrolling'),
    'info panel says Patrolling: ' + (await page.textContent('#info .doing')),
);
const legs = await page.evaluate(() => {
    const u = [...window.game.sel][0],
        seen = new Set();
    const w = window.game.w;
    for (let i = 0; i < 30 * 30; i++) {
        w.update(1 / 30);
        seen.add(u.order.x > u.x ? 'east' : 'west');
    }
    return [...seen];
});
check(legs.length === 2, 'patrolling units turn around and walk back');
await page.waitForTimeout(200);
await shot('patrol');

// University and Ballistics: a cavalry archer circling past an archer gets hit far more after Ballistics.
const uni = await page.evaluate(() => {
    const g = window.game,
        w = g.w,
        tc = w.blds.find((b) => b.owner === 1 && b.type === 'town_center');
    let spot;
    for (let r = 5; r < 20 && !spot; r++)
        for (let dx = -r; dx <= r && !spot; dx++)
            if (w.canPlace('university', tc.tx + dx, tc.ty - r, 1)) spot = [tc.tx + dx, tc.ty - r];
    const b = w.addBuilding('university', 1, spot[0], spot[1], true);
    g.select([b], false);
    g.centerOn(b.x, b.y);
    return window.game.hud
        .buildCard()
        .filter(Boolean)
        .map((b) => b.name);
});
check(
    ['Masonry', 'Ballistics', 'Murder Holes', 'Treadmill Crane'].every((n) => uni.includes(n)),
    'University offers ' + uni.join(', '),
);
await page.waitForTimeout(300);
await shot('university');
await page.click(
    `#cmds [data-i="${await page.evaluate(() => window.game.hud.buildCard().findIndex((b) => b?.name === 'Ballistics'))}"]`,
);
await ff(45);
check(
    await page.evaluate(() => window.game.w.players[1].techs.has('ballistics')),
    'Ballistics researched from the University card',
);

// Save, change the game, load: the saved state comes back.
const before = await page.evaluate(() => ({ t: window.game.w.time, n: window.game.w.units.length }));
await page.keyboard.press('p');
await page.click('#save');
await page.waitForFunction(() => localStorage.getItem('cc-saves')?.includes('Vikings'));
await page.click('#resume');
await ff(20);
await page.evaluate(() => {
    for (const u of window.game.w.units.filter((u) => u.owner === 1)) window.game.w.kill(u);
});
await page.keyboard.press('p');
await page.click('#load-open2');
await page.waitForTimeout(200);
await shot('loads');
await page.click('#load-list [data-load]');
await page.waitForFunction((t) => Math.abs(window.game.w.time - t) < 0.5, before.t);
const loaded = await page.evaluate(() => ({
    t: window.game.w.time,
    n: window.game.w.units.length,
    running: window.game.running,
    paused: window.game.paused,
}));
check(
    loaded.n === before.n && loaded.running && !loaded.paused,
    `loaded the save at ${before.t.toFixed(1)}s with ${loaded.n} units`,
);
await ff(5);
// A full index can fail even after the game data fits. Roll back any evictions.
await page.keyboard.press('p');
const previous = await page.evaluate(() => {
    const write = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
        if (key === 'cc-saves') throw new DOMException('full', 'QuotaExceededError');
        write.call(this, key, value);
    };
    return JSON.stringify(Object.entries(localStorage).sort());
});
await Promise.all([page.waitForEvent('download'), page.click('#save')]);
check(
    (await page.evaluate(() => JSON.stringify(Object.entries(localStorage).sort()))) === previous,
    'a failed index write restores evicted saves and removes the incomplete save',
);

// Without browser storage, Save hands over a file, and that file loads back.
await page.evaluate(() => {
    Storage.prototype.setItem = () => {
        throw new DOMException('blocked', 'SecurityError');
    };
});
const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#save')]);
const file = await dl.path(),
    name = dl.suggestedFilename();
check(
    await page.evaluate(() => {
        const [save] = JSON.parse(localStorage.getItem('cc-saves'));
        return !!localStorage.getItem('cc-save-' + save.id);
    }),
    'blocked writes leave the previous save available',
);
check(name.endsWith('.txt'), 'blocked storage: save downloaded as ' + name);
const saved = await page.evaluate(() => window.game.w.time);
await page.evaluate(() => window.game.toMenu());
await page.click('#load-open');
await page.setInputFiles('#load-input', file);
await page.waitForFunction((t) => window.game.running && Math.abs(window.game.w.time - t) < 0.5, saved);
log('ok: loaded the game back from that file');

// New units on screen.
await page.evaluate(() => {
    const g = window.game,
        w = g.w,
        tc = w.blds.find((b) => b.owner === 1 && b.type === 'town_center');
    ['samurai', 'berserk', 'cataphract', 'war_elephant', 'cavalry_archer'].forEach((k, i) => {
        const u = w.spawn(k, 1, tc.x - 120 + i * 60, tc.y + 120);
        u.facing = 0.4;
    });
    g.sel.clear();
    g.cam.z = 1.6;
    g.centerOn(tc.x, tc.y + 110);
});
await page.waitForTimeout(400);
await shot('units');

// Win, then read the timeline graph.
await page.evaluate(() => {
    const w = window.game.w;
    for (const e of [...w.units, ...w.blds]) if (w.hostile(1, e.owner) && e.owner !== 9) w.kill(e);
});
await ff(3);
await page.waitForSelector('#over:not(.hidden)', { timeout: 5000 });
await page.waitForTimeout(300);
const g = await page.locator('#graph').boundingBox();
await page.mouse.move(g.x + g.width * 0.6, g.y + 80);
await page.waitForTimeout(150);
check(await page.isVisible('#graph-tip'), 'graph tooltip on hover');
await shot('graph');
await page.click('#graph-tabs [data-g="army"]');
await page.waitForTimeout(150);
await shot('graph-army');

// Looking on after the end, the world plays on; quitting goes back to the main menu.
const t0 = await page.evaluate(() => window.game.w.time);
await page.click('#watch');
await page.waitForTimeout(600);
const t1 = await page.evaluate(() => window.game.w.time);
check(
    t1 > t0 && (await page.isHidden('#over')),
    `the game plays on while you look on (${t0.toFixed(1)} -> ${t1.toFixed(1)}s)`,
);
await page.click('#btn-menu');
await page.click('#quit');
check(await page.isVisible('#menu'), 'Quit to menu after looking on');

// As in AoE2, a foundation nobody started does not keep you in the game: losing the rest is a defeat, with
// the achievements, and New game goes back to the main menu.
await page.click('#start');
await page.waitForTimeout(500);
await page.evaluate(() => {
    const w = window.game.w,
        tc = w.blds.find((b) => b.owner === 1 && b.type === 'town_center');
    w.players[1].res.wood = 500;
    w.place(1, 'house', tc.tx + 6, tc.ty, []);
    for (const e of [...w.units, ...w.blds]) if (e.owner === 1 && (e.built || !(e.type === 'house'))) w.kill(e);
});
await ff(2);
await page.waitForSelector('#over:not(.hidden)', { timeout: 5000 });
check(
    (await page.textContent('#over-title')) === 'Defeat',
    'defeated with only a foundation left: Defeat and the achievements',
);
await page.click('#again');
check(await page.isVisible('#menu'), 'New game goes back to the main menu');
await done();
