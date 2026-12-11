/*
 * Copyright (c) 2026 Bastiaan van der Plaat
 *
 * SPDX-License-Identifier: MIT
 */

// Real world maps: coastlines, lakes and rivers of a real area, baked into realshapes.ts by tools/realmaps.ts.
// Listed by region: Europe and its parts, Africa, Asia and its parts.
import type { Biome } from './map';
import { REAL_SHAPES } from './realshapes';

// Each area is a square centered on lon/lat, `half` degrees of latitude from center to edge. `rivers` is the
// least important Natural Earth river rank drawn. The look is grassland unless given. `sea` are [lon, lat] outlines
// of water that is land today: as it was in the Middle Ages. `moves` shift the islands whose middle lies in a
// [west, south, east, north] box by dx, dy degrees, scaled around the box middle: the shapes are real, a few places
// are moved for a better game. `straits` are [lon, lat] lines kept open as sea when the coasts grow. `drop` boxes
// leave out the islands whose middle lies in them. With `isles` players start on every large landmass, across the sea
// from each other.
export const REAL_AREAS: Record<
    string,
    {
        name: string;
        desc: string;
        lon: number;
        lat: number;
        half: number;
        rivers: number;
        biome?: Biome;
        sea?: [number, number][][];
        moves?: { box: [number, number, number, number]; dx: number; dy: number; scale?: number }[];
        straits?: [number, number][][];
        drop?: [number, number, number, number][];
        isles?: boolean;
    }
