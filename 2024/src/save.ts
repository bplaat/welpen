/*
 * Copyright (c) 2026 Bastiaan van der Plaat
 *
 * SPDX-License-Identifier: MIT
 */

// Saved games: the whole object graph (world, entities, AIs) is written as a table of objects
// that point at each other by index, so shared references and cycles survive a round trip.
import { AI } from './ai';
import { Building, idState, Resource, setIdState, Unit } from './entities';
import { GameMap } from './map';
import { rng } from './util';
import { World } from './world';

const PROTOS: Record<string, object> = {
    Unit: Unit.prototype,
    Building: Building.prototype,
    Resource: Resource.prototype,
    World: World.prototype,
    GameMap: GameMap.prototype,
    AI: AI.prototype,
};
const SKIP: Record<string, readonly string[]> = { GameMap: GameMap.TRANSIENT, World: ['listeners', 'hash', 'resGrid'] };
const TYPED: Record<string, new (b: ArrayBuffer) => ArrayBufferView> = {
    Uint8Array,
    Int32Array,
    Uint32Array,
    Float32Array,
    Float64Array,
};

type Json = null | boolean | number | string | Json[] | { [k: string]: Json };
interface Entry {
    c: string;
    v: Json;
}

function b64(bytes: Uint8Array) {
    let s = '';
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(s);
}
function unb64(s: string) {
    const bin = atob(s),
        out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
}

export function pack(root: unknown): string {
    const ids = new Map<object, number>(),
        table: Entry[] = [],
        work: object[] = [];
    const ref = (o: object) => {
        let i = ids.get(o);
        if (i === undefined) {
            i = table.length;
            ids.set(o, i);
            table.push({ c: '', v: null });
            work.push(o);
        }
        return { $r: i };
    };
    const val = (v: unknown): Json | undefined => {
        if (typeof v === 'number') return Number.isFinite(v) ? v : { $n: String(v) };
        if (v === null || typeof v === 'string' || typeof v === 'boolean') return v;
        if (typeof v === 'function') return 's' in v ? { $rng: (v as { s: number }).s } : undefined;
        if (typeof v === 'object') return ref(v);
        return undefined;
    };
    const top = val(root);
    while (work.length) {
        const o = work.pop()!,
            e = table[ids.get(o)!];
        if (Array.isArray(o)) {
            e.c = 'A';
            e.v = o.map((x) => val(x) ?? null);
        } else if (o instanceof Set) {
            e.c = 'Set';
            e.v = [...o].map((x) => val(x) ?? null);
        } else if (o instanceof Map) {
            e.c = 'Map';
            e.v = [...o].map(([k, x]) => [val(k) ?? null, val(x) ?? null]);
        } else if (ArrayBuffer.isView(o)) {
            e.c = o.constructor.name;
            e.v = b64(new Uint8Array(o.buffer, o.byteOffset, o.byteLength));
        } else {
            const proto = Object.getPrototypeOf(o),
                name = Object.keys(PROTOS).find((k) => PROTOS[k] === proto) ?? '';
            if (!name && proto !== Object.prototype) throw new Error('Cannot save ' + proto?.constructor?.name);
            const skip = SKIP[name] ?? [],
                fields: { [k: string]: Json } = {};
            for (const [k, x] of Object.entries(o)) {
                if (skip.includes(k)) continue;
                const j = val(x);
                if (j !== undefined) fields[k] = j;
            }
            e.c = name || 'O';
            e.v = fields;
        }
    }
    return JSON.stringify({ root: top, table });
}

