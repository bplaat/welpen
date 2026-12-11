/*
 * Copyright (c) 2026 Bastiaan van der Plaat
 *
 * SPDX-License-Identifier: MIT
 */

// Browser user test for the interface: tech tree, idle military, selection groups, shift-queued buildings,
// minimap modes, the farm warning, market trade and tribute, ruins: node test/interface.mjs <chromium|firefox> <outdir>
import { launch } from './browser.mjs';
const kind = process.argv[2],
    out = process.argv[3];
const { page, log, check, ff, screen, done } = await launch(kind);
const shot = (name) => page.screenshot({ path: `${out}/${kind}-${name}.png` });
await page.waitForTimeout(500);

// Tech tree from the setup screen, for the chosen civilization.
await page.selectOption('[data-s="0"] [data-f="civ"]', 'japanese');
await page.click('#tt-setup');
check((await page.textContent('#tt-title')).includes('Japanese'), 'setup opens the Japanese tech tree');
const names = await page.locator('#tt-grid .tt-it span').allTextContents();
check(
    names.includes('Samurai') &&
        names.includes('Ballistics') &&
        !names.includes('Longboat') &&
        !names.includes('Berserk'),
    `tree lists the civ's own units only (${names.length} entries)`,
);
await shot('techtree-setup');
await page.keyboard.press('Escape');
check(await page.locator('#techtree').evaluate((el) => el.classList.contains('hidden')), 'Escape closes it');

await page.evaluate(() => {
    const st = window.game.setup;
    st.seed = 77;
    st.slots[1].team = 1;
    st.slots[0].team = 1;
    st.slots[2].type = 1;
    st.slots[2].team = 2;
}); // an ally and an enemy
await page.selectOption('#o-resources', '2');
await page.click('#start');
await page.waitForTimeout(400);

// In game the tree marks what is researched.
await page.evaluate(() => {
    const w = window.game.w,
        tc = w.blds.find((b) => b.owner === 1 && b.type === 'town_center');
    w.research(tc, 'loom');
});
await ff(30);
await page.keyboard.press('F2');
check(
    (await page.locator('#tt-grid .tt-it.done', { hasText: 'Loom' }).count()) === 1,
    'F2 tree shows Loom as researched',
);
check(
    (await page.locator('#tt-grid .tt-it.locked', { hasText: 'Knight' }).count()) === 1,
    'and the Knight as a later-age unit',
);
await shot('techtree-game');
await page.keyboard.press('F2');

// Idle military: count, comma cycles, M selects the army.
const before = await page.evaluate(() => {
    const w = window.game.w,
        tc = w.blds.find((b) => b.owner === 1 && b.type === 'town_center');
    for (const u of w.units) if (u.owner === 1 && u.type !== 'villager') w.kill(u);
    for (let i = 0; i < 3; i++) w.spawn('scout', 1, tc.x + 90 + i * 20, tc.y + 90);
});
await page.waitForTimeout(300);
check((await page.textContent('#idle-mil-n')) === '3', 'idle military button counts 3 scouts');
await page.keyboard.press(',');
check(
    await page.evaluate(() => {
        const s = [...window.game.sel];
        return s.length === 1 && s[0].type === 'scout';
    }),
    'comma selects the next idle military unit',
);
await page.keyboard.press('m');
check(await page.evaluate(() => window.game.sel.size === 3), 'M selects the whole army');

// Selection groups by kind.
await page.evaluate(() => {
    const g = window.game,
        w = g.w;
    g.select(
        w.units.filter((u) => u.owner === 1 && (u.type === 'scout' || u.type === 'villager')),
        false,
    );
});
await page.waitForTimeout(250);
check((await page.locator('#info .type').count()) === 2, 'mixed selection shows one button per kind');
await page.locator('#info .type[data-kind="scout"]').click();
check(
    await page.evaluate(() => [...window.game.sel].every((u) => u.type === 'scout') && window.game.sel.size === 3),
    'clicking a kind keeps only those units',
);

