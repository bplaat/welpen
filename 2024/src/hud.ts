/*
 * Copyright (c) 2026 Bastiaan van der Plaat
 *
 * SPDX-License-Identifier: MIT
 */

import {
    AGES,
    BLDS,
    BldKind,
    CIVS,
    Cost,
    FARM_CREW,
    RES,
    Res,
    TECHS,
    TILE,
    trainsAt,
    UNITS,
    UnitKind,
    unitCost,
    unitName,
} from './defs';
import { $, esc, fmt, RES_ICON } from './dom';
import { Building, Resource, Stance, Unit } from './entities';
import type { Game } from './game';
import { bldIcon, glyphIcon, glyphs, icon, TECH_GLYPH } from './sprites';
import { unitIcon } from './unitart';
import { WILD } from './world';

interface Btn {
    icon: string;
    name: string;
    desc?: string;
    cost?: Cost;
    reason?: string;
    count?: number;
    on?: boolean; // highlighted (current stance)
    act: (shift: boolean) => void;
}

export const STANCES: { k: Stance; name: string; desc: string }[] = [
    { k: 'aggressive', name: 'Aggressive stance', desc: 'Attack any enemy in sight and chase it down.' },
    {
        k: 'defensive',
        name: 'Defensive stance',
        desc: 'Engage nearby enemies, but return to position instead of chasing far.',
    },
    { k: 'stand', name: 'Stand ground', desc: 'Hold position. Only attack enemies already in range.' },
];

export const KEYS = ['q', 'w', 'e', 'r', 't', 'a', 's', 'd', 'f', 'g', 'z', 'x', 'c', 'v', 'b'];
const ECO: BldKind[] = [
    'house',
    'mill',
    'lumber_camp',
    'mining_camp',
    'farm',
    'palisade',
    'palisade_gate',
    'stone_wall',
    'gate',
    'tower',
    'town_center',
    'dock',
    'market',
];
const MIL: BldKind[] = [
    'barracks',
    'archery_range',
    'stable',
    'blacksmith',
    'siege_workshop',
    'monastery',
    'university',
    'castle',
    'wonder',
];

function tradeIcon(r: Res, buy: boolean) {
    return icon(`trade${r}${buy}`, (c, s) => {
        c.fillStyle = buy ? '#2a4a2a' : '#4a2a24';
        c.fillRect(0, 0, s, s);
        c.save();
        c.translate(6, 6);
        c.scale(0.8, 0.8);
        glyphs[RES_ICON[r]](c, s);
        c.restore();
        c.font = '900 24px sans-serif';
        c.fillStyle = buy ? '#7dff7a' : '#ff7a68';
        c.fillText(buy ? '+' : '-', 3, 21);
    });
}

// The bottom panel: command card, selection info and the top bar counters.
export class Hud {
    btns: (Btn | null)[] = [];
    btnSig = '';
    tipIdx = -1;
    houseT = 0;
    constructor(private g: Game) {}

    trainBtn(b: Building, k: UnitKind): Btn {
        const w = this.g.w,
            p = w.players[1];
        return {
            icon: unitIcon(k, p),
            name: unitName(p, k),
            desc: UNITS[k].desc,
            cost: unitCost(p, k),
            reason: w.canTrain(b, k),
            count: b.queue.filter((q) => q.unit === k).length,
            act: (shift) => {
                const e = w.train(b, k, shift ? 5 : 1);
                if (e) this.g.err(e);
                else this.g.snd.play('click');
            },
        };
    }

    unloadHere(ships: Unit[]) {
        const w = this.g.w;
        for (const s of ships) {
            if (!s.cargo.length) continue;
            const t = w.map.nearestFree(Math.floor(s.x / TILE), Math.floor(s.y / TILE), 2);
            if (!t) {
                this.g.err('Move the ship next to the shore first');
                continue;
            }
            w.drop(s, (t[0] + 0.5) * TILE, (t[1] + 0.5) * TILE);
        }
    }

