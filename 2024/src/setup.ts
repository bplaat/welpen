/*
 * Copyright (c) 2026 Bastiaan van der Plaat
 *
 * SPDX-License-Identifier: MIT
 */

import { CIVS, COLORS, UNITS } from './defs';
import { $, esc } from './dom';
import { BIOMES, MAPS, NAVAL } from './map';
import { Settings, Slot, World } from './world';

const AI_NAMES = [
    'King Aldric',
    'Queen Matilda',
    'Baron Godfrey',
    'Lady Isolde',
    'Duke Ragnar',
    'Count Odo',
    'Empress Theodora',
    'Lord Percival',
];
const SIZES: Record<string, number> = { tiny: 96, small: 120, medium: 144, large: 176, huge: 208, giant: 256 };
const REAL_SIZE = SIZES.giant; // a real map is one fixed picture of the area (shown in the "Fixed" size option)
const DIFFS = ['Easy', 'Standard', 'Hard'];

// 'human' | 'closed' | AI difficulty 0..2
export type SlotType = 'human' | 'closed' | number;
export interface SetupSlot {
    type: SlotType;
    civ: string;
    color: number;
    team: number;
}
export function defaultSetup() {
    return {
        slots: Array.from(
            { length: 8 },
            (_, i): SetupSlot => ({
                type: i === 0 ? 'human' : i === 1 ? 1 : 'closed',
                civ: 'random',
                color: i,
                team: 0,
            }),
        ),
        map: 'arabia',
        size: 'auto',
        resources: 0,
        startAge: 0,
        reveal: 'normal' as Settings['reveal'],
        popLimit: 200,
        victory: 'standard' as Settings['victory'],
        seed: Math.floor(Math.random() * 1e9),
    };
}
export type SetupState = ReturnType<typeof defaultSetup>;

// The map to play (Random picks a random map, not a real one) and its size in tiles.
const mapOf = (st: SetupState) => {
    const keys = Object.keys(MAPS).filter((k) => !MAPS[k].real);
    return st.map === 'random' ? keys[st.seed % keys.length] : st.map;
};
const autoSize = (map: string, players: number) =>
    MAPS[map].real
        ? REAL_SIZE
        : (players <= 2 ? 120 : players <= 4 ? 144 : players <= 6 ? 176 : 200) + (NAVAL.has(map) ? 16 : 0);