// Shift-placing two houses: one villager builds both in turn.
const vil = await page.evaluate(() => {
    const g = window.game,
        w = g.w,
        v = w.units.find((u) => u.owner === 1 && u.type === 'villager');
    g.select([v], false);
    g.centerOn(v.x, v.y);
    return v.id;
});
await page.waitForTimeout(200);
const spots = await page.evaluate(() => {
    const w = window.game.w,
        v = w.units.find((u) => u.owner === 1 && u.type === 'villager' && window.game.sel.has(u)),
        out = [];
    for (let r = 3; r < 12 && out.length < 2; r++)
        for (let dx = -r; dx <= r && out.length < 2; dx += 3) {
            const tx = Math.floor(v.x / 32) + dx,
                ty = Math.floor(v.y / 32) + r;
            if (
                w.canPlace('house', tx, ty, 1) &&
                w.canPlace('house', tx + 1, ty + 1, 1) &&
                !out.some((o) => Math.abs(o[0] - tx) < 3 && Math.abs(o[1] - ty) < 3)
            )
                out.push([tx, ty]);
        }
    return out;
});
await page.keyboard.press('q'); // economic buildings
await page.keyboard.press('q'); // house
await page.keyboard.down('Shift');
for (const [tx, ty] of spots) {
    const s = await screen((tx + 1) * 32, (ty + 1) * 32);
    await page.mouse.click(s.x, s.y);
}
await page.keyboard.up('Shift');
await page.keyboard.press('Escape');
const plan = await page.evaluate((id) => {
    const u = window.game.w.units.find((x) => x.id === id);
    return {
        order: u.order.type,
        queued: u.queue.length,
        houses: window.game.w.blds.filter((b) => b.owner === 1 && b.type === 'house' && !b.built).length,
    };
}, vil);
check(
    plan.houses === 2 && plan.order === 'build' && plan.queued === 1,
    `shift placed 2 houses, the villager builds one and queues the other (${JSON.stringify(plan)})`,
);
await ff(70);
check(
    await page.evaluate(() =>
        window.game.w.blds.filter((b) => b.owner === 1 && b.type === 'house').every((b) => b.built),
    ),
    'both houses get built',
);

// Dragging a wall: one line of palisade, and the villagers build every piece.
{
    const v = await page.evaluate(() => {
        const g = window.game,
            w = g.w,
            v = w.units.find((u) => u.owner === 1 && u.type === 'villager');
        w.players[1].res.wood += 500;
        g.select([v], false);
        g.centerOn(v.x, v.y);
        return { x: v.x, y: v.y };
    });
    await page.waitForTimeout(200);
    const row = await page.evaluate((v) => {
        const w = window.game.w;
        for (let dy = 3; dy < 12; dy++)
            for (let dx = -6; dx < 6; dx++) {
                const tx = Math.floor(v.x / 32) + dx,
                    ty = Math.floor(v.y / 32) + dy;
                let ok = true;
                for (let i = 0; i < 6; i++) ok &&= w.canPlace('palisade', tx + i, ty, 1);
                if (ok) return [tx, ty];
            }
    }, v);
    await page.keyboard.press('q');
    await page.evaluate(() => {
        const h = window.game.hud;
        h.runSlot(
            h.btns.findIndex((b) => b?.name === 'Palisade Wall'),
            false,
        );
    });
    const a = await screen((row[0] + 0.5) * 32, (row[1] + 0.5) * 32),
        b = await screen((row[0] + 5.5) * 32, (row[1] + 0.5) * 32);
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    await page.mouse.move(b.x, b.y, { steps: 6 });
    await page.mouse.up();
    const n = await page.evaluate(
        (r) =>
            window.game.w.blds.filter(
                (x) => x.owner === 1 && x.type === 'palisade' && x.ty === r[1] && x.tx >= r[0] && x.tx < r[0] + 6,
            ).length,
        row,
    );
    check(n === 6, `dragging places a line of ${n} palisade pieces`);
    await ff(90);
    const built = await page.evaluate(
        (r) =>
            window.game.w.blds.filter(
                (x) =>
                    x.owner === 1 &&
                    x.type === 'palisade' &&
                    x.ty === r[1] &&
                    x.tx >= r[0] &&
                    x.tx < r[0] + 6 &&
                    x.built,
            ).length,
        row,
    );
    check(built === 6, `the villager builds every piece (${built} of 6)`);
}

// The minimap leaves no trails when the camera runs past the map edge.
{
    await page.evaluate(() => {
        const g = window.game;
        g.cam.x = 1e6;
        g.cam.y = 1e6;
        g.clampCam();
    });
    await page.waitForTimeout(300);
    await page.evaluate(() => {
        const g = window.game;
        g.cam.x = 0;
        g.cam.y = 0;
        g.clampCam();
    });
    await page.waitForTimeout(300);
    const light = await page.evaluate(() => {
        const c = document.getElementById('minimap'),
            d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
        let n = 0;
        for (let y = 0; y < c.height; y++)
            for (let x = 0; x < c.width; x++) {
                if (x < c.width - 6 && y < c.height - 6) continue;
                const i = (y * c.width + x) * 4;
                if (d[i] > 230 && d[i + 1] > 220 && d[i + 2] > 180) n++;
            }
        return n;
    });
    check(light === 0, `no light trail pixels along the minimap edges (${light})`);
}