    buildCard(): (Btn | null)[] {
        const w = this.g.w,
            p = w.players[1];
        const out: (Btn | null)[] = new Array(15).fill(null);
        const units = this.g.myUnits(),
            blds = this.g.myBlds();
        const del: Btn = {
            icon: glyphIcon('del'),
            name: 'Delete',
            desc: 'Destroy the selection.',
            act: () => this.g.deleteSel(),
        };
        if (units.length) {
            const vils = units.filter((u) => u.type === 'villager');
            if (vils.length && this.g.page !== 'main') {
                const kinds = this.g.page === 'eco' ? ECO : MIL;
                kinds.forEach((k, i) => {
                    out[i] = {
                        icon: bldIcon(k, p),
                        name: BLDS[k].name,
                        desc: BLDS[k].desc,
                        cost: BLDS[k].cost,
                        reason: w.buildReq(1, k),
                        act: () => this.g.beginPlace(k),
                    };
                });
                out[14] = {
                    icon: glyphIcon('back'),
                    name: 'Back',
                    act: () => {
                        this.g.page = 'main';
                    },
                };
                return out;
            }
            if (vils.length) {
                out[0] = {
                    icon: glyphIcon('eco', '#4a5a2a'),
                    name: 'Build economic buildings',
                    desc: 'Houses, drop sites, farms, walls and towers.',
                    act: () => {
                        this.g.page = 'eco';
                    },
                };
                out[1] = {
                    icon: glyphIcon('mil', '#5a2a24'),
                    name: 'Build military buildings',
                    desc: 'Barracks, ranges, stables, castles and wonders.',
                    act: () => {
                        this.g.page = 'mil';
                    },
                };
            }
            const army = units.filter((u) => u.def.atk > 0 && u.type !== 'villager');
            if (army.length) {
                out[2] = {
                    icon: glyphIcon('amove'),
                    name: 'Attack move',
                    desc: 'Move and engage every enemy on the way. Then click a destination (right-click cancels).',
                    act: () => {
                        this.g.amove = true;
                        this.g.patrol = false;
                        this.g.placing = null;
                    },
                };
                STANCES.forEach((st, i) => {
                    out[5 + i] = {
                        icon: glyphIcon(st.k, st.k === 'aggressive' ? '#5a2a24' : '#2a3a4a'),
                        name: st.name,
                        desc: st.desc,
                        on: army.every((u) => u.stance === st.k),
                        act: () => {
                            for (const u of army) u.stance = st.k;
                        },
                    };
                });
                out[8] = {
                    icon: glyphIcon('patrol'),
                    name: 'Patrol',
                    desc: 'Then click a point: the units walk back and forth to it, attacking enemies they meet (right-click cancels).',
                    act: () => {
                        this.g.patrol = true;
                        this.g.amove = false;
                        this.g.placing = null;
                    },
                };
            }
            out[3] = {
                icon: glyphIcon('stop'),
                name: 'Stop',
                act: () => {
                    for (const u of units) w.give(u, { type: 'idle' });
                },
            };
            const ships = units.filter((u) => u.def.cargo);
            if (ships.length) {
                const n = ships.reduce((a, u) => a + u.cargo.length, 0);
                out[4] = {
                    icon: glyphIcon('unload'),
                    name: `Unload (${n})`,
                    desc: 'Land everyone aboard on the nearest shore. Or right-click a spot on land to sail there and unload.',
                    reason: n ? '' : 'Nobody is aboard',
                    act: () => this.unloadHere(ships),
                };
            }
            out[14] = del;
            return out;
        }
        if (blds.length) {
            const b = blds[0];
            if (!b.built) {
                out[14] = {
                    ...del,
                    name: 'Cancel construction',
                    desc: 'Refunds the full cost if work has not started.',
                };
                return out;
            }
            let i = 0;
            const next = () => {
                while (out[i]) i++;
                return i++;
            };
            if (b.type === 'market') {
                (['food', 'wood', 'stone'] as Res[]).forEach((r, j) => {
                    const price = Math.round(p.price[r]);
                    out[j] = {
                        icon: tradeIcon(r, true),
                        name: `Buy 100 ${r}`,
                        desc: `Costs ${price} gold. Prices rise as you buy.`,
                        cost: { gold: price },
                        act: () => {
                            const e = w.trade(1, r, true);
                            if (e) this.g.err(e);
                            else this.g.snd.play('click');
                        },
                    };
                    out[j + 5] = {
                        icon: tradeIcon(r, false),
                        name: `Sell 100 ${r}`,
                        desc: `Earns ${Math.floor(price * (1 - p.tradeFee))} gold. Prices fall as you sell.`,
                        reason: p.res[r] < 100 ? `Not enough ${r}` : '',
                        act: () => {
                            const e = w.trade(1, r, false);
                            if (e) this.g.err(e);
                            else this.g.snd.play('click');
                        },
                    };
                });
                // Tribute has its own page: a row per ally, a button per resource.
                const allies = w.players
                    .filter((q) => q.id !== 1 && q.active && !q.defeated && w.ally(1, q.id))
                    .slice(0, 2);
                if (this.g.page === 'tribute') {
                    const page: (Btn | null)[] = Array(15).fill(null);
                    allies.forEach((q, row) =>
                        RES.forEach((r, j) => {
                            page[row * 5 + j] = {
                                icon: glyphIcon(RES_ICON[r], '#3a4a2a'),
                                name: `Send 100 ${r} to ${q.name}`,
                                desc: `${q.name} receives ${Math.floor(100 * (1 - p.tributeFee))} after the ${Math.round(p.tributeFee * 100)}% fee (Coinage and Banking lower it). Shift: send 500.`,
                                cost: { [r]: 100 },
                                act: (shift) => {
                                    const e = w.tribute(1, q.id, r, shift ? 500 : 100);
                                    if (e) this.g.err(e);
                                    else this.g.snd.play('click');
                                },
                            };
                        }),
                    );
                    page[14] = {
                        icon: glyphIcon('back'),
                        name: 'Back',
                        act: () => {
                            this.g.page = 'main';
                        },
                    };
                    return page;
                }
                if (allies.length)
                    out[10] = {
                        icon: glyphIcon('gold', '#3a4a2a'),
                        name: 'Tribute',
                        desc: `Send resources to ${allies.map((q) => q.name).join(' or ')}.`,
                        act: () => {
                            this.g.page = 'tribute';
                        },
                    };
            }
            for (const k of trainsAt(p, b.type)) out[next()] = this.trainBtn(b, k);
            const techs = Object.keys(TECHS).filter((id) => TECHS[id].at === b.type);
            for (const id of techs) {
                const t = TECHS[id],
                    st = w.techState(1, id);
                if (st === 'done' || i > 12) continue;
                if (t.ageUp && t.ageUp !== p.age + 1) continue;
                if (t.req && !p.techs.has(t.req) && st === 'locked') continue;
                out[next()] = {
                    icon: glyphIcon(TECH_GLYPH[id] ?? 'gear', t.ageUp ? '#5a4410' : '#2a3a4a'),
                    name: t.name,
                    desc: t.desc,
                    cost: t.cost,
                    reason: st === 'busy' ? 'Being researched' : st === 'locked' ? `Requires the ${AGES[t.age]}` : '',
                    act: () => {
                        const e = w.research(b, id);
                        if (e) this.g.err(e);
                        else this.g.snd.play('click');
                    },
                };
            }
            if (b.type === 'town_center' || b.type === 'castle') {
                out[10] = {
                    icon: glyphIcon('bell', '#5a4410'),
                    name: 'Ring town bell',
                    desc: 'Villagers nearby take shelter. Garrisoned units add arrows.',
                    act: () => {
                        w.bell(b);
                        this.g.snd.play('alarm');
                    },
                };
                out[11] = {
                    icon: glyphIcon('out'),
                    name: `Ungarrison (${b.garrison.length})`,
                    desc: 'Send everyone back out to work.',
                    reason: b.garrison.length ? '' : 'Nobody is garrisoned',
                    act: () => {
                        for (const x of blds) w.ungarrison(x);
                    },
                };
            }
            out[14] = del;
        }
        return out;
    }

