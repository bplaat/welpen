/*
 * Copyright (c) 2026 Bastiaan van der Plaat
 *
 * SPDX-License-Identifier: MIT
 */

// Balance report from many headless AI-vs-AI 1v1 games, run in parallel worker processes.
// npm run balance -- [games=224] [minutes=40]
// Civ games pit two Standard AIs on rotating land maps, so the civilization is the main difference;
// a smaller set checks that each difficulty beats the one below it.
import { fork } from 'node:child_process';
import { cpus } from 'node:os';
import { fileURLToPath } from 'node:url';
import { AI } from '../src/ai';
import { CIVS } from '../src/defs';
import { NAVAL } from '../src/map';
import { World } from '../src/world';

interface Game {
    i: number;
    seed: number;
    map: string;
    civs: [string, string];
    diffs: [number, number];
}
interface Result extends Game {
    winner: 0 | 1 | -1;
    how: 'conquest' | 'score' | 'draw';
    mins: number;
}

const CIV_KEYS = Object.keys(CIVS);
const MAPS_1V1 = [
    'arabia',
    'black_forest',
    'gold_rush',
    'arena',
    'highland',
    'rivers',
    'oasis',
    'lakes',
    'continental',
    'baltic',
];
const games = Number(process.argv[2] ?? 224),
    mins = Number(process.argv[3] ?? 40);

function plan(): Game[] {
    const out: Game[] = [];
    const pairs: [string, string][] = [];
    for (const a of CIV_KEYS) for (const b of CIV_KEYS) if (a !== b) pairs.push([a, b]); // both sides of every matchup
    for (let i = 0; i < games; i++)
        out.push({
            i,
            seed: 9000 + i,
            map: MAPS_1V1[i % MAPS_1V1.length],
            civs: pairs[i % pairs.length],
            diffs: [1, 1],
        });
    // Difficulty ladder: Hard vs Standard and Standard vs Easy, sides alternating, mirror civs.
    for (let k = 0; k < 24; k++) {
        const civ = CIV_KEYS[k % CIV_KEYS.length],
            hi = k < 12 ? 2 : 1,
            d: [number, number] = k % 2 ? [hi, hi - 1] : [hi - 1, hi];
        out.push({ i: games + k, seed: 7000 + k, map: MAPS_1V1[k % 4], civs: [civ, civ], diffs: d });
    }
    return out;
}

function play(g: Game): Result {
    const slots = g.civs.map((civ, i) => ({
        human: false,
        civ,
        color: i,
        team: 0,
        diff: g.diffs[i],
        name: `P${i + 1}`,
    }));
    const w = new World({
        seed: g.seed,
        map: g.map,
        size: 96 + (NAVAL.has(g.map) ? 16 : 0),
        slots,
        resources: 0,
        startAge: 0,
        reveal: 'normal',
        popLimit: 200,
        victory: 'conquest',
    });
    w.vis.fill(1);
    const ais = w.active().map((p) => new AI(w, p.id, p.diff));
    for (let i = 0; i < mins * 60 * 30 && !w.over; i++) {
        for (const a of ais) a.update(1 / 30);
        w.update(1 / 30);
    }
    const [a, b] = [w.players[1], w.players[2]];
    const t = Math.round(w.time / 60);
    if (a.defeated !== b.defeated) return { ...g, winner: a.defeated ? 1 : 0, how: 'conquest', mins: t };
    const sa = w.score(a),
        sb = w.score(b);
    if (Math.abs(sa - sb) < Math.max(sa, sb) * 0.05) return { ...g, winner: -1, how: 'draw', mins: t };
    return { ...g, winner: sa > sb ? 0 : 1, how: 'score', mins: t };
}

if (process.env.BALANCE_WORKER) {
    const [k, n] = process.env.BALANCE_WORKER.split('/').map(Number);
    for (const g of plan()) if (g.i % n === k) process.send!(play(g));
} else {
    const all = plan(),
        n = Math.max(1, Math.min(all.length, cpus().length - 2)),
        results: Result[] = [];
    const t0 = Date.now();
    await Promise.all(
        Array.from(
            { length: n },
            (_, k) =>
                new Promise<void>((done, fail) => {
                    const child = fork(fileURLToPath(import.meta.url), process.argv.slice(2), {
                        env: { ...process.env, BALANCE_WORKER: `${k}/${n}` },
                        execArgv: process.execArgv,
                    });
                    child.on('message', (r) => {
                        results.push(r as Result);
                        if (results.length % 20 === 0)
                            console.error(
                                `${results.length}/${all.length} games, ${Math.round((Date.now() - t0) / 1000)}s`,
                            );
                    });
                    child.on('exit', (code) => (code ? fail(new Error(`worker ${k} exited with ${code}`)) : done()));
                }),
        ),
    );
    const pct = (w: number, n: number) => `${n ? Math.round((w / n) * 100) : 0}%`.padStart(4);
    const civ = results.filter((r) => r.diffs[0] === r.diffs[1]);
    console.log(
        `\n${civ.length} civ games (${civ.filter((r) => r.how === 'conquest').length} conquest, ${civ.filter((r) => r.how === 'score').length} on score after ${mins}m, ${civ.filter((r) => r.how === 'draw').length} draws), avg ${Math.round(civ.reduce((a, r) => a + r.mins, 0) / civ.length)}m\n`,
    );
    // Only a conquest is a win: a game still open at the time limit counts half for each side.
    console.log('civilization   win rate  conquests won  games');
    const rate = CIV_KEYS.map((c) => {
        const mine = civ.filter((r) => r.civs.includes(c));
        const won = mine.filter((r) => r.how === 'conquest' && r.civs[r.winner as 0 | 1] === c).length;
        return { c, w: won + mine.filter((r) => r.how !== 'conquest').length / 2, won, n: mine.length };
    }).sort((a, b) => b.w / b.n - a.w / a.n);
    for (const r of rate)
        console.log(`${CIVS[r.c].name.padEnd(14)} ${pct(r.w, r.n)}      ${String(r.won).padStart(4)}          ${r.n}`);
    const leads = civ.filter((r) => r.how === 'score');
    console.log(`
ahead on score at the limit (not counted as wins): ${leads.length} games`);
    const side = civ.filter((r) => r.how === 'conquest');
    console.log(
        `player 1 side wins ${pct(side.filter((r) => r.winner === 0).length, side.length)} of conquests (start position check)`,
    );
    console.log('\nmap            conquests  avg min');
    for (const m of MAPS_1V1) {
        const g = civ.filter((r) => r.map === m);
        if (g.length)
            console.log(
                `${m.padEnd(14)} ${pct(g.filter((r) => r.how === 'conquest').length, g.length)}       ${Math.round(g.reduce((a, r) => a + r.mins, 0) / g.length)}`,
            );
    }
    console.log('\ndifficulty     higher wins');
    for (const [hi, name] of [
        [2, 'Hard vs Std'],
        [1, 'Std vs Easy'],
    ] as const) {
        const g = results.filter((r) => r.diffs[0] !== r.diffs[1] && Math.max(...r.diffs) === hi && r.winner >= 0);
        console.log(
            `${name.padEnd(14)} ${pct(g.filter((r) => r.diffs[r.winner as 0 | 1] === hi).length, g.length)} of ${g.length}`,
        );
    }
    console.log(`\n${Math.round((Date.now() - t0) / 1000)}s on ${n} workers`);
}
