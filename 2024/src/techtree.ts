/*
 * Copyright (c) 2026 Bastiaan van der Plaat
 *
 * SPDX-License-Identifier: MIT
 */

// Technology tree screen: for one civilization, every building's units and technologies by age.
// In a game it also shows what the player has researched and what the current age unlocks.
import { AGES, BldKind, BLDS, CIVS, Player, TECHS, UNITS, UnitKind } from './defs';
import { $, esc } from './dom';
import { bldIcon, glyphIcon, TECH_GLYPH, Team } from './sprites';
import { unitIcon } from './unitart';

const ROWS: BldKind[] = [
    'town_center',
    'dock',
    'barracks',
    'archery_range',
    'stable',
    'siege_workshop',
    'castle',
    'monastery',
    'blacksmith',
    'university',
    'market',
    'mill',
    'lumber_camp',
    'mining_camp',
];

// A civilization's own units: its castle unique unit and any civilization-only units.
function units(civ: string, b: BldKind): UnitKind[] {
    return (Object.keys(UNITS) as UnitKind[]).filter((k) => {
        const d = UNITS[k];
        if (d.from !== b) return false;
        if (b === 'castle') return k === CIVS[civ].uu || k === 'trebuchet';
        return !d.civ || d.civ === civ;
    });
}

export function showTechTree(civ: string, team: Team, p: Player | null) {
    const c = CIVS[civ];
    $('tt-title').textContent = `${c.name} technology tree`;
    $('tt-sub').innerHTML =
        `${c.bonus.map(esc).join(' &middot; ')}<br>Team bonus: ${esc(c.team)}${p ? ' &middot; <span class="tt-key"><i class="done"></i>Researched <i class="ok"></i>Available <i class="locked"></i>Later age</span>' : ''}`;
    const state = (age: number, done = false) => (!p ? '' : done ? 'done' : p.age >= age ? 'ok' : 'locked');
    const cell = (img: string, name: string, cls: string, title: string) =>
        `<div class="tt-it ${cls}" title="${esc(title)}"><img src="${img}" alt=""><span>${esc(name)}</span></div>`;
    const head = `<div class="tt-h"></div>${AGES.map((a) => `<div class="tt-h">${esc(a)}</div>`).join('')}`;
    const rows = ROWS.map((b) => {
        const cols: string[][] = AGES.map(() => []);
        for (const k of units(civ, b))
            cols[UNITS[k].age].push(
                cell(unitIcon(k, team), UNITS[k].name, state(UNITS[k].age) + ' unit', UNITS[k].desc),
            );
        for (const [id, t] of Object.entries(TECHS)) {
            if (t.at !== b) continue;
            const age = t.ageUp ? t.ageUp - 1 : t.age;
            cols[age].push(
                cell(
                    glyphIcon(TECH_GLYPH[id] ?? 'gear', t.ageUp ? '#5a4410' : '#2a3a4a'),
                    t.name,
                    state(age, p?.techs.has(id)),
                    t.desc,
                ),
            );
        }
        if (cols.every((x) => !x.length)) return '';
        const at = BLDS[b].age;
        return `<div class="tt-b ${state(at)}"><img src="${bldIcon(b, team)}" alt=""><span>${esc(BLDS[b].name)}</span></div>${cols.map((x) => `<div class="tt-c">${x.join('')}</div>`).join('')}`;
    }).join('');
    $('tt-grid').innerHTML = head + rows;
    $('techtree').classList.remove('hidden');
}

export function closeTechTree() {
    $('techtree').classList.add('hidden');
}
export const techTreeOpen = () => !$('techtree').classList.contains('hidden');