export function settingsOf(st: SetupState): Settings {
    const r = Math.random;
    const active = st.slots.filter((x) => x.type !== 'closed');
    const pick = <T>(a: T[]) => a[Math.floor(r() * a.length)];
    const map = mapOf(st);
    const size = (!MAPS[map].real && SIZES[st.size]) || autoSize(map, active.length);
    let ai = 0;
    const slots: Slot[] = active.map((x) => ({
        human: x.type === 'human',
        civ: x.civ === 'random' ? pick(Object.keys(CIVS)) : x.civ,
        color: x.color,
        team: x.team,
        diff: typeof x.type === 'number' ? x.type : 1,
        name: x.type === 'human' ? 'You' : AI_NAMES[(st.seed + ai++) % AI_NAMES.length],
    }));
    return {
        seed: st.seed,
        map,
        size,
        slots,
        resources: st.resources,
        startAge: st.startAge,
        reveal: st.reveal,
        popLimit: st.popLimit,
        victory: st.victory,
    };
}
// Setup screen map preview: the world's minimap with mines, relics and numbered start spots.
export function drawPreview(w: World, mini: HTMLCanvasElement, st: SetupState) {
    const cv = $<HTMLCanvasElement>('preview'),
        c = cv.getContext('2d')!;
    const size = cv.clientWidth || 220,
        dpr = Math.min(2, devicePixelRatio || 1);
    cv.width = cv.height = size * dpr;
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.imageSmoothingEnabled = true;
    c.drawImage(mini, 0, 0, size, size);
    const k = size / w.n;
    for (const r of w.res) {
        if (r.type !== 'gold' && r.type !== 'stone' && r.type !== 'relic') continue;
        c.fillStyle = r.type === 'gold' ? '#ffd84a' : r.type === 'relic' ? '#fff' : '#c9cdd2';
        c.fillRect(r.tx * k, r.ty * k, Math.max(1.5, k), Math.max(1.5, k));
    }
    for (const b of w.blds) {
        c.fillStyle = w.players[b.owner].color;
        c.fillRect(b.tx * k, b.ty * k, Math.max(1.5, b.def.size * k), Math.max(1.5, b.def.size * k));
    }
    for (const p of w.active()) {
        const s = w.starts[p.id],
            x = (s.tx + 2) * k,
            y = (s.ty + 2) * k;
        c.fillStyle = p.color;
        c.strokeStyle = '#fff';
        c.lineWidth = 2;
        c.beginPath();
        c.arc(x, y, 9, 0, 7);
        c.fill();
        c.stroke();
        c.fillStyle = '#fff';
        c.font = '800 11px "Alegreya Sans", sans-serif';
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        c.fillText(
            p.human
                ? '\u2605'
                : String(st.slots.findIndex((x) => x.color === COLORS.findIndex((cc) => cc.color === p.color)) + 1),
            x,
            y + 0.5,
        );
    }
    const m = MAPS[w.cfg.map];
    $('map-desc').innerHTML =
        `<b>${esc(m.name)}</b> &middot; ${BIOMES[w.map.biome]} &middot; ${w.n}&times;${w.n} &middot; ${w.active().length} players<br>${esc(m.desc)}`;
}
// Build the player table of the setup screen.
export function renderSetup(st: SetupState) {
    const opt = (v: string | number, label: string, cur: string | number) =>
        `<option value="${v}" ${String(v) === String(cur) ? 'selected' : ''}>${esc(label)}</option>`;
    $('slots').innerHTML = st.slots
        .map((x, i) => {
            const off = x.type === 'closed';
            return `<div class="prow ${off ? 'closed' : ''}" data-s="${i}">
      <span class="num" style="background:${COLORS[x.color].color}">${i + 1}</span>
      <select data-f="type" aria-label="Player ${i + 1}" ${i === 0 ? 'disabled' : ''}>${i === 0 ? opt('human', 'You', 'human') : opt('closed', 'Closed', x.type) + DIFFS.map((d, k) => opt(k, `AI: ${d}`, x.type)).join('')}</select>
      <select data-f="civ" aria-label="Civilization" ${off ? 'disabled' : ''}>${opt('random', 'Random', x.civ)}${Object.entries(
          CIVS,
      )
          .map(([k, c]) => opt(k, c.name, x.civ))
          .join('')}</select>
      <select data-f="color" aria-label="Color" ${off ? 'disabled' : ''} style="--sw:${COLORS[x.color].color}">${COLORS.map((c, k) => opt(k, c.name, x.color)).join('')}</select>
      <select data-f="team" aria-label="Team" ${off ? 'disabled' : ''}>${opt(0, '-', x.team)}${[1, 2, 3, 4].map((t) => opt(t, `Team ${t}`, x.team)).join('')}</select>
    </div>`;
        })
        .join('');
    const human = st.slots[0];
    const civ = CIVS[human.civ];
    $('civ-info').innerHTML = civ
        ? `<b>${esc(civ.name)}</b>: ${civ.bonus.map(esc).join(' &middot; ')} &middot; Unique unit: ${esc(UNITS[civ.uu].name)} &middot; Team bonus: ${esc(civ.team)}`
        : `Pick a civilization to see its bonuses. Random picks one for you at the start.`;
    const n = st.slots.filter((x) => x.type !== 'closed').length;
    ($('start') as HTMLButtonElement).disabled = n < 2;
    // Real maps have their own size; Auto shows what it comes to.
    const size = $('o-size') as HTMLSelectElement,
        real = !!MAPS[st.map]?.real,
        auto = autoSize(mapOf(st), n);
    size.disabled = real;
    size.value = real ? 'fixed' : st.size;
    size.options[0].textContent = `Auto (${auto}\u00d7${auto})`;
    $('start').textContent = n < 2 ? 'Add an opponent' : 'Start game';
}
// Apply one changed control of the setup screen.
export function setupChange(st: SetupState, e: Event) {
    const el = e.target as HTMLSelectElement;
    const row = el.closest('[data-s]') as HTMLElement | null;
    if (row) {
        const slot = st.slots[Number(row.dataset.s)],
            f = el.dataset.f!;
        if (f === 'type') slot.type = el.value === 'closed' ? 'closed' : Number(el.value);
        if (f === 'civ') slot.civ = el.value;
        if (f === 'team') slot.team = Number(el.value);
        if (f === 'color') {
            const c = Number(el.value),
                other = st.slots.find((x) => x.color === c);
            if (other) other.color = slot.color; // swap so colors stay unique
            slot.color = c;
        }
    } else if (el.id.startsWith('o-')) {
        const k = el.id.slice(2) as keyof SetupState;
        const v = el.value;
        (st as Record<string, unknown>)[k] = ['resources', 'startAge', 'popLimit'].includes(k) ? Number(v) : v;
    }
    renderSetup(st);
}