    runSlot(i: number, shift: boolean) {
        const b = this.btns[i];
        if (!b) return;
        if (b.reason) return this.g.err(b.reason);
        b.act(shift);
        this.btnSig = '';
        this.update();
    }

    costHtml(c: Cost, check = true) {
        const p = this.g.w.players[1];
        return RES.filter((r) => c[r])
            .map(
                (r) =>
                    `<span class="c ${check && p.res[r] < c[r]! ? 'short' : ''}"><img src="${glyphIcon(RES_ICON[r], null)}">${c[r]}</span>`,
            )
            .join('');
    }

    update() {
        const w = this.g.w,
            p = w.players[1];
        for (const r of RES) $(`r-${r}`).textContent = String(Math.floor(p.res[r]));
        const pop = w.pop(1),
            cap = w.popCap(1);
        $('r-pop').textContent = `${pop}/${cap}`;
        $('r-pop').classList.toggle('short', pop >= cap && cap < 200);
        $('clock').textContent = fmt(w.time);
        const idle = w.units.filter(
            (u) => u.owner === 1 && u.type === 'villager' && u.order.type === 'idle' && !u.garrisoned,
        );
        $('idle-n').textContent = String(idle.length);
        $('idle').classList.toggle('none', !idle.length);
        const idleMil = this.g.idle(true).length;
        $('idle-mil-n').textContent = String(idleMil);
        $('idle-mil').classList.toggle('none', !idleMil);
        // Wonder timers.
        const wonders = w.blds.filter((b) => b.type === 'wonder' && b.built);
        const timers =
            w.cfg.victory === 'standard'
                ? wonders.map(
                      (b) =>
                          `<div style="color:${w.players[b.owner].light}">${b.owner === 1 ? 'Your' : esc(w.players[b.owner].name) + "'s"} Wonder: ${fmt(Math.max(0, 180 - b.wonderTime))}</div>`,
                  )
                : [];
        if (w.relicOwner)
            timers.push(
                `<div style="color:${w.players[w.relicOwner].light}">All relics held by ${w.relicOwner === 1 ? 'you' : esc(w.players[w.relicOwner].name)}: ${fmt(Math.max(0, 180 - w.relicT))}</div>`,
            );
        $('wonder').innerHTML = timers.join('');
        $('scores').innerHTML = w
            .active()
            .sort((a, b) => w.score(b) - w.score(a))
            .map(
                (q) =>
                    `<div class="${q.defeated ? 'dead' : ''}"><i style="background:${q.color}"></i><span>${esc(q.name)}${q.team ? ` <small>T${q.team}</small>` : ''}</span><b>${w.score(q)}</b></div>`,
            )
            .join('');
        $('age').textContent = `${CIVS[p.civ].name} \u00b7 ${AGES[p.age]}`;
        // Housing warning.
        if (
            w.blds.some((b) => b.owner === 1 && b.queue[0]?.unit && b.queue[0].t >= UNITS[b.queue[0].unit].time) &&
            pop >= cap &&
            (this.houseT -= 0.1) <= 0
        ) {
            this.houseT = 12;
            this.g.note(cap >= 200 ? 'Population limit reached.' : 'You need to build more houses.', 'warn');
        }
        this.btns = this.buildCard();
        const sig =
            this.btns
                .map((b) =>
                    b
                        ? b.name +
                          (b.reason ? 'x' : '') +
                          (b.on ? 'o' : '') +
                          (b.count ?? '') +
                          (b.cost ? RES.map((r) => (p.res[r] >= (b.cost![r] ?? 0) ? 1 : 0)).join('') : '')
                        : '-',
                )
                .join('|') + this.g.page;
        if (sig !== this.btnSig) {
            this.btnSig = sig;
            this.put(
                $('cmds'),
                this.btns
                    .map((b, i) =>
                        b
                            ? `<button class="cmd ${b.reason ? 'off' : ''} ${b.on ? 'on' : ''} ${b.cost && !w.afford(p, b.cost) ? 'poor' : ''}" data-i="${i}" aria-label="${esc(b.name)}"><img src="${b.icon}" alt=""><kbd>${KEYS[i].toUpperCase()}</kbd>${b.count ? `<em>${b.count}</em>` : ''}</button>`
                            : '<div class="cmd empty"></div>',
                    )
                    .join(''),
            );
            if (this.tipIdx >= 0) this.showTip(this.tipIdx);
        }
        this.renderInfo();
    }

