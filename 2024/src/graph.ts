/*
 * Copyright (c) 2026 Bastiaan van der Plaat
 *
 * SPDX-License-Identifier: MIT
 */

import { $, esc, fmt } from './dom';
import { Sample, World } from './world';

export type Graph = 'score' | 'army' | 'vils';

// Post-game timeline: one line per player for the chosen measure, age-ups marked with dots.
export function drawGraph(w: World, key: Graph, hoverX?: number) {
    const cv = $<HTMLCanvasElement>('graph'),
        c = cv.getContext('2d')!;
    const W = cv.clientWidth || 600,
        H = cv.clientHeight || 220,
        dpr = Math.min(2, devicePixelRatio || 1);
    cv.width = W * dpr;
    cv.height = H * dpr;
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    const hist = w.hist,
        ps = w.active();
    const L = 40,
        R = 104,
        T = 12,
        B = 24,
        pw = W - L - R,
        ph = H - T - B;
    const tMax = Math.max(60, w.time),
        vMax = Math.max(5, ...hist.flatMap((h) => ps.map((p) => h[key][p.id] ?? 0)));
    const step = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000].find((s) => vMax / s <= 5)!,
        top = Math.ceil(vMax / step) * step;
    const X = (t: number) => L + (t / tMax) * pw,
        Y = (v: number) => T + ph - (v / top) * ph;
    c.font = '11px "Alegreya Sans", sans-serif';
    c.textBaseline = 'middle';
    // Recessive grid and axis labels.
    c.strokeStyle = 'rgba(255,240,210,0.1)';
    c.fillStyle = 'rgba(255,240,210,0.6)';
    c.lineWidth = 1;
    c.textAlign = 'right';
    for (let v = 0; v <= top; v += step) {
        c.beginPath();
        c.moveTo(L, Y(v) + 0.5);
        c.lineTo(L + pw, Y(v) + 0.5);
        c.stroke();
        c.fillText(String(v), L - 6, Y(v));
    }
    c.textAlign = 'center';
    const mStep = [1, 2, 5, 10, 15, 30, 60].find((m) => tMax / 60 / m <= 8)!;
    for (let m = 0; m * 60 <= tMax; m += mStep) c.fillText(`${m}m`, X(m * 60), H - B / 2 + 2);
    // Lines, then end labels nudged apart so names never overlap.
    const ends: { y: number; p: (typeof ps)[number]; v: number }[] = [];
    for (const p of ps) {
        const pts = hist.filter((h) => h[key][p.id] !== undefined);
        c.strokeStyle = p.color;
        c.lineWidth = 2;
        c.lineJoin = 'round';
        c.beginPath();
        pts.forEach((h, i) => (i ? c.lineTo : c.moveTo).call(c, X(h.t), Y(h[key][p.id])));
        c.stroke();
        // Age-up markers.
        p.stats.ages.forEach((t, age) => {
            if (t === undefined) return;
            const v = valueAt(hist, key, p.id, t);
            c.fillStyle = p.color;
            c.strokeStyle = 'rgba(20,14,8,0.9)';
            c.lineWidth = 2;
            c.beginPath();
            c.arc(X(t), Y(v), 4.5, 0, 7);
            c.fill();
            c.stroke();
            c.fillStyle = 'rgba(255,240,210,0.85)';
            c.fillText(['', 'II', 'III', 'IV'][age], X(t), Y(v) - 11);
        });
        const last = pts[pts.length - 1];
        if (last) ends.push({ y: Y(last[key][p.id]), p, v: last[key][p.id] });
    }
    ends.sort((a, b) => a.y - b.y);
    for (let i = 1; i < ends.length; i++) ends[i].y = Math.max(ends[i].y, ends[i - 1].y + 14);
    c.textAlign = 'left';
    for (const e of ends) {
        c.fillStyle = e.p.color;
        c.beginPath();
        c.arc(L + pw + 10, e.y, 4, 0, 7);
        c.fill();
        c.fillStyle = 'rgba(255,240,210,0.9)';
        c.fillText(e.p.name.length > 13 ? e.p.name.slice(0, 12) + '\u2026' : e.p.name, L + pw + 18, e.y);
    }
    // Hover: crosshair and a tooltip with every player's value at that time.
    const tip = $('graph-tip');
    if (hoverX === undefined || hoverX < L || hoverX > L + pw) {
        tip.classList.add('hidden');
        return;
    }
    const t = ((hoverX - L) / pw) * tMax;
    c.strokeStyle = 'rgba(255,240,210,0.45)';
    c.lineWidth = 1;
    c.beginPath();
    c.moveTo(hoverX + 0.5, T);
    c.lineTo(hoverX + 0.5, T + ph);
    c.stroke();
    const rows = ps.map((p) => ({ p, v: valueAt(hist, key, p.id, t) })).sort((a, b) => b.v - a.v);
    tip.innerHTML =
        `<b>${fmt(t)}</b>` +
        rows.map((r) => `<div><i style="background:${r.p.color}"></i>${esc(r.p.name)}: ${r.v}</div>`).join('');
    tip.classList.remove('hidden');
    tip.style.top = `${36 + T}px`;
    tip.style.left = `${hoverX > W / 2 ? hoverX - tip.offsetWidth - 12 : hoverX + 12}px`;
}

function valueAt(hist: Sample[], key: Graph, id: number, t: number) {
    let v = 0;
    for (const h of hist) {
        if (h.t > t + 0.01) break;
        v = h[key][id] ?? v;
    }
    return v;
}
