/*
 * Copyright (c) 2026 Bastiaan van der Plaat
 *
 * SPDX-License-Identifier: MIT
 */

// Save/load round trip: a game loaded from a save must play on exactly like the original.
// npm run test:save -- [seed] [map] [players]
import { AI } from '../src/ai';
import { compress, decompress, restore, snapshot } from '../src/save';
import { World } from '../src/world';

const seed = Number(process.argv[2] ?? 3),
    map = process.argv[3] ?? 'arabia',
    np = Number(process.argv[4] ?? 4);
const civs = ['britons', 'byzantines', 'franks', 'japanese', 'mongols', 'persians', 'teutons', 'vikings'];
const slots = Array.from({ length: np }, (_, i) => ({
    human: false,
    civ: civs[(i * 3 + seed) % civs.length],
    color: i,
    team: (i % 2) + 1,
    diff: 2,
    name: `P${i + 1}`,
}));
const w = new World({
    seed,
    map,
    size: 120,
    slots,
    resources: 1,
    startAge: 2,
    reveal: 'normal',
    popLimit: 200,
    victory: 'conquest',
});
w.vis.fill(1);
const ais = w.active().map((p) => new AI(w, p.id, p.diff));
const run = (w: World, ais: AI[], secs: number) => {
    for (let i = 0; i < secs * 30 && !w.over; i++) {
        for (const a of ais) a.update(1 / 30);
        w.update(1 / 30);
    }
};
const state = (w: World) =>
    JSON.stringify([
        w.time,
        w.units.map((u) => [u.id, u.type, Math.round(u.x * 100), Math.round(u.y * 100), u.hp, u.order.type]),
        w.blds.map((b) => [b.id, b.hp]),
        w.players.map((p) => p.res),
        w.rand.s,
    ]);

run(w, ais, 8 * 60);
const t0 = Date.now();
const text = snapshot({ w, ais, ui: { cam: { x: 0, y: 0, z: 1 }, groups: [] } });
const zipped = await compress(text);
const copy = restore(await decompress(zipped));
console.log(
    `saved ${w.units.length} units, ${w.blds.length} buildings: json ${(text.length / 1024).toFixed(0)} KB, stored ${(zipped.length / 1024).toFixed(0)} KB, ${Date.now() - t0} ms`,
);
if (state(copy.w) !== state(w)) throw new Error('restored state differs');
// Restoring resets the shared id counter and random stream to the save point, so run the copy first,
// then rewind again and run the original from the same point.
run(copy.w, copy.ais, 6 * 60);
const after = state(copy.w);
restore(text); // rewind ids and the entity random stream for the original
run(w, ais, 6 * 60);
if (state(w) !== after) throw new Error('loaded game diverged from the original');
console.log(`identical after 6 more minutes (t=${Math.round(w.time)}s, ${w.units.length} units, over=${w.over})`);
