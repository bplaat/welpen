/*
 * Copyright (c) 2026 Bastiaan van der Plaat
 *
 * SPDX-License-Identifier: MIT
 */

// Browser user test of the naval flow: node test/naval.mjs <chromium|firefox> <outdir>
import { launch } from './browser.mjs';
const kind = process.argv[2],
    out = process.argv[3];
const { page, log, check, ff, screen, done } = await launch(kind);
await page.waitForTimeout(500);
for (const m of ['islands', 'team_islands', 'archipelago', 'continental']) {
    await page.selectOption('#o-map', m);
    await page.waitForTimeout(300);
    await page.locator('#preview').screenshot({ path: `${out}/pv-${m}.png` });
}
await page.selectOption('#o-map', 'islands');
await page.selectOption('[data-s="1"] [data-f="type"]', '0');
await page.selectOption('#o-reveal', 'explored');
const seed = Number(process.env.SEED ?? 4242); // fixed map so a failure can be reproduced
await page.evaluate((s) => {
    window.game.setup.seed = s;
}, seed);
log('seed', seed);
await page.click('#start');
await page.waitForTimeout(500);
// Build a dock like a player: select a villager, open the eco page, pick Dock, click a valid shore spot.
const spot = await page.evaluate(() => {
    const g = window.game,
        w = g.w,
        tc = w.blds.find((b) => b.owner === 1 && b.type === 'town_center');
    w.players[1].res.wood += 2000;
    w.players[1].res.gold += 1000;
    w.players[1].res.food += 1000;
    w.players[1].age = 1;
    let best = null,
        bd = 1e9; // nearest dock spot on the open sea, not on a lake
    for (let ty = 0; ty < w.n; ty++)
        for (let tx = 0; tx < w.n; tx++)
            if (w.canPlace('dock', tx, ty, 1) && w.map.comp[(ty + 1) * w.n + tx + 1] === w.map.sea) {
                const d = Math.hypot(tx - tc.tx, ty - tc.ty);
                if (d < bd) {
                    bd = d;
                    best = [tx, ty];
                }
            }
    const v = w.units.filter((u) => u.owner === 1 && u.type === 'villager');
    g.select(v, false);
    g.centerOn((best[0] + 1.5) * 32, (best[1] + 1.5) * 32);
    return { x: (best[0] + 1.5) * 32, y: (best[1] + 1.5) * 32 };
});
await page.waitForTimeout(200);
await page.keyboard.press('q'); // economic page
await page.waitForTimeout(400);
log(
    'eco page',
    await page.evaluate(() =>
        window.game.hud
            .buildCard()
            .map((b) => b?.name ?? '-')
            .join(' | '),
    ),
);
await page.click(
    `#cmds [data-i="${await page.evaluate(() => window.game.hud.buildCard().findIndex((b) => b?.name === 'Dock'))}"]`,
); // Dock
const s1 = await screen(spot.x, spot.y);
await page.mouse.move(s1.x, s1.y);
await page.waitForTimeout(150);
await page.screenshot({ path: `${out}/${kind}-dock-ghost.png` });
await page.mouse.click(s1.x, s1.y);
await ff(40);
const dock = await page.evaluate(() => {
    const d = window.game.w.blds.find((b) => b.owner === 1 && b.type === 'dock');
    return d && { built: d.built, id: d.id };
});
check(dock?.built, 'a villager builds a dock on the shore');
// Train a transport and a galley from the dock card.
await page.evaluate(() => {
    const g = window.game;
    g.select([g.w.blds.find((b) => b.owner === 1 && b.type === 'dock')], false);
});
await page.waitForTimeout(150);
const names = await page.evaluate(() => window.game.hud.btns.filter(Boolean).map((b) => b.name));
check(names.includes('Transport Ship') && names.includes('Fishing Ship'), `dock card: ${names.join(' | ')}`);
await page.keyboard.press('w');
await page.keyboard.press('e');
await page.keyboard.press('q');
await ff(45);
// Spawn a squad, select them, right-click the transport.
const plan = await page.evaluate(() => {
    const g = window.game,
        w = g.w,
        tc = w.blds.find((b) => b.owner === 1 && b.type === 'town_center');
    const squad = [];
    for (let i = 0; i < 5; i++) squad.push(w.spawnNear(tc, 'militia'));
    const ship = w.units.find((u) => u.owner === 1 && u.type === 'transport_ship');
    g.select(squad, false);
    g.centerOn(ship.x, ship.y);
    const foe = w.blds.find((b) => b.owner === 2 && b.type === 'town_center');
    return {
        ship: ship && { x: ship.x, y: ship.y },
        foe: { x: foe.x, y: foe.y + 120 },
        fish: w.units.filter((u) => u.owner === 1 && u.type === 'fishing_ship').length,
        galleys: w.units.filter((u) => u.owner === 1 && u.type === 'galley').length,
    };
});
check(!!plan.ship, 'the dock trains a transport ship');
await page.waitForTimeout(200);
const s2 = await screen(plan.ship.x, plan.ship.y);
await page.mouse.click(s2.x, s2.y, { button: 'right' });
await ff(30);
const aboard = await page.evaluate(
    () => window.game.w.units.find((u) => u.owner === 1 && u.type === 'transport_ship').cargo.length,
);
check(aboard === 5, `right-clicking the transport puts the squad aboard (${aboard} of 5)`);
await page.evaluate(() => {
    const g = window.game,
        s = g.w.units.find((u) => u.owner === 1 && u.type === 'transport_ship');
    g.select([s], false);
    g.centerOn(s.x, s.y);
});
await page.waitForTimeout(300);
await page.screenshot({ path: `${out}/${kind}-loaded.png` });
// Right-click enemy shore to sail and unload.
await page.evaluate((p) => window.game.centerOn(p.x, p.y), plan.foe);
await page.waitForTimeout(100);
const s3 = await screen(plan.foe.x, plan.foe.y);
await page.mouse.click(s3.x, s3.y, { button: 'right' });
let landed = 0;
for (let k = 0; k < 12 && !landed; k++) {
    await ff(10);
    landed = await page.evaluate(() => {
        const w = window.game.w,
            foe = w.blds.find((b) => b.owner === 2 && b.type === 'town_center'),
            c = w.map.compAt(foe.x, foe.y + 150);
        return w.units.filter(
            (u) => u.owner === 1 && u.type === 'militia' && !u.garrisoned && w.map.compAt(u.x, u.y) === c,
        ).length;
    });
}
check(landed === 5, `right-clicking the enemy shore lands them there (${landed} of 5)`);
await page.evaluate(() => {
    const g = window.game,
        s = g.w.units.find((u) => u.owner === 1 && u.type === 'transport_ship');
    g.w.revealAll = true;
    g.w.updateFog();
    g.r.updateFog();
    if (s) g.centerOn(s.x, s.y);
});
await page.waitForTimeout(400);
await page.screenshot({ path: `${out}/${kind}-landed.png` });
// Let the AI play on for a while and look at a busy harbor.
await page.evaluate(() => {
    const g = window.game;
    g.ais.push(new g.ais[0].constructor(g.w, 1, 1));
});
await ff(600);
await page.evaluate(() => {
    const g = window.game,
        w = g.w;
    const d = w.blds.find((b) => b.type === 'dock' && b.owner === 2) ?? w.blds.find((b) => b.type === 'dock');
    if (d) g.centerOn(d.x, d.y);
});
await page.waitForTimeout(500);
await page.screenshot({ path: `${out}/${kind}-harbor.png` });
await done();
