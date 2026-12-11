/*
 * Copyright (c) 2026 Bastiaan van der Plaat
 *
 * SPDX-License-Identifier: MIT
 */

import { BLDS, CIVS, COLORS, TILE } from './defs';
import { $ } from './dom';
import type { Game } from './game';
import { drawGraph, Graph } from './graph';
import { KEYS } from './hud';
import type { MinimapMode } from './render';
import { deleteSave, readSave } from './save';
import { setupChange } from './setup';
import { closeTechTree, showTechTree, techTreeOpen } from './techtree';
import { clamp, shade } from './util';

// Mouse, keyboard and DOM control wiring for the game screens.
export function bindInput(g: Game) {
    const cv = g.canvas;
    cv.addEventListener('contextmenu', (e) => e.preventDefault());
    $('hud').addEventListener('contextmenu', (e) => e.preventDefault());
    cv.addEventListener('mousedown', (e) => {
        g.snd.unlock();
        if (!g.running || g.paused) return;
        const shift = e.shiftKey;
        if (e.button === 0) {
            if (g.placing) {
                const ghost = g.ghost();
                if (ghost && BLDS[g.placing.kind].wall && !BLDS[g.placing.kind].gate) g.placing.start = ghost.tiles[0];
                else g.commitPlace(shift);
                return;
            }
            if (g.amove || g.patrol) {
                g.rightClick(e.clientX, e.clientY, shift);
                return;
            }
            g.drag = { x: e.clientX, y: e.clientY };
        } else if (e.button === 2) {
            if (g.placing || g.amove || g.patrol) {
                g.placing = null;
                g.amove = g.patrol = false;
                return;
            }
            g.rightClick(e.clientX, e.clientY, shift);
        } else if (e.button === 1) {
            e.preventDefault();
            g.pan = { x: e.clientX, y: e.clientY, cx: g.cam.x, cy: g.cam.y };
        }
    });
    addEventListener('mousemove', (e) => {
        g.mouse = { x: e.clientX, y: e.clientY, in: true };
        if (g.pan) {
            g.cam.x = g.pan.cx - (e.clientX - g.pan.x) / g.cam.z;
            g.cam.y = g.pan.cy - (e.clientY - g.pan.y) / g.cam.z;
            g.clampCam();
        }
    });
    document.addEventListener('mouseleave', () => {
        g.mouse.in = false;
    });
    addEventListener('mouseup', (e) => {
        if (e.button === 1) g.pan = null;
        if (e.button !== 0) return;
        if (g.placing?.start) {
            g.commitPlace(e.shiftKey);
            return;
        }
        if (!g.drag) return;
        const d = g.drag;
        g.drag = null;
        if (Math.abs(e.clientX - d.x) < 5 && Math.abs(e.clientY - d.y) < 5)
            g.clickSelect(e.clientX, e.clientY, e.shiftKey);
        else g.boxSelect(d.x, d.y, e.clientX, e.clientY, e.shiftKey);
    });
    cv.addEventListener(
        'wheel',
        (e) => {
            e.preventDefault();
            if (!g.running) return;
            const before = g.world(e.clientX, e.clientY);
            // By how far the wheel turned, not per event: smooth-scrolling mice and trackpads send many small steps.
            // A wheel notch (100 px, or 3 lines) is 12%; with ctrl it is a trackpad pinch, which moves in small steps.
            const px = e.deltaY * (e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? innerHeight : 1),
                step = clamp(px, -300, 300) * (e.ctrlKey ? 0.01 : Math.log(1.12) / 100);
            g.cam.z = clamp(g.cam.z * Math.exp(-step), g.minZoom(), 1.8);
            g.cam.x = before.x - e.clientX / g.cam.z;
            g.cam.y = before.y - e.clientY / g.cam.z;
            g.clampCam();
        },
        { passive: false },
    );
    // Minimap.
    const mm = (e: MouseEvent) => {
        // Inside the border: the map fills the client area.
        const m = g.mini,
            rect = m.getBoundingClientRect();
        const x = ((e.clientX - rect.left - m.clientLeft) / m.clientWidth) * g.w.n * TILE,
            y = ((e.clientY - rect.top - m.clientTop) / m.clientHeight) * g.w.n * TILE;
        if (e.button === 2 || e.buttons & 2) {
            if (e.type === 'mousedown') g.rightClickWorld(x, y);
        } else g.centerOn(x, y);
    };
    g.mini.addEventListener('mousedown', (e) => {
        mm(e);
        const move = (ev: MouseEvent) => {
            if (ev.buttons & 1) mm(ev);
        };
        addEventListener('mousemove', move);
        addEventListener('mouseup', () => removeEventListener('mousemove', move), { once: true });
    });
    // Command card.
    const cmds = $('cmds');
    cmds.addEventListener('click', (e) => {
        const el = (e.target as HTMLElement).closest('[data-i]') as HTMLElement | null;
        if (el) g.hud.runSlot(Number(el.dataset.i), e.shiftKey);
    });
    cmds.addEventListener('mouseover', (e) => {
        const el = (e.target as HTMLElement).closest('[data-i]') as HTMLElement | null;
        if (el) g.hud.showTip(Number(el.dataset.i));
    });
    cmds.addEventListener('mouseleave', () => {
        g.hud.tipIdx = -1;
        $('tip').classList.add('hidden');
    });
    $('info').addEventListener('click', (e) => {
        const t = e.target as HTMLElement;
        const q = t.closest('[data-q]') as HTMLElement | null;
        if (q) {
            const b = g.myBlds()[0];
            if (b) {
                g.w.cancel(b, Number(q.dataset.q));
                g.snd.play('click');
            }
            return;
        }
        const kind = (t.closest('[data-kind]') as HTMLElement | null)?.dataset.kind;
        if (kind) {
            const same = [...g.sel].filter((x) => (x as { type?: string }).type === kind);
            if (e.shiftKey) for (const x of same) g.sel.delete(x);
            else g.select(same, false);
            return;
        }
        const m = t.closest('[data-id]') as HTMLElement | null;
        if (m) {
            const ent = [...g.sel].find((x) => x.id === Number(m.dataset.id));
            if (!ent) return;
            if (e.shiftKey) g.sel.delete(ent);
            else g.select([ent], false);
        }
    });
    $('idle').addEventListener('click', () => g.nextIdle());
    $('idle-mil').addEventListener('click', () => g.nextIdle(true));
    $('mm-mode').addEventListener('click', () => {
        const modes: MinimapMode[] = ['all', 'units', 'res'],
            names = { all: 'All', units: 'Units', res: 'Res' },
            tips = { all: 'everything', units: 'units and buildings only', res: 'resources' };
        g.mmMode = modes[(modes.indexOf(g.mmMode) + 1) % modes.length];
        $('mm-mode').textContent = names[g.mmMode];
        $('mm-mode').title = `Minimap: ${tips[g.mmMode]} (click to change)`;
    });
    $('btn-tech').addEventListener('click', () => {
        const p = g.w.players[1];
        showTechTree(p.civ, p, p);
    });
    $('tt-setup').addEventListener('click', () => {
        const s = g.setup.slots[0],
            c = COLORS[s.color].color;
        showTechTree(
            s.civ === 'random' ? Object.keys(CIVS)[0] : s.civ,
            { color: c, dark: shade(c, -0.45), light: shade(c, 0.45) },
            null,
        );
    });
    $('tt-close').addEventListener('click', closeTechTree);
    $('btn-menu').addEventListener('click', () => g.togglePause());
    $('btn-speed').addEventListener('click', () => {
        const speeds = [1, 1.5, 2, 5];
        g.speed = speeds[(speeds.indexOf(g.speed) + 1) % speeds.length];
        $('btn-speed').textContent = `${g.speed}x`;
    });
    $('btn-sound').addEventListener('click', () => {
        g.snd.unlock();
        g.snd.setMuted(!g.snd.muted);
        $('btn-sound').classList.toggle('off', g.snd.muted);
    });
    $('start').addEventListener('click', () => g.start());
    $('resume').addEventListener('click', () => g.togglePause());
    $('quit').addEventListener('click', () => g.toMenu());
    $('menu').addEventListener('change', (e) => {
        setupChange(g.setup, e);
        clearTimeout(g.previewT);
        g.previewT = window.setTimeout(() => g.preview(), 60);
    });
    $('reroll').addEventListener('click', () => {
        g.setup.seed = Math.floor(Math.random() * 1e9);
        g.preview();
    });
    $('btn-score').addEventListener('click', () => $('scores').classList.toggle('hidden'));
    $('save').addEventListener('click', () => void g.saveGame());
    for (const id of ['load-open', 'load-open2']) $(id).addEventListener('click', () => g.showLoads());
    $('load-close').addEventListener('click', () => g.closeLoads());
    $('load-file').addEventListener('click', () => $('load-input').click());
    $('load-input').addEventListener('change', async (e) => {
        const f = (e.target as HTMLInputElement).files?.[0];
        (e.target as HTMLInputElement).value = '';
        if (f) await g.loadGame(await f.text());
    });
    $('load-list').addEventListener('click', (e) => {
        const el = e.target as HTMLElement;
        if (el.dataset.load) {
            const d = readSave(el.dataset.load);
            if (d) void g.loadGame(d);
            else {
                deleteSave(el.dataset.load);
                g.showLoads();
                g.err('That save is no longer stored.');
            }
        }
        if (el.dataset.del) {
            deleteSave(el.dataset.del);
            g.showLoads();
        }
    });
    $('graph-tabs').addEventListener('click', (e) => {
        const k = (e.target as HTMLElement).dataset.g as Graph | undefined;
        if (!k) return;
        g.graph = k;
        for (const b of $('graph-tabs').children) b.classList.toggle('on', (b as HTMLElement).dataset.g === k);
        drawGraph(g.w, g.graph);
    });
    $('graph').addEventListener('mousemove', (e) => drawGraph(g.w, g.graph, e.offsetX));
    $('graph').addEventListener('mouseleave', () => drawGraph(g.w, g.graph));
    $('again').addEventListener('click', () => g.toMenu());
    $('watch').addEventListener('click', () => {
        $('over').classList.add('hidden');
        g.watching = true; // as in AoE2, the others play on while you look on
        g.w.revealAll = true;
        g.w.updateFog();
        g.r.updateFog();
    });
    addEventListener('keydown', (e) => key(g, e));
    addEventListener('keyup', (e) => g.keys.delete(e.key.toLowerCase()));
    addEventListener('blur', () => {
        g.keys.clear();
        g.pan = g.drag = null; // a drag cut off by switching windows does not stay stuck
    });
}