    // Rewrite a panel only when it changed: a rewrite between mouse down and up loses the click.
    private shown = new Map<HTMLElement, string>();
    private put(el: HTMLElement, html: string) {
        if (this.shown.get(el) === html) return;
        this.shown.set(el, html);
        el.innerHTML = html;
    }

    renderInfo() {
        const w = this.g.w,
            info = $('info');
        const list = [...this.g.sel];
        if (!list.length) {
            this.put(
                info,
                `<div class="hint"><b>${esc(AGES[w.players[1].age])}</b><br>Drag to select units. Right-click to move, gather, build or attack. Press <kbd>H</kbd> for your Town Center, <kbd>.</kbd> for idle villagers.</div>`,
            );
            return;
        }
        if (list.length > 1) {
            // One button per kind with its count (click keeps only that kind), then each unit with its health.
            const kinds = new Map<string, { img: string; n: number; name: string }>();
            for (const e of list) {
                const k = e instanceof Unit ? e.type : e instanceof Building ? e.type : '';
                const p = w.players[e.owner],
                    cur = kinds.get(k);
                if (cur) cur.n++;
                else
                    kinds.set(k, {
                        n: 1,
                        img: e instanceof Unit ? unitIcon(e.type, p) : e instanceof Building ? bldIcon(e.type, p) : '',
                        name: e instanceof Unit ? unitName(p, e.type) : e instanceof Building ? BLDS[e.type].name : '',
                    });
            }
            const types =
                kinds.size > 1
                    ? `<div class="types">${[...kinds].map(([k, v]) => `<button class="type" data-kind="${k}" title="${esc(v.name)}: click to keep only these, shift-click to drop them"><img src="${v.img}" alt="">${v.n}</button>`).join('')}</div>`
                    : '';
            this.put(
                info,
                types +
                    `<div class="multi">${list
                        .slice(0, kinds.size > 1 ? 24 : 36)
                        .map((e) => {
                            const max = w.maxHp(e),
                                f = Math.max(0, e.hp / max);
                            const img =
                                e instanceof Unit
                                    ? unitIcon(e.type, w.players[e.owner])
                                    : e instanceof Building
                                      ? bldIcon(e.type, w.players[e.owner])
                                      : '';
                            return `<button class="mini" data-id="${e.id}" aria-label="${esc(e instanceof Unit ? UNITS[e.type].name : e instanceof Building ? BLDS[e.type].name : '')}"><img src="${img}" alt=""><i style="width:${f * 100}%;background:${f > 0.6 ? '#5fe05a' : f > 0.3 ? '#f1d04b' : '#f0533f'}"></i></button>`;
                        })
                        .join('')}</div>`,
            );
            return;
        }
        const e = list[0];
        const owner = w.players[e.owner];
        let img = '',
            name = '',
            lines: string[] = [],
            extra = '';
        const hp = (cur: number, max: number) =>
            `<div class="hp"><i style="width:${Math.max(0, cur / max) * 100}%"></i><span>${Math.ceil(cur)} / ${max}</span></div>`;
        if (e instanceof Unit) {
            const s = w.stat(e),
                d = e.def;
            img = unitIcon(e.type, owner);
            name = unitName(owner, e.type);
            lines.push(hp(e.hp, w.uMax(e)));
            if (d.atk)
                lines.push(
                    `<span class="st"><img src="${glyphIcon('sword', null)}">${s.atk}${d.bonus ? `<small> +bonus</small>` : ''}</span><span class="st"><img src="${glyphIcon('shield', null)}">${s.ma}/${s.pa}</span>${s.range ? `<span class="st"><img src="${glyphIcon('arrow', null)}">${s.range}</span>` : ''}`,
                );
            else lines.push(`<span class="st"><img src="${glyphIcon('shield', null)}">${s.ma}/${s.pa}</span>`);
            if (d.cargo)
                lines.push(
                    `<span class="st"><img src="${glyphIcon('pop', null)}">${e.cargo.length} / ${w.capacity(e.owner)} aboard</span>`,
                );
            if (e.carry && e.carry.amt >= 1)
                lines.push(
                    `<span class="st"><img src="${glyphIcon(RES_ICON[e.carry.res], null)}">Carrying ${Math.floor(e.carry.amt)} ${e.carry.res}</span>`,
                );
            const o = e.order;
            const doing =
                o.type === 'gather'
                    ? o.target instanceof Building
                        ? 'Farming'
                        : e.task === 'wood'
                          ? 'Chopping wood'
                          : e.task === 'gold'
                            ? 'Mining gold'
                            : e.task === 'stone'
                              ? 'Mining stone'
                              : 'Gathering food'
                    : o.type === 'build'
                      ? 'Building'
                      : o.type === 'attack'
                        ? 'Attacking'
                        : o.type === 'move'
                          ? o.back
                              ? 'Patrolling'
                              : o.amove
                                ? 'Attack-moving'
                                : 'Moving'
                          : o.type === 'return'
                            ? 'Returning resources'
                            : o.type === 'convert'
                              ? 'Converting'
                              : o.type === 'heal'
                                ? 'Healing'
                                : o.type === 'garrison'
                                  ? 'Seeking shelter'
                                  : o.type === 'board'
                                    ? 'Boarding'
                                    : o.type === 'unload'
                                      ? 'Sailing to land'
                                      : o.type === 'trade' && o.from && o.to
                                        ? `Trading, ${this.g.w.tradeValue(e.owner, o.from, o.to)} gold a trip`
                                        : 'Idle';
            const plan = e.owner === 1 && e.queue.length ? ` (+${e.queue.length} queued)` : '';
            const stance =
                e.owner === 1 && d.atk && e.type !== 'villager' && d.tag !== 'ship'
                    ? ` &middot; ${STANCES.find((x) => x.k === e.stance)!.name.replace(' stance', '')}`
                    : '';
            // Height against the current target: +25% from above, -25% from below.
            const hill = o.type === 'attack' && o.target instanceof Unit ? this.g.w.hill(e, o.target) : 1;
            const ground =
                hill > 1
                    ? ' &middot; <b class="up">High ground +25%</b>'
                    : hill < 1
                      ? ' &middot; <b class="down">Uphill -25%</b>'
                      : '';
            lines.push(`<span class="doing">${doing}${plan}${stance}${ground}</span>`);
        } else if (e instanceof Building) {
            img = bldIcon(e.type, owner);
            name = BLDS[e.type].name;
            lines.push(hp(e.hp, w.bMax(e)));
            if (!e.built) lines.push(`<span class="doing">Under construction: ${Math.floor(e.progress * 100)}%</span>`);
            else {
                if (e.type === 'farm')
                    lines.push(
                        `<span class="st"><img src="${glyphIcon('food', null)}">${Math.floor(e.food)} food left</span><span class="st"><img src="${glyphIcon('pop', null)}">${w.farmCrew(e).length} / ${FARM_CREW} farmers</span>`,
                    );
                if (BLDS[e.type].pop)
                    lines.push(
                        `<span class="st"><img src="${glyphIcon('pop', null)}">+${BLDS[e.type].pop} population</span>`,
                    );
                if (BLDS[e.type].atk)
                    lines.push(
                        `<span class="st"><img src="${glyphIcon('arrow', null)}">${BLDS[e.type].atk! + owner.bldAtk} &times; ${w.arrows(e)}</span>`,
                    );
                if (e.type === 'town_center' || e.type === 'castle')
                    lines.push(`<span class="st">Garrison ${e.garrison.length}/${w.garrisonCap(e)}</span>`);
                if (e.type === 'monastery')
                    lines.push(
                        `<span class="st"><img src="${glyphIcon('relic', null)}">${e.relics} relic${e.relics === 1 ? '' : 's'} (+${(e.relics * 0.5).toFixed(1)} gold/s)</span>`,
                    );
                if (e.type === 'wonder')
                    lines.push(`<span class="doing">Victory in ${fmt(Math.max(0, 180 - e.wonderTime))}</span>`);
            }
            if (e.queue.length && e.owner === 1) {
                extra = `<div class="queue">${e.queue
                    .map((q, i) => {
                        const total = q.unit ? UNITS[q.unit].time : TECHS[q.tech!].time;
                        const im = q.unit
                            ? unitIcon(q.unit, owner)
                            : glyphIcon(TECH_GLYPH[q.tech!] ?? 'gear', '#2a3a4a');
                        return `<button class="qi" data-q="${i}" title="Click to cancel"><img src="${im}" alt="">${i === 0 ? `<i style="width:${Math.min(1, q.t / total) * 100}%"></i>` : ''}</button>`;
                    })
                    .join('')}</div>`;
                const q = e.queue[0];
                if (q.unit && q.t >= UNITS[q.unit].time) extra += `<div class="warnline">Waiting for housing</div>`;
            }
        } else if (e instanceof Resource) {
            name = e.info.name;
            img = glyphIcon(RES_ICON[e.res], '#2a3a1c');
            lines.push(
                `<span class="st"><img src="${glyphIcon(RES_ICON[e.res], null)}">${Math.ceil(e.amount)} ${e.res}</span>`,
            );
        }
        this.put(
            info,
            `<div class="single"><img class="portrait" src="${img}" alt=""><div class="meta"><h3>${esc(name)}</h3><div class="owner" style="color:${owner.light}">${esc(e.owner === 1 ? `Your realm (${CIVS[owner.civ].name})` : e.owner && e.owner !== WILD ? `${owner.name} (${CIVS[owner.civ].name})${this.g.w.ally(1, e.owner) ? ', ally' : ''}` : owner.name)}</div>${lines.join('')}</div></div>${extra}`,
        );
    }

    showTip(i: number) {
        const b = this.btns[i],
            tip = $('tip');
        this.tipIdx = i;
        if (!b) {
            tip.classList.add('hidden');
            return;
        }
        tip.innerHTML = `<b>${esc(b.name)}</b> <kbd>${KEYS[i].toUpperCase()}</kbd>${b.cost ? `<div class="cost">${this.costHtml(b.cost)}</div>` : ''}${b.desc ? `<p>${esc(b.desc)}</p>` : ''}${b.reason ? `<p class="why">${esc(b.reason)}</p>` : ''}${b.count !== undefined ? '<p class="dim">Shift-click to queue 5.</p>' : ''}`;
        tip.classList.remove('hidden');
    }
}