> = {
    europe: {
        name: 'Europe',
        desc: 'The whole continent, from Iceland to the Black Sea.',
        lon: 12,
        lat: 50,
        half: 19,
        // Made to play better: Iceland closer.
        moves: [{ box: [-25, 63, -13, 67], dx: 8, dy: -3 }],
        straits: [
            [
                [-6.6, 35.95],
                [-4.6, 36.05],
            ],
        ],
        rivers: 3,
    },
    britain: {
        name: 'Britain',
        desc: 'Great Britain and Ireland, with Iceland out in the North Atlantic.',
        lon: -4.6,
        lat: 54.6,
        half: 4.6,
        // Made to play better: Iceland small and close, no Shetland.
        drop: [[-2.2, 59.7, -0.5, 61]],
        moves: [{ box: [-25, 63, -13, 67], dx: 8.7, dy: -6.7, scale: 0.45 }],
        rivers: 6,
    },
    scandinavia: {
        name: 'Scandinavia',
        desc: 'Norway, Sweden and Denmark around the cold Baltic and North Seas, with Iceland in the west.',
        lon: 13,
        lat: 62,
        half: 9.8,
        // Made to play better: Iceland smaller and closer, in the top left.
        moves: [{ box: [-25, 63, -13, 67], dx: 16, dy: 4.8, scale: 0.85 }],
        rivers: 5,
        biome: 'snow',
    },
    low_countries: {
        name: 'Low Countries',
        desc: 'The Netherlands, Belgium and Luxembourg: flat land of river deltas along the North Sea.',
        lon: 5.6,
        lat: 51.5,
        half: 2.0,
        rivers: 8,
        // The open Zuiderzee: no Afsluitdijk, Wieringermeer, Noordoostpolder or Flevoland yet.
        sea: [
            [
                [4.98, 52.94],
                [5.08, 53.02],
                [5.35, 53.1],
                [5.4, 53.04],
                [5.36, 52.89],
                [5.7, 52.84],
                [5.83, 52.79],
                [5.95, 52.73],
                [5.93, 52.66],
                [5.84, 52.58],
                [5.8, 52.45],
                [5.6, 52.35],
                [5.42, 52.27],
                [5.28, 52.29],
                [5.08, 52.34],
                [5.04, 52.45],
                [5.07, 52.54],
                [5.07, 52.63],
                [5.28, 52.69],
                [5.12, 52.76],
                [4.98, 52.79],
                [4.93, 52.87],
            ],
        ],
    },
    central_europe: {
        name: 'Central Europe',
        desc: 'The heart of the continent, from the North Sea and the Baltic to the Alps.',
        lon: 11,
        lat: 51.2,
        half: 5,
        rivers: 5,
    },
    france: {
        name: 'France',
        desc: 'Wide land between the Atlantic, the Channel and the Alps.',
        lon: 2.5,
        lat: 46.6,
        half: 4.8,
        rivers: 5,
    },
    iberia: {
        name: 'Iberia',
        desc: 'Spain and Portugal, a great dry peninsula between two seas.',
        lon: -3.7,
        lat: 40.1,
        half: 4.4,
        // Made to play better: the Balearics nearer the coast.
        moves: [{ box: [1, 38.5, 4.5, 40.2], dx: -1.3, dy: 0 }],
        rivers: 5,
        biome: 'desert',
    },
    italy: {
        name: 'Italy',
        desc: 'A long peninsula with Sicily, Sardinia and Corsica in the sea around it.',
        lon: 12.5,
        lat: 41.8,
        half: 5.3,
        // Made to play better: Sardinia nearer the coast, Corsica a little, Sicily clear of the mainland.
        moves: [
            { box: [8, 38.8, 9.9, 41.3], dx: 0.6, dy: 0 },
            { box: [8.4, 41.3, 9.7, 43.1], dx: 0.15, dy: 0 },
            { box: [12.3, 36.5, 15.7, 38.4], dx: -0.6, dy: -0.3 },
        ],
        rivers: 5,
    },
    byzantium: {
        name: 'Byzantium',
        desc: 'Greece and Anatolia around the Aegean, with the Black Sea and Crimea in the north.',
        lon: 29,
        lat: 40.4,
        half: 5.6,
        rivers: 5,
    },
    africa: {
        name: 'Africa',
        desc: 'The whole continent, with the Mediterranean in the north.',
        lon: 18,
        lat: 2,
        half: 36,
        rivers: 2,
        biome: 'desert',
    },
    asia: {
        name: 'Asia',
        desc: 'The largest continent, from the Caspian Sea to the Pacific coast.',
        lon: 95,
        lat: 38,
        half: 36,
        rivers: 2,
    },
    holy_land: {
        name: 'Holy Land',
        desc: 'The coast of the Levant, the Sinai and the Nile delta.',
        lon: 35.8,
        lat: 32,
        half: 4.2,
        rivers: 6,
        biome: 'desert',
    },
    china: {
        name: 'China',
        desc: 'The great river plains of the Yellow River and the Yangtze, with Taiwan and Hainan offshore.',
        lon: 108,
        lat: 32,
        half: 13,
        rivers: 4,
    },
    japan: {
        name: 'Japan',
        desc: 'The islands of Japan across the sea from Korea. Win the sea between them.',
        lon: 133,
        lat: 37.5,
        half: 8.2,
        rivers: 6,
        isles: true,
        // Made to play better: Japan a little bigger.
        moves: [{ box: [129.5, 30, 146.5, 46], dx: -0.6, dy: -0.6, scale: 1.12 }],
    },
};

// [lon, lat] to map units (0..1 across the area, north up).
export const projector = (a: { lon: number; lat: number; half: number }) => {
    const k = Math.cos((a.lat * Math.PI) / 180);
    return ([lon, lat]: [number, number]): [number, number] => [
        ((lon - a.lon) * k + a.half) / (2 * a.half),
        (a.lat - lat + a.half) / (2 * a.half),
    ];
};

// Shapes stored as text: two base-64 digits per coordinate, over -0.0625..1.0625 of the map, a space between shapes.
const ABC = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
export const encodeShapes = (shapes: [number, number][][]) =>
    shapes
        .map((s) =>
            s
                .flat()
                .map((v) => {
                    const q = Math.max(0, Math.min(4095, Math.round(((v + 0.0625) / 1.125) * 4095)));
                    return ABC[q >> 6] + ABC[q & 63];
                })
                .join(''),
        )
        .join(' ');