export function unpack<T>(text: string): T {
    const { root, table } = JSON.parse(text) as { root: Json; table: Entry[] };
    const objs = table.map((e) => {
        if (e.c === 'A') return [];
        if (e.c === 'Set') return new Set();
        if (e.c === 'Map') return new Map();
        if (TYPED[e.c]) {
            const b = unb64(e.v as string);
            return new TYPED[e.c](b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
        }
        return Object.create(PROTOS[e.c] ?? Object.prototype);
    });
    const val = (j: Json): unknown => {
        if (j === null || typeof j !== 'object' || Array.isArray(j)) return j;
        if ('$r' in j) return objs[j.$r as number];
        if ('$n' in j) return Number(j.$n);
        if ('$rng' in j) return rng(j.$rng as number);
        return j;
    };
    table.forEach((e, i) => {
        const o = objs[i];
        if (e.c === 'A') (o as unknown[]).push(...(e.v as Json[]).map(val));
        else if (e.c === 'Set') for (const x of e.v as Json[]) (o as Set<unknown>).add(val(x));
        else if (e.c === 'Map')
            for (const [k, x] of e.v as [Json, Json][]) (o as Map<unknown, unknown>).set(val(k), val(x));
        else if (!TYPED[e.c])
            for (const [k, x] of Object.entries(e.v as object)) (o as Record<string, unknown>)[k] = val(x);
    });
    return val(root) as T;
}

// ---------- game snapshots ----------
export interface Snapshot {
    w: World;
    ais: AI[];
    ui: { cam: { x: number; y: number; z: number }; groups: [string, unknown[]][] };
}

export function snapshot(s: Snapshot) {
    return pack({ v: 1, ids: idState(), ...s });
}

export function restore(text: string): Snapshot {
    const d = unpack<Snapshot & { v: number; ids: { nextId: number; s: number } }>(text);
    if (d.v !== 1) throw new Error('Unknown save version');
    setIdState(d.ids);
    d.w.revive();
    return d;
}

// gzip + base64 keeps an 8-player save well inside browser storage limits.
async function pipe(data: Uint8Array, t: CompressionStream | DecompressionStream) {
    return new Uint8Array(await new Response(new Blob([data as BlobPart]).stream().pipeThrough(t)).arrayBuffer());
}
export async function compress(text: string) {
    return b64(await pipe(new TextEncoder().encode(text), new CompressionStream('gzip')));
}
export async function decompress(data: string) {
    return new TextDecoder().decode(await pipe(unb64(data), new DecompressionStream('gzip')));
}

// ---------- browser storage ----------
export interface SaveInfo {
    id: string;
    name: string;
    date: number;
}
const MAX_SAVES = 8,
    INDEX = 'cc-saves',
    KEY = (id: string) => 'cc-save-' + id;

export function listSaves(): SaveInfo[] {
    try {
        return JSON.parse(localStorage.getItem(INDEX) ?? '[]');
    } catch {
        return [];
    }
}

// Throws when storage is unavailable or full; the caller then offers a file download.
export function storeSave(name: string, data: string) {
    const date = Date.now(),
        list = listSaves(),
        removed = new Map<string, string>();
    let id = date.toString(36);
    while (localStorage.getItem(KEY(id)) !== null) id += '-';
    // Keep the old index and any evicted data until both writes succeed.
    for (;;) {
        try {
            localStorage.setItem(KEY(id), data);
            const next = [{ id, name, date }, ...list];
            localStorage.setItem(INDEX, JSON.stringify(next.slice(0, MAX_SAVES)));
            break;
        } catch (e) {
            localStorage.removeItem(KEY(id));
            const old = e instanceof DOMException && e.name === 'QuotaExceededError' && list.pop();
            if (!old) {
                for (const [key, value] of removed) localStorage.setItem(key, value);
                throw e;
            }
            const key = KEY(old.id),
                value = localStorage.getItem(key);
            if (value !== null) removed.set(key, value);
            localStorage.removeItem(key);
        }
    }
    for (const old of list.slice(MAX_SAVES - 1)) localStorage.removeItem(KEY(old.id));
}

export function readSave(id: string) {
    return localStorage.getItem(KEY(id));
}

export function deleteSave(id: string) {
    localStorage.removeItem(KEY(id));
    localStorage.setItem(INDEX, JSON.stringify(listSaves().filter((s) => s.id !== id)));
}
