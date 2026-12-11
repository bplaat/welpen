/*
 * Copyright (c) 2026 Bastiaan van der Plaat
 *
 * SPDX-License-Identifier: MIT
 */

// Archery accuracy: npm run test:combat
// Shots fly to a point, so units crossing sideways dodge until Ballistics leads them; units standing still,
// charging the archer or running straight away are hit.
import { Unit } from '../src/entities';
import { World } from '../src/world';

const w = new World({
    seed: 4,
    map: 'arabia',
    size: 96,
    slots: [0, 1].map((i) => ({ human: false, civ: 'franks', color: i, team: 0, diff: 1, name: 'P' })),
    resources: 0,
    startAge: 0,
    reveal: 'all',
    popLimit: 200,
    victory: 'conquest',
});
for (const u of w.units) u.dead = true;
// An open stretch of ground (no trees, mines or animals in the way) for the archer and the target's runs.
const open = (tx: number, ty: number) => {
    for (let dy = -6; dy <= 6; dy++) for (let dx = -2; dx <= 6; dx++) if (!w.map.free(tx + dx, ty + dy)) return false;
    return true;
};
let tx = 30;
while (!open(tx, 30)) tx++;
const x = tx * 32,
    y = 30 * 32;

function trial(move: (k: Unit, i: number) => void, ballistics: boolean) {
    if (ballistics) w.players[1].techs.add('ballistics');
    else w.players[1].techs.delete('ballistics');
    const a = w.spawn('archer', 1, x, y),
        k = w.spawn('knight', 2, x + 120, y - 30);
    k.hp = 1e6;
    k.stance = 'stand'; // a target, not a fighter
    w.order(a, { type: 'attack', target: k });
    for (let i = 0; i < 30 * 20; i++) {
        move(k, i);
        w.update(1 / 30);
    }
    const hits = Math.round((1e6 - k.hp) / w.dmg(a, k));
    a.dead = k.dead = true;
    w.update(0);
    return hits;
}

const still = () => {};
const charge = (k: Unit, i: number) => {
    if (i % 15 === 0) {
        k.x = x + 125;
        k.y = y;
        w.order(k, { type: 'move', x: x + 40, y });
    }
};
const cross = (k: Unit, i: number) => {
    if (i % 75 === 0) w.order(k, { type: 'move', x: x + 110, y: k.y < y ? y + 140 : y - 140 });
};
const r = {
    still: trial(still, false),
    charge: trial(charge, false),
    cross: trial(cross, false),
    crossBallistics: trial(cross, true),
};
console.log('hits of 10 shots:', JSON.stringify(r));
const fail = [
    r.still >= 9 || 'still',
    r.charge >= 9 || 'charging',
    r.cross <= 3 || 'crossing without Ballistics',
    r.crossBallistics >= 7 || 'crossing with Ballistics',
].filter((v) => v !== true);
if (fail.length) throw new Error('unexpected accuracy: ' + fail.join(', '));
console.log('ok');
