/*
 * Copyright (c) 2026 Bastiaan van der Plaat
 *
 * SPDX-License-Identifier: MIT
 */

// Seeded generator; its state lives in .s so a saved game can restore it.
export function rng(seed: number) {
    const f = Object.assign(
        () => {
            const t0 = (f.s = (f.s + 0x6d2b79f5) >>> 0);
            let t = Math.imul(t0 ^ (t0 >>> 15), t0 | 1);
            t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
            return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
        },
        { s: seed >>> 0 },
    );
    return f;
}

export type Rand = ReturnType<typeof rng>;

// Fractal value noise on an n x n grid, values in 0..1.
export function noise(n: number, r: Rand, scales = [16, 8, 4]) {
    const out = new Float32Array(n * n);
    let total = 0;
    for (const [i, sc] of scales.entries()) {
        const amp = 1 / (i + 1);
        total += amp;
        const g = Math.ceil(n / sc) + 2;
        const grid = Array.from({ length: g * g }, r);
        for (let y = 0; y < n; y++)
            for (let x = 0; x < n; x++) {
                const gx = x / sc,
                    gy = y / sc;
                const x0 = Math.floor(gx),
                    y0 = Math.floor(gy);
                const fx = smooth(gx - x0),
                    fy = smooth(gy - y0);
                const a = grid[y0 * g + x0],
                    b = grid[y0 * g + x0 + 1];
                const c = grid[(y0 + 1) * g + x0],
                    d = grid[(y0 + 1) * g + x0 + 1];
                out[y * n + x] += amp * lerp(lerp(a, b, fx), lerp(c, d, fx), fy);
            }
    }
    for (let i = 0; i < out.length; i++) out[i] /= total;
    return out;
}

const smooth = (t: number) => t * t * (3 - 2 * t);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
export const dist = (ax: number, ay: number, bx: number, by: number) => Math.hypot(ax - bx, ay - by);

// Lighten (f > 0) or darken (f < 0) a #rrggbb color; returns #rrggbb so results can be shaded again.
export function shade(hex: string, f: number) {
    const n = parseInt(hex.slice(1), 16);
    const ch = (v: number) => clamp(Math.round(f < 0 ? v * (1 + f) : v + (255 - v) * f), 0, 255);
    return '#' + ((ch(n >> 16) << 16) | (ch((n >> 8) & 255) << 8) | ch(n & 255)).toString(16).padStart(6, '0');
}

// Binary min-heap keyed by a float score array.
export class Heap {
    private a: number[] = [];
    constructor(private score: Float32Array) {}
    get size() {
        return this.a.length;
    }
    get top() {
        return this.a[0];
    }
    push(v: number) {
        const a = this.a,
            s = this.score;
        a.push(v);
        let i = a.length - 1;
        while (i > 0) {
            const p = (i - 1) >> 1;
            if (s[a[p]] <= s[v]) break;
            a[i] = a[p];
            i = p;
        }
        a[i] = v;
    }
    pop() {
        const a = this.a,
            s = this.score;
        const top = a[0],
            last = a.pop()!;
        if (a.length) {
            let i = 0;
            for (;;) {
                const l = 2 * i + 1,
                    r = l + 1;
                let m = i,
                    mv = last;
                if (l < a.length && s[a[l]] < s[mv]) {
                    m = l;
                    mv = a[l];
                }
                if (r < a.length && s[a[r]] < s[mv]) {
                    m = r;
                    mv = a[r];
                }
                if (m === i) break;
                a[i] = a[m];
                i = m;
            }
            a[i] = last;
        }
        return top;
    }
}
