/*
 * Copyright (c) 2026 Bastiaan van der Plaat
 *
 * SPDX-License-Identifier: MIT
 */

// Headless AI-only simulation to smoke test the game logic: npm run sim -- [seed] [minutes] [map] [players]
import { AI } from '../src/ai';
import { NAVAL } from '../src/map';
import { World } from '../src/world';

const seed = Number(process.argv[2] ?? 7),
    mins = Number(process.argv[3] ?? 20),
    map = process.argv[4] ?? 'arabia',
    np = Number(process.argv[5] ?? 2);
const slots = Array.from({ length: np }, (_, i) => ({
    human: false,
    civ: ['britons', 'byzantines', 'franks', 'japanese', 'mongols', 'persians', 'teutons', 'vikings'][(i + seed) % 8],
    color: i,
    team: np > 3 ? (i % 2) + 1 : 0,
    diff: i % 3,
    name: `P${i + 1}`,
}));
const w = new World({
    seed,
    map,
    size: (np <= 2 ? 96 : np <= 4 ? 120 : 160) + (NAVAL.has(map) ? 16 : 0),
    slots,
    resources: 0,
    startAge: 0,
    reveal: 'normal',
    popLimit: 200,
    victory: 'standard',
});
w.vis.fill(1); // player 1 is an AI here: let it build anywhere like the others
const ais = w.active().map((p) => new AI(w, p.id, p.diff));
let end = '';
w.on((e) => {
    if (e.type === 'end') end = `${e.reason} human-side-won=${e.win}`;
    if (e.type === 'defeated') console.log(`  P${e.owner} defeated at ${Math.round(w.time / 60)}m`);
});
const t0 = Date.now();
for (let i = 0; i < mins * 60 * 30 && !w.over; i++) {
    for (const a of ais) a.update(1 / 30);
    w.update(1 / 30);
    if (i % (5 * 60 * 30) === 0) {
        console.log(
            `${Math.round(w.time / 60)}m ` +
                w
                    .active()
                    .map((p) => {
                        const u = w.units.filter((x) => x.owner === p.id),
                            v = u.filter((x) => x.type === 'villager').length;
                        return `P${p.id}:a${p.age} v${v} m${u.length - v} b${w.blds.filter((b) => b.owner === p.id).length}`;
                    })
                    .join(' ') +
                ` wolves${w.units.filter((u) => u.type === 'wolf').length}`,
        );
    }
}
console.log(`end: ${end || 'none'} t=${Math.round(w.time)}s real=${Date.now() - t0}ms`);