// Minimap modes.
for (const want of ['Units', 'Res', 'All']) {
    await page.click('#mm-mode');
    check((await page.textContent('#mm-mode')) === want, `minimap mode button: ${want}`);
}
// Game speed: 1.5x, 2x and 5x, then back to 1x.
const speeds = [];
for (let i = 0; i < 4; i++) {
    await page.click('#btn-speed');
    speeds.push(await page.textContent('#btn-speed'));
}
check(speeds.join(' ') === '1.5x 2x 5x 1x', `game speed button cycles ${speeds.join(' ')}`);

// The buttons beside the minimap do not cover it.
const covered = await page.evaluate(() => {
    const m = document.getElementById('minimap').getBoundingClientRect();
    return ['idle', 'idle-mil', 'mm-mode'].filter((id) => document.getElementById(id).getBoundingClientRect().left < m.right);
});
check(!covered.length, `minimap buttons sit beside the minimap ${covered.join(', ')}`);

// A farm that runs dry without wood to reseed it warns the player.
await page.evaluate(() => {
    const g = window.game,
        w = g.w,
        p = w.players[1],
        v = w.units.find((u) => u.owner === 1 && u.type === 'villager');
    const tc = w.blds.find((b) => b.owner === 1 && b.type === 'town_center'),
        f = w.addBuilding('farm', 1, tc.tx + 5, tc.ty, true);
    f.food = 2;
    p.res.wood = 0;
    w.order(v, { type: 'gather', target: f });
});
await ff(25);
await page.waitForTimeout(200);
check((await page.textContent('#notes')).includes('farm ran out'), 'farm warning shown');
await shot('interface');

// Villagers can build a Market from the Feudal Age once there is a Mill: economic page (Q), then C.
const needs = await page.evaluate(() => {
    const g = window.game,
        w = g.w,
        v = w.units.find((u) => u.owner === 1 && u.type === 'villager' && !u.garrisoned);
    w.players[1].age = 1;
    w.players[1].res.wood = 1000;
    for (const b of w.blds.filter((b) => b.owner === 1 && b.type === 'mill')) w.kill(b);
    g.select([v], false);
    g.page = 'eco';
    const before = g.hud.buildCard().find((b) => b?.name === 'Market')?.reason;
    const tc = w.blds.find((b) => b.owner === 1 && b.type === 'town_center');
    for (let r = 3; r < 20; r++)
        for (let d = -r; d <= r; d++)
            if (w.canPlace('mill', tc.tx + d, tc.ty - r, 1)) {
                w.addBuilding('mill', 1, tc.tx + d, tc.ty - r, true);
                r = 99;
                break;
            }
    g.page = 'main';
    return before;
});
check(needs === 'Requires a Mill', `the Market needs a Mill first (${needs})`);
await page.keyboard.press('q');
await page.keyboard.press('c');
const placing = await page.evaluate(() => window.game.placing?.kind);
check(placing === 'market', `villager build menu places a Market (${placing})`);
await page.keyboard.press('Escape');

// Market: trade carts and tribute to an ally; right-click an ally's market to start trading.
const mk = await page.evaluate(() => {
    const g = window.game,
        w = g.w,
        tc = w.blds.find((b) => b.owner === 1 && b.type === 'town_center');
    w.players[1].age = 2;
    const spot = (x0, y0) => {
        for (let r = 0; r < 20; r++)
            for (let dy = -r; dy <= r; dy++)
                for (let dx = -r; dx <= r; dx++)
                    if (w.canPlace('market', x0 + dx, y0 + dy, 1)) return [x0 + dx, y0 + dy];
    };
    const [ax, ay] = spot(tc.tx + 7, tc.ty + 6),
        m = w.addBuilding('market', 1, ax, ay, true);
    const [bx, by] = spot(tc.tx - 14, tc.ty + 6),
        far = w.addBuilding('market', 2, bx, by, true);
    g.select([m], false);
    g.centerOn(m.x, m.y);
    return { far: far.id };
});
await page.waitForTimeout(300);
const card = await page.evaluate(() => window.game.hud.btns.map((b) => b?.name ?? ''));
check(
    card.includes('Trade Cart') && card.includes('Tribute'),
    `market card has Trade Cart and Tribute buttons (${card.filter(Boolean).length} buttons)`,
);
await page.evaluate(() => {
    const g = window.game;
    g.hud.runSlot(
        g.hud.btns.findIndex((b) => b?.name === 'Tribute'),
        false,
    );
});
await page.waitForTimeout(250);
const tp = await page.evaluate(() => window.game.hud.btns.map((b) => b?.name ?? ''));
check(
    tp.filter((n) => n.startsWith('Send 100')).length === 4 && tp[14] === 'Back',
    'Tribute opens a page with a button per resource and Back',
);
await shot('tribute');
const sent = await page.evaluate(() => {
    const g = window.game,
        w = g.w,
        i = g.hud.btns.findIndex((b) => b?.name.startsWith('Send 100 gold'));
    const q0 = w.players[2].res.gold;
    w.players[1].res.gold = 1000;
    g.hud.runSlot(i, false);
    const one = w.players[2].res.gold - q0;
    g.hud.runSlot(i, true);
    return [one, w.players[2].res.gold - q0 - one];
});
check(
    sent[0] === 70 && sent[1] === 350,
    `tribute sends 100 gold (ally gets ${sent[0]}), shift sends 500 (ally gets ${sent[1]})`,
);
await page.evaluate(() => {
    const g = window.game;
    g.hud.runSlot(14, false);
});
const cart = await page.evaluate(() => {
    const g = window.game,
        w = g.w,
        m = w.blds.find((b) => b.owner === 1 && b.type === 'market'),
        c = w.spawn('trade_cart', 1, m.x, m.y + 70);
    w.players[1].res.gold = 0;
    g.select([c], false);
    return c.id;
});
const far = await page.evaluate((id) => {
    const b = window.game.w.blds.find((x) => x.id === id);
    window.game.centerOn(b.x, b.y);
    return { x: b.x, y: b.y };
}, mk.far);
await page.waitForTimeout(200);
{
    const s = await screen(far.x, far.y);
    await page.mouse.click(s.x, s.y, { button: 'right' });
}
check(
    await page.evaluate((id) => window.game.w.units.find((u) => u.id === id).order.type === 'trade', cart),
    'right-clicking the ally market starts the trade route',
);
await ff(90);
check(await page.evaluate(() => window.game.w.players[1].res.gold > 0), 'the cart brings gold home');
await page.evaluate((id) => {
    const g = window.game,
        c = g.w.units.find((u) => u.id === id);
    g.centerOn(c.x, c.y);
}, cart);
await page.waitForTimeout(150);
await shot('trade');

