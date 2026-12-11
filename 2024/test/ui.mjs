/*
 * Copyright (c) 2026 Bastiaan van der Plaat
 *
 * SPDX-License-Identifier: MIT
 */

// Browser user test: node test/ui.mjs <chromium|firefox> <outdir>
import { launch } from './browser.mjs';
const kind = process.argv[2],
    out = process.argv[3];
const { page, log, check, done } = await launch(kind);
await page.waitForTimeout(800);
// Configure an 8 player 4v4 like a user would: pick types, teams and a civ.
await page.selectOption('[data-s="0"] [data-f="civ"]', 'teutons');
for (let i = 1; i < 8; i++) {
    await page.selectOption(`[data-s="${i}"] [data-f="type"]`, String(i % 3));
    await page.selectOption(`[data-s="${i}"] [data-f="team"]`, String(i % 2 ? 2 : 1));
}
await page.selectOption('[data-s="0"] [data-f="team"]', '1');
await page.selectOption('[data-s="3"] [data-f="color"]', '0'); // swap colors with player 1
log('colors', await page.evaluate(() => window.game.setup.slots.map((s) => s.color).join(',')));
for (const m of [
    'arabia',
    'black_forest',
    'gold_rush',
    'highland',
    'oasis',
    'mediterranean',
    'lakes',
    'fortress',
    'nomad',
    'low_countries',
    'scandinavia',
    'europe',
]) {
    await page.selectOption('#o-map', m);
    await page.waitForTimeout(400);
    if (kind === 'chromium') await page.locator('#preview').screenshot({ path: `${out}/pv-${m}.png` });
}
await page.selectOption('#o-map', 'gold_rush');
await page.selectOption('#o-resources', '1');
await page.waitForTimeout(400);
await page.screenshot({ path: `${out}/${kind}-setup.png` });
await page.click('#start');
await page.waitForTimeout(800);
log(
    'players',
    await page.evaluate(() =>
        window.game.w
            .active()
            .map((p) => `${p.id}:${p.civ}:T${p.team}${p.human ? '*' : ''}`)
            .join(' '),
    ),
    'size',
    await page.evaluate(() => window.game.w.n),
);
await page.screenshot({ path: `${out}/${kind}-start.png` });
// Zoom all the way out with the wheel; the view must stay filled with map.
await page.mouse.move(720, 400);
// A wheel notch zooms as far in one step as in the many small ones a smooth-scrolling mouse sends.
const zoomed = async (steps) => {
    await page.evaluate(() => (window.game.cam.z = 1));
    for (let i = 0; i < steps; i++) await page.mouse.wheel(0, -100 / steps);
    await page.waitForTimeout(100);
    return page.evaluate(() => window.game.cam.z);
};
const notch = await zoomed(1),
    smooth = await zoomed(20);
check(Math.abs(notch - 1.12) < 0.01 && Math.abs(smooth - notch) < 0.01, `wheel zoom: a notch ${notch}, smoothed ${smooth}`);
for (let i = 0; i < 25; i++) {
    await page.mouse.wheel(0, 240);
    await page.waitForTimeout(25);
}
await page.waitForTimeout(600);
const cam = await page.evaluate(() => {
    const g = window.game;
    return { ...g.cam, min: g.minZoom() };
});
check(Math.abs(cam.z - cam.min) < 1e-6, `zooming out stops at the minimum (${cam.z})`);
await page.screenshot({ path: `${out}/${kind}-zoomout.png` });
// Play forward with the AI steering player 1 too.
const st = await page.evaluate(() => {
    const g = window.game,
        w = g.w;
    const me = new g.ais[0].constructor(w, 1, 2);
    for (let i = 0; i < 14 * 60 * 30 && !w.over; i++) {
        me.update(1 / 30);
        for (const a of g.ais) a.update(1 / 30);
        w.update(1 / 30);
    }
    w.updateFog();
    g.r.updateFog();
    g.cam.z = 1;
    const tc = w.blds.find((b) => b.owner === 1 && b.type === 'town_center') ?? w.blds.find((b) => b.owner === 1);
    if (tc) g.centerOn(tc.x, tc.y);
    return {
        t: Math.round(w.time),
        over: w.over,
        units: w.units.length,
        blds: w.blds.length,
        relicsHeld: w.blds.reduce((s, b) => s + b.relics, 0),
        wolves: w.units.filter((u) => u.type === 'wolf').length,
    };
});
check(st.t >= 14 * 60 - 1 || st.over, `8 AIs play 14 minutes (${JSON.stringify(st)})`);
await page.waitForTimeout(700);
await page.screenshot({ path: `${out}/${kind}-town.png` });
// Market: give gold, build one instantly and press buy/sell via hotkeys.
const trade = await page.evaluate(() => {
    const g = window.game,
        w = g.w,
        p = w.players[1];
    p.age = Math.max(p.age, 1);
    p.res.gold += 1000;
    p.res.wood += 500;
    const tc = w.blds.find((b) => b.owner === 1);
    let spot = null;
    for (let r = 4; r < 20 && !spot; r++)
        for (let dy = -r; dy <= r && !spot; dy++)
            for (let dx = -r; dx <= r; dx++)
                if (w.canPlace('market', tc.tx + dx, tc.ty + dy, 1)) {
                    spot = [tc.tx + dx, tc.ty + dy];
                    break;
                }
    const m = w.addBuilding('market', 1, spot[0], spot[1], true);
    g.select([m], false);
    g.centerOn(m.x, m.y);
    return { gold: Math.round(p.res.gold), food: Math.round(p.res.food) };
});
await page.waitForTimeout(300);
await page.keyboard.press('q');
await page.keyboard.press('q');
await page.keyboard.press('a');
const after = await page.evaluate(() => {
    const p = window.game.w.players[1];
    return { gold: Math.round(p.res.gold), food: Math.round(p.res.food), price: Math.round(p.price.food) };
});
check(
    // The game runs on: a villager may drop off some food meanwhile.
    after.gold < trade.gold && after.food - trade.food >= 100 && after.food - trade.food < 130 && after.price > 100,
    `buying food at the market by hotkey (${JSON.stringify(trade)} -> ${JSON.stringify(after)})`,
);
await page.hover('#cmds [data-i="0"]');
await page.waitForTimeout(300);
await page.screenshot({ path: `${out}/${kind}-market.png` });
// Pause menu, F4 scores, back to setup and restart a 1v1.
await page.keyboard.press('F4');
await page.keyboard.press('p');
await page.waitForTimeout(200);
await page.click('#quit');
await page.waitForTimeout(500);
check(await page.isVisible('#menu'), 'the pause menu leads back to the setup screen');
await done();