// Shapes as flat [x0, y0, x1, y1, ...] lists in map units.
export const decodeShapes = (s: string): number[][] =>
    s
        ? s.split(' ').map((p) => {
              const out: number[] = [];
              for (let i = 0; i < p.length; i += 2)
                  out.push(((ABC.indexOf(p[i]) * 64 + ABC.indexOf(p[i + 1])) / 4095) * 1.125 - 0.0625);
              return out;
          })
        : [];

// Even-odd fill of shapes over the tile centers of an n x n map (land rings together, so its holes stay open).
const fill = (shapes: number[][], n: number, into: Uint8Array, v: number) => {
    for (let y = 0; y < n; y++) {
        const py = (y + 0.5) / n,
            xs: number[] = [];
        for (const s of shapes)
            for (let i = 0, m = s.length / 2; i < m; i++) {
                const ax = s[i * 2],
                    ay = s[i * 2 + 1],
                    bx = s[((i + 1) % m) * 2],
                    by = s[((i + 1) % m) * 2 + 1];
                if (ay > py !== by > py) xs.push(ax + ((py - ay) / (by - ay)) * (bx - ax));
            }
        xs.sort((a, b) => a - b);
        for (let k = 0; k + 1 < xs.length; k += 2)
            for (let x = Math.max(0, Math.ceil(xs[k] * n - 0.5)); x < n && (x + 0.5) / n < xs[k + 1]; x++)
                into[y * n + x] = v;
    }
};

// Every tile along a polyline (flat [x0, y0, x1, y1, ...] in map units).
const trace = (s: number[], n: number, at: (i: number) => void) => {
    for (let i = 0; i + 3 < s.length; i += 2) {
        const steps = Math.ceil(Math.hypot(s[i + 2] - s[i], s[i + 3] - s[i + 1]) * n * 3) + 1;
        for (let t = 0; t <= steps; t++) {
            const x = Math.floor((s[i] + ((s[i + 2] - s[i]) * t) / steps) * n),
                y = Math.floor((s[i + 1] + ((s[i + 3] - s[i + 1]) * t) / steps) * n);
            if (x >= 0 && y >= 0 && x < n && y < n) at(y * n + x);
        }
    }
};

// 0 = land, 1 = sea or lake, 2 = river.
export function realWater(key: string, n: number) {
    const shapes = REAL_SHAPES[key],
        out = new Uint8Array(n * n).fill(1);
    fill(decodeShapes(shapes.land), n, out, 0);
    // Coasts a tile out: more land and narrower seas to play on, the shapes still as they are.
    const sea = out.slice();
    for (let y = 0; y < n; y++)
        for (let x = 0; x < n; x++)
            if (
                sea[y * n + x] &&
                ((x > 0 && !sea[y * n + x - 1]) ||
                    (x < n - 1 && !sea[y * n + x + 1]) ||
                    (y > 0 && !sea[(y - 1) * n + x]) ||
                    (y < n - 1 && !sea[(y + 1) * n + x]))
            )
                out[y * n + x] = 0;
    for (const lake of decodeShapes(shapes.lakes)) fill([lake], n, out, 1); // one by one: they may overlap
    for (const s of decodeShapes(shapes.rivers)) trace(s, n, (i) => out[i] === 0 && (out[i] = 2));
    // Straits the coasts grew shut are opened again, two tiles wide.
    const proj = projector(REAL_AREAS[key]);
    for (const line of REAL_AREAS[key].straits ?? [])
        trace(line.flatMap(proj), n, (i) => {
            const x = i % n,
                y = (i / n) | 0;
            for (const [dx, dy] of [
                [0, 0],
                [1, 0],
                [0, 1],
                [1, 1],
            ])
                if (x + dx < n && y + dy < n) out[i + dy * n + dx] = 1;
        });
    return out;
}
