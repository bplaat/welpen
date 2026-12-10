/*
 * Copyright (c) 2026 Bastiaan van der Plaat
 *
 * SPDX-License-Identifier: MIT
 */

// Browser user test: everything in the game can be done from the interface. For every civilization, every
// building is in the villagers' build menus, and every unit and technology of its tech tree shows up on that
// building's command card as the ages go by: [CIVS=franks,vikings] node test/reach.mjs <chromium|firefox> <outdir>
import { launch } from './browser.mjs';

const KINDS = [
    'town_center',
    'house',
    'mill',
    'lumber_camp',
    'mining_camp',
    'farm',
    'palisade',
    'stone_wall',
    'palisade_gate',
    'gate',
    'tower',
    'barracks',
    'archery_range',
    'stable',
    'blacksmith',
    'siege_workshop',
    'monastery',
    'castle',
    'market',
    'dock',
    'university',
    'wonder',
];
const kind = process.argv[2];
const civs = process.env.CIVS?.split(',') ?? [
    'britons',
    'byzantines',
    'franks',
    'japanese',
    'mongols',
    'persians',
    'teutons',
    'vikings',
];
const { page, log, done } = await launch(kind);
let failed = false;
const check = (ok, what) => {
    failed ||= !ok;
    log(ok ? 'ok:' : 'FAILED:', what);
};

for (const civ of civs) {
    await page.evaluate(() => window.game.running && window.game.toMenu());
    await page.waitForTimeout(300);
    await page.selectOption('[data-s="0"] [data-f="civ"]', civ);
    await page.selectOption('#o-map', 'mediterranean'); // water for the dock
    await page.click('#start');
    await page.waitForTimeout(600);
    // What the tech tree says this civilization has, per building.
    await page.click('#btn-tech');
    const tree = await page.evaluate(() => {
        const rows = {};
        let cur = null;
        for (const el of document.querySelector('#tt-grid').children) {
            if (el.classList.contains('tt-b')) rows[(cur = el.querySelector('span').textContent)] = [];
            else if (el.classList.contains('tt-c') && cur)
                for (const s of el.querySelectorAll('span')) rows[cur].push(s.textContent);
        }
        return rows;
    });
    await page.keyboard.press('Escape');
    // Place one of every building, then press every button that can be pressed, age after age.
    const res = await page.evaluate((KINDS) => {
        const g = window.game,
            w = g.w,
            p = w.players[1];
        w.revealAll = true;
        w.updateFog();
        w.cfg.victory = 'conquest'; // the placed Wonder must not end the game
        const vil = w.units.find((u) => u.owner === 1 && u.type === 'villager');
        g.select([vil], false);
        const menu = [];
        for (const pg of ['eco', 'mil']) {
            g.page = pg;
            menu.push(
                ...g.hud
                    .buildCard()
                    .filter(Boolean)
                    .map((b) => b.name),
            );
        }
        g.page = 'main';
        const spot = (k) => {
            const c = Math.floor(w.n / 2);
            for (let r = 0; r < c; r++)
                for (let dy = -r; dy <= r; dy++)
                    for (let dx = -r; dx <= r; dx++) if (w.canPlace(k, c + dx, c + dy, 1)) return [c + dx, c + dy];
        };
        const placed = {},
            names = {};
        for (const k of KINDS) {
            const at = spot(k);
            if (!at) continue;
            placed[k] = w.addBuilding(k, 1, at[0], at[1], true);
            names[k] = placed[k].def.name;
        }
        const seen = {},
            skip = /^(Delete|Ring town bell|Tribute|Back|Buy|Sell|Ungarrison)/;
        for (let round = 0; round < 8; round++) {
            for (const [k, b] of Object.entries(placed)) {
                for (const r of ['food', 'wood', 'gold', 'stone']) p.res[r] = 99999;
                g.select([b], false);
                const card = g.hud.buildCard();
                const got = (seen[k] ??= []);
                for (const btn of card) if (btn) got.push(btn.name);
                for (const btn of card) if (btn && !btn.reason && !skip.test(btn.name)) btn.act(false);
                b.queue = b.queue.filter((q) => q.tech); // trained units would wait for houses and block research
            }
            for (let i = 0; i < 2400; i++) w.update(0.1);
            for (const u of [...w.units]) if (u.owner === 1 && u.type !== 'villager') w.kill(u);
        }
        return { menu, names, seen, age: p.age };
    }, KINDS);
    const unplaced = KINDS.filter((k) => !res.names[k]);
    const notInMenu = Object.values(res.names).filter((n) => !res.menu.includes(n));
    check(
        !unplaced.length && !notInMenu.length,
        `${civ}: every building is in the build menus ${notInMenu.concat(unplaced).join(', ')}`,
    );
    const missing = [];
    for (const [k, name] of Object.entries(res.names))
        for (const item of tree[name] ?? [])
            if (!res.seen[k].some((s) => s === item || s.startsWith(item))) missing.push(`${name}: ${item}`);
    check(
        res.age === 3 && !missing.length,
        `${civ}: all ${Object.values(tree).flat().length} units and technologies on their cards by the Imperial Age ${missing.join(', ')}`,
    );
}
await done();
if (failed) process.exit(1);