// An ally's tribute and found ruins are announced.
await page.evaluate(() => {
    const w = window.game.w;
    for (const r of ['food', 'wood', 'gold', 'stone']) w.players[1].res[r] = 1000;
    w.players[2].res.food += 400;
    w.tribute(2, 1, 'food', 200);
    const tc = w.blds.find((b) => b.owner === 1 && b.type === 'town_center'),
        s = w.spawn('scout', 1, tc.x, tc.y + 80),
        t = w.map.nearestFree(Math.floor(s.x / 32) + 3, Math.floor(s.y / 32), 4);
    window.__ruins = t;
    w.addRes(new w.res[0].constructor('ruins', t[0], t[1]));
    w.order(s, { type: 'move', x: (t[0] + 0.5) * 32, y: (t[1] + 0.5) * 32 });
});
await ff(8);
await page.waitForTimeout(200);
const notes = await page.textContent('#notes');
check(notes.includes('sent you 140 food') && notes.includes('ancient ruins'), 'tribute and ruins notes shown');
// Tributes in a row merge into one line, and an alert is never pushed out by lesser notes.
const merged = await page.evaluate(() => {
    const g = window.game,
        w = g.w,
        q = w.players[2];
    g.note('Test alert', 'red');
    for (const r of ['wood', 'gold', 'stone']) {
        q.res[r] += 100;
        w.tribute(2, 1, r, 100);
    }
    const lines = [...document.querySelectorAll('#notes .note')]
        .map((n) => n.textContent)
        .filter((n) => n.includes('sent you'));
    for (let i = 0; i < 6; i++) g.note('Filler ' + i, '');
    return { lines, after: [...document.querySelectorAll('#notes .note')].map((n) => n.textContent) };
});
check(
    merged.lines.length === 1 && /70 wood, 70 gold, 70 stone/.test(merged.lines[0]),
    `tributes in a row merge into one note (${merged.lines[0]})`,
);
check(merged.after.includes('Test alert'), 'an alert is not pushed out by later notes');

// The view scrolls past the map, into black, until a map edge reaches the middle of the screen.
const edges = await page.evaluate(() => {
    const g = window.game,
        c = g.cam,
        N = g.w.n * 32,
        mid = () => ({ x: c.x + c.w / c.z / 2, y: c.y + (40 + (c.h - 168 - 40) / 2) / c.z });
    c.z = 1;
    c.x = c.y = -1e5;
    g.clampCam();
    const tl = mid();
    c.x = c.y = 1e5;
    g.clampCam();
    const br = mid();
    return { tl, br, N };
});
check(
    Math.abs(edges.tl.x) < 2 && Math.abs(edges.br.x - edges.N) < 2 && Math.abs(edges.tl.y) < 2 && Math.abs(edges.br.y - edges.N) < 2,
    `scrolling stops with a map edge at the middle of the screen (${Math.round(edges.tl.x)}, ${Math.round(edges.br.x)} of ${edges.N})`,
);
await done();