function key(g: Game, e: KeyboardEvent) {
    const k = e.key.toLowerCase();
    if (techTreeOpen()) {
        if (k === 'escape' || k === 'f2') {
            e.preventDefault();
            closeTechTree();
        }
        return;
    }
    if (k === 'f2' && g.running) {
        e.preventDefault();
        $('btn-tech').click();
        return;
    }
    if (!g.running) {
        if (k === 'escape') g.closeLoads();
        if (
            k === 'enter' &&
            $('loads').classList.contains('hidden') &&
            !($('start') as HTMLButtonElement).disabled &&
            e.target === document.body // a focused button or list handles its own Enter
        )
            g.start();
        return;
    }
    if (!$('loads').classList.contains('hidden')) {
        if (k === 'escape') g.closeLoads();
        return;
    }
    if (k === 'f1' || k === '?') {
        e.preventDefault();
        $('pause').classList.remove('hidden');
        g.paused = true;
        return;
    }
    if (k === 'f4') {
        e.preventDefault();
        $('scores').classList.toggle('hidden');
        return;
    }
    if (k === 'p' || k === 'pause' || k === 'f3') {
        e.preventDefault();
        g.togglePause();
        return;
    }
    if (g.paused) {
        if (k === 'escape') g.togglePause();
        return;
    }
    if (k.startsWith('arrow')) {
        e.preventDefault();
        g.keys.add(k);
        return;
    }
    if (k === 'escape') {
        if (g.placing || g.amove || g.patrol) {
            g.placing = null;
            g.amove = g.patrol = false;
        } else if (g.page !== 'main') g.page = 'main';
        else g.sel.clear();
        return;
    }
    if (k === 'delete') {
        g.deleteSel();
        return;
    }
    if (g.w.over && !g.watching) return; // the end screen is up
    const digit = /^Digit([0-9])$/.exec(e.code)?.[1]; // by key position: Shift+digit types a symbol
    if (digit) {
        e.preventDefault();
        if (e.ctrlKey || e.metaKey) {
            g.groups.set(k, [...g.sel]);
            g.note(`Group ${k} assigned.`, '');
            return;
        }
        const group = (g.groups.get(k) ?? []).filter((x) => !x.dead && x.owner === 1);
        if (!group.length) return;
        g.select(group, e.shiftKey);
        const now = performance.now();
        if (g.lastGroup.k === k && now - g.lastGroup.t < 400) g.centerOn(group[0].x, group[0].y);
        g.lastGroup = { k, t: now };
        return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (k === 'h') {
        const tc = g.w.blds.find((b) => b.owner === 1 && b.type === 'town_center');
        if (tc) {
            g.select([tc], false);
            g.centerOn(tc.x, tc.y);
        }
        return;
    }
    if (k === '.') {
        g.nextIdle();
        return;
    }
    if (k === ',') {
        g.nextIdle(true);
        return;
    }
    if (k === 'm') {
        const army = g.w.units.filter(
            (u) => u.owner === 1 && u.type !== 'villager' && u.type !== 'fishing_ship' && !u.def.trade && !u.garrisoned,
        );
        if (army.length) {
            g.select(army, false);
            g.centerOn(army[0].x, army[0].y);
        }
        return;
    }
    if (k === ' ') {
        e.preventDefault();
        const s = [...g.sel][0];
        const to = !s || e.shiftKey ? (g.lastAlert ?? s) : s; // Shift: the latest alert
        if (to) g.centerOn(to.x, to.y);
        return;
    }
    const slot = KEYS.indexOf(k);
    if (slot >= 0) {
        g.hud.btns = g.hud.buildCard();
        g.hud.runSlot(slot, e.shiftKey);
    }
}
