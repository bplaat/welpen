/*
 * Copyright (c) 2026 Bastiaan van der Plaat
 *
 * SPDX-License-Identifier: MIT
 */

import { AI } from './ai';
import { Sound } from './audio';
import { AGES, BLDS, BldKind, CIVS, RES, Res, TECHS, TILE, trainsAt } from './defs';
import { $, esc, fmt, RES_ICON } from './dom';
import { Building, Ent, foot, Resource, Unit } from './entities';
import { drawGraph, Graph } from './graph';
import { Hud } from './hud';
import { bindInput } from './input';
import { MAPS } from './map';
import { Camera, Ghost, MinimapMode, Renderer } from './render';
import { compress, decompress, listSaves, restore, snapshot, storeSave } from './save';
import { defaultSetup, drawPreview, renderSetup, settingsOf } from './setup';
import { glyphIcon, glyphs, icon } from './sprites';
import { clamp, dist } from './util';
import { GameEvent, WILD, World } from './world';

const PANEL_H = 168;
function cursorUrl(name: string, hx = 4, hy = 4) {
    const url = icon(
        'cur' + name,
        (c, s) => {
            c.shadowColor = 'rgba(0,0,0,0.8)';
            c.shadowBlur = 3;
            c.scale(s / 48, s / 48);
            glyphs[name](c, 48);
        },
        32,
    );
    return `url(${url}) ${hx} ${hy}, auto`;
}

export class Game {
    w!: World;
    r!: Renderer;
    ais: AI[] = [];
    setup = defaultSetup();
    previewT = 0;
    snd = new Sound();
    cam: Camera = { x: 0, y: 0, z: 1, w: 0, h: 0 };
    sel = new Set<Ent>();
    groups = new Map<string, Ent[]>();
    page: 'main' | 'eco' | 'mil' | 'tribute' = 'main';
    tribs: Record<number, { t: number; got: Partial<Record<Res, number>> }> = {}; // recent tribute per ally, for one combined note
    placing: { kind: BldKind; start?: [number, number]; chain?: boolean } | null = null; // chain: shift-placed, later ones queue
    amove = false;
    patrol = false;
    graph: Graph = 'score';
    mmMode: MinimapMode = 'all';
    miniPx = 0; // minimap width the canvas buffer was sized for
    hover: Ent | null = null;
    mouse = { x: 0, y: 0, in: false };
    drag: { x: number; y: number } | null = null;
    pan: { x: number; y: number; cx: number; cy: number } | null = null;
    keys = new Set<string>();
    paused = false;
    watching = false; // the game is over for us, and we look on as the others play on
    speed = 1;
    running = false;
    pings: { x: number; y: number; t: number }[] = [];
    lastAlert: { x: number; y: number } | null = null;
    lastClick = { t: 0, id: 0 };
    lastGroup = { k: '', t: 0 };
    idleIdx = 0;
    hud = new Hud(this);
    uiT = 0;
    t = 0;
    canvas = $<HTMLCanvasElement>('view');
    ctx = this.canvas.getContext('2d')!;
    mini = $<HTMLCanvasElement>('minimap');
    mctx = this.mini.getContext('2d')!;

    constructor() {
        bindInput(this);
        this.resize();
        addEventListener('resize', () => this.resize());
        renderSetup(this.setup);
        this.preview();
        this.topIcons();
        let last = performance.now();
        const frame = (now: number) => {
            const dt = Math.min(0.1, (now - last) / 1000);
            last = now;
            this.frame(dt);
            requestAnimationFrame(frame);
        };
        requestAnimationFrame(frame);
    }

    // ---------- setup ----------
    preview() {
        this.w = new World(settingsOf(this.setup));
        this.w.revealAll = true;
        this.w.updateFog();
        this.r = new Renderer(this.w);
        this.r.updateFog();
        this.cam.z = 1;
        this.cam.x = this.w.n * TILE * 0.3;
        this.cam.y = this.w.n * TILE * 0.3;
        this.running = false;
        drawPreview(this.w, this.r.mini, this.setup);
    }

    start() {
        clearTimeout(this.previewT); // a pending preview must not replace the new game
        this.snd.unlock();
        this.snd.play('click');
        const s = settingsOf(this.setup),
            w = new World(s);
        this.begin(
            w,
            w
                .active()
                .filter((p) => !p.human)
                .map((p) => new AI(w, p.id, p.diff)),
        );
        const st = this.w.starts[1];
        this.centerOn((st.tx + 2) * TILE, (st.ty + 2) * TILE);
        const me = this.w.players[1],
            foes = this.w.active().filter((p) => this.w.hostile(1, p.id)).length;
        this.note(
            `You lead the ${CIVS[me.civ].name} on ${MAPS[s.map].name}. ${foes} rival${foes > 1 ? 's' : ''} stand${foes > 1 ? '' : 's'} in your way.`,
            'gold',
        );
        this.note(
            s.map === 'nomad'
                ? 'Nomad: pick a good spot and build a Town Center with your villagers!'
                : 'Right-click to command. Select villagers to build. Press F1 for help.',
            '',
        );
    }

    // Take over a world, new or loaded.
    begin(w: World, ais: AI[]) {
        this.w = w;
        this.r = new Renderer(w);
        this.ais = ais;
        w.on((e) => this.onEvent(e));
        this.sel.clear();
        this.groups.clear();
        this.placing = null;
        this.amove = this.patrol = false;
        this.page = 'main';
        this.paused = false;
        this.watching = w.over; // a game saved after its end goes on being looked at
        this.pings = [];
        this.tribs = {};
        this.running = true;
        this.r.updateFog();
        for (const id of ['menu', 'over', 'pause', 'loads']) $(id).classList.add('hidden');
        $('hud').classList.remove('hidden');
    }

    // ---------- saving ----------
    async saveGame() {
        const w = this.w,
            c = this.cam;
        const data = await compress(
            snapshot({ w, ais: this.ais, ui: { cam: { x: c.x, y: c.y, z: c.z }, groups: [...this.groups] } }),
        );
        const name = `${CIVS[w.players[1].civ].name} on ${MAPS[w.cfg.map]?.name ?? w.cfg.map}, ${fmt(w.time)}`; // a removed map in an old save keeps its key
        try {
            storeSave(name, data);
            this.note('Game saved.', 'gold');
        } catch {
            this.downloadSave(`crowns-castles-${w.cfg.map}-${fmt(w.time).replace(':', 'm')}s.txt`, data);
        }
    }

    // No browser storage (private mode, storage full): hand the save over as a file instead.
    downloadSave(filename: string, data: string) {
        const a = document.createElement('a');
        a.href = URL.createObjectURL(new Blob([data], { type: 'text/plain' }));
        a.download = filename;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 1000);
        this.note(
            'Browser storage is unavailable here, so the game was saved as a file. Use "Load from file" to continue it.',
            'gold',
        );
    }

    async loadGame(data: string) {
        try {
            const s = restore(await decompress(data.trim()));
            this.begin(s.w, s.ais);
            Object.assign(this.cam, s.ui.cam);
            this.clampCam();
            for (const [k, list] of s.ui.groups) this.groups.set(k, list as Ent[]);
            this.note(`Game loaded at ${fmt(s.w.time)}.`, 'gold');
        } catch (e) {
            console.error(e);
            this.err('That save could not be loaded.');
        }
    }

    showLoads() {
        const saves = listSaves(),
            d = (t: number) => new Date(t).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
        $('load-list').innerHTML = saves.length
            ? saves
                  .map(
                      (x) =>
                          `<div class="li"><span>${esc(x.name)}<small>${esc(d(x.date))}</small></span><button class="tb" data-load="${x.id}">Load</button><button class="tb" data-del="${x.id}" aria-label="Delete save">Delete</button></div>`,
                  )
                  .join('')
            : '<div class="empty">No saved games in this browser yet. Save from the pause menu (P), or load a downloaded save file.</div>';
        $('loads').classList.remove('hidden');
        $('pause').classList.add('hidden');
    }

    closeLoads() {
        $('loads').classList.add('hidden');
        if (this.running && this.paused) $('pause').classList.remove('hidden');
    }

    topIcons() {
        for (const r of RES) ($(`ri-${r}`) as HTMLImageElement).src = glyphIcon(RES_ICON[r], null);
        ($('ri-pop') as HTMLImageElement).src = glyphIcon('pop', null);
        ($('idle-img') as HTMLImageElement).src = glyphIcon('axe', '#3a2a1c');
        ($('idle-mil-img') as HTMLImageElement).src = glyphIcon('sword', '#4a2420');
    }

    resize() {
        const dpr = Math.min(2, devicePixelRatio || 1);
        this.cam.w = innerWidth;
        this.cam.h = innerHeight;
        this.canvas.width = innerWidth * dpr;
        this.canvas.height = innerHeight * dpr;
        this.canvas.style.width = innerWidth + 'px';
        this.canvas.style.height = innerHeight + 'px';
        this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        const ms = this.mini.clientWidth || 150;
        this.miniPx = this.mini.clientWidth;
        this.mini.width = ms * dpr;
        this.mini.height = ms * dpr;
        this.mctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    // ---------- events ----------
    onScreen(x: number, y: number) {
        const c = this.cam;
        return x > c.x - 40 && y > c.y - 40 && x < c.x + c.w / c.z + 40 && y < c.y + c.h / c.z + 40;
    }

    // How loud a sound at a world spot plays: full in the middle of the view, half at its edge, none off it.
    private heard(x: number, y: number) {
        if (!this.onScreen(x, y)) return 0;
        const c = this.cam,
            hw = c.w / c.z / 2,
            hh = c.h / c.z / 2,
            d = Math.max(Math.abs(x - c.x - hw) / hw, Math.abs(y - c.y - hh) / hh);
        return 1 - 0.5 * Math.min(1, d);
    }

    onEvent(e: GameEvent) {
        const w = this.w,
            s = this.snd,
            at = (x: number, y: number, kind: string) => {
                const l = this.heard(x, y);
                if (l) s.play(kind, l);
            };
        switch (e.type) {
            case 'attacked':
                if (e.owner === 1) {
                    s.play('alarm');
                    this.note('You are under attack!', 'red');
                    this.pings.push({ x: e.x, y: e.y, t: this.t });
                    this.lastAlert = { x: e.x, y: e.y };
                }
                break;
            case 'trained':
                if (e.owner === 1) s.play('trained');
                break;
            case 'ruins':
                if (e.owner === 1) {
                    this.note('Your scouts found treasure in ancient ruins: +100 gold, +100 food.', 'gold');
                    s.play('built');
                }
                break;
            case 'tribute': {
                if (e.to !== 1) break;
                // Several tributes in a row from one ally read as one line.
                const k = this.tribs[e.from],
                    got = k && this.w.time - k.t < 5 ? k.got : {};
                got[e.res] = (got[e.res] ?? 0) + e.amt;
                this.tribs[e.from] = { t: this.w.time, got };
                this.note(
                    `${this.w.players[e.from].name} sent you ${RES.filter((r) => got[r])
                        .map((r) => `${got[r]} ${r}`)
                        .join(', ')}.`,
                    'gold',
                    'tribute' + e.from,
                );
                break;
            }
            case 'farmOut':
                if (e.owner === 1) {
                    this.note('A farm ran out and there is not enough wood (60) to reseed it.', 'warn');
                    this.pings.push({ x: e.x, y: e.y, t: this.t });
                }
                break;
            case 'built':
                if (e.owner === 1) {
                    s.play('built');
                    if (e.b.type !== 'farm' && !e.b.def.wall && e.b.type !== 'house')
                        this.note(`${BLDS[e.b.type].name} completed.`, '');
                } else if (e.b.type === 'wonder' && e.owner !== WILD)
                    this.note(
                        `${this.w.players[e.owner].name} has completed a Wonder!`,
                        this.w.ally(1, e.owner) ? 'gold' : 'red',
                    );
                break;
            case 'research':
                if (e.owner === 1) {
                    s.play('research');
                    this.note(`${TECHS[e.tech].name} researched.`, '');
                }
                break;
            case 'age':
                if (e.owner === 1) {
                    s.play('age');
                    this.note(`Your people have advanced to the ${AGES[e.age]}!`, 'gold');
                } else
                    this.note(
                        `${this.w.players[e.owner].name} has advanced to the ${AGES[e.age]}.`,
                        this.w.ally(1, e.owner) ? '' : 'red',
                    );
                break;
            case 'death':
                if (e.e instanceof Building || e.e instanceof Unit)
                    at(e.x, e.y, e.e instanceof Building ? 'collapse' : 'death');
                break;
            case 'hit':
                at(e.x, e.y, e.melee ? 'sword' : 'boom');
                break;
            case 'shoot':
                at(e.x, e.y, 'arrow');
                break;
            case 'gather':
                if (e.u.owner === 1)
                    at(
                        e.u.x,
                        e.u.y,
                        e.res === 'wood' ? 'wood' : e.res === 'food' ? 'food' : e.u.task === 'build' ? 'build' : 'mine',
                    );
                break;
            case 'convert':
                at(e.x, e.y, 'convert');
                if (e.owner === 1) this.note('One of your units has been converted!', 'red');
                break;
            case 'defeated': {
                const p = this.w.players[e.owner];
                if (e.owner !== 1)
                    this.note(
                        `${p.name} (${CIVS[p.civ].name}) has been defeated.`,
                        this.w.ally(1, e.owner) ? 'red' : 'gold',
                    );
                break;
            }
            case 'end':
                s.play(e.win ? 'win' : 'lose');
                // Not if this game was left (quit or another loaded) in the meantime.
                setTimeout(() => this.w === w && this.running && this.gameOver(e.win, e.reason), 1200);
                break;
        }
    }

    // key: a note with the same key is replaced rather than stacked. Alerts (red) are the last to be pushed out.
    note(text: string, kind: string, key?: string) {
        const box = $('notes'),
            live = [...box.children] as HTMLElement[];
        if (live.some((c) => c.textContent === text && !c.classList.contains('fade'))) return;
        if (key) live.find((c) => c.dataset.key === key)?.remove();
        const el = document.createElement('div');
        el.className = 'note ' + kind;
        el.textContent = text;
        if (key) el.dataset.key = key;
        box.prepend(el);
        while (box.children.length > 4) {
            const all = [...box.children];
            (all.reverse().find((c) => !c.classList.contains('red')) ?? all[0]).remove();
        }
        setTimeout(() => el.classList.add('fade'), 4500);
        setTimeout(() => el.remove(), 5200);
    }

    gameOver(win: boolean, reason: string) {
        const w = this.w;
        $('over-title').textContent = win ? 'Victory!' : 'Defeat';
        $('over-sub').textContent =
            {
                conquest: win
                    ? 'Every rival realm has fallen. Your dynasty will be remembered.'
                    : 'Your realm has fallen.',
                wonder: win
                    ? 'Your Wonder stood for three minutes. The world bows to your dynasty.'
                    : 'A rival Wonder has outlasted your armies.',
                relics: win
                    ? 'Holding every relic, your faith has conquered the world.'
                    : 'A rival has gathered every relic.',
            }[reason] ?? '';
        const ps = w.active();
        const rows: [string, (i: number) => string | number][] = [
            ['Civilization', (i) => CIVS[w.players[i].civ].name],
            ['Play style', (i) => this.ais.find((a) => a.id === i)?.styleName ?? '-'],
            ['Score', (i) => w.score(w.players[i])],
            ['Age reached', (i) => AGES[w.players[i].age]],
            ['Units trained', (i) => w.players[i].stats.trained],
            ['Units killed', (i) => w.players[i].stats.killed],
            ['Units lost', (i) => w.players[i].stats.lost],
            ['Buildings razed', (i) => w.players[i].stats.razed],
            ['Resources gathered', (i) => Math.round(w.players[i].stats.gathered)],
        ];
        $('over-stats').innerHTML =
            `<tr><th></th>${ps.map((p) => `<th style="color:${p.light}">${esc(p.name)}${p.team ? ` <small>T${p.team}</small>` : ''}</th>`).join('')}</tr>` +
            rows.map(([n, f]) => `<tr><td>${n}</td>${ps.map((p) => `<td>${f(p.id)}</td>`).join('')}</tr>`).join('') +
            `<tr><td>Game time</td><td colspan="${ps.length}">${fmt(w.time)}</td></tr>`;
        $('over').classList.toggle('lose', !win);
        $('over').classList.remove('hidden');
        drawGraph(w, this.graph);
    }

    // ---------- frame ----------
    frame(dt: number) {
        this.t += dt;
        const w = this.w;
        if (this.running && !this.paused && (!w.over || this.watching)) {
            // No step longer than a normal frame's, however fast the game runs.
            const steps = Math.ceil(this.speed);
            const sdt = (dt * this.speed) / steps;
            for (let i = 0; i < steps; i++) {
                for (const a of this.ais) a.update(sdt);
                w.update(sdt);
            }
            if (Math.floor(w.time * 5) !== Math.floor((w.time - dt * this.speed) * 5)) this.r.updateFog();
        } else if (!this.running) {
            // Menu backdrop: slow drift across the map.
            this.cam.x += dt * 14;
            this.cam.y += dt * 8;
            w.update(0);
            if (this.cam.x > w.n * TILE * 0.6) {
                this.cam.x = w.n * TILE * 0.2;
                this.cam.y = w.n * TILE * 0.25;
            }
        }
        if (this.running && !this.paused && (!w.over || this.watching)) this.scroll(dt);
        this.pings = this.pings.filter((p) => this.t - p.t < 4);
        // Gone, inside a building, or an enemy (or animal) that walked out of sight.
        for (const e of [...this.sel])
            if (e.dead || (e instanceof Unit && (e.garrisoned || (e.owner !== 1 && !w.visibleTo(e)))))
                this.sel.delete(e);
        this.updateHover();
        this.r.draw(this.ctx, this.cam, this.t, this.sel, this.hover, this.ghost());
        if (this.drag && this.running) {
            const m = this.mouse;
            this.ctx.strokeStyle = 'rgba(255,255,255,0.9)';
            this.ctx.lineWidth = 1;
            this.ctx.fillStyle = 'rgba(255,255,255,0.08)';
            this.ctx.fillRect(this.drag.x, this.drag.y, m.x - this.drag.x, m.y - this.drag.y);
            this.ctx.strokeRect(this.drag.x + 0.5, this.drag.y + 0.5, m.x - this.drag.x, m.y - this.drag.y);
        }
        if (!this.running) return;
        const ms = this.mini.clientWidth;
        // Sized while the HUD was hidden (setup screen): match the buffer to what is shown now.
        if (ms && ms !== this.miniPx) this.resize();
        this.r.drawMinimap(this.mctx, ms, this.cam, this.t, this.pings, this.mmMode);
        if ((this.uiT -= dt) <= 0) {
            this.uiT = 0.1;
            this.hud.update();
        }
    }

    scroll(dt: number) {
        const c = this.cam,
            m = this.mouse,
            sp = (900 * dt) / c.z,
            k = this.keys;
        let dx = 0,
            dy = 0;
        if (k.has('arrowleft')) dx -= 1;
        if (k.has('arrowright')) dx += 1;
        if (k.has('arrowup')) dy -= 1;
        if (k.has('arrowdown')) dy += 1;
        if (m.in && !this.drag && !this.pan && document.hasFocus()) {
            if (m.x < 6) dx -= 1;
            else if (m.x > c.w - 6) dx += 1;
            if (m.y < 6) dy -= 1;
            else if (m.y > c.h - 6) dy += 1;
        }
        c.x += dx * sp;
        c.y += dy * sp;
        this.clampCam();
    }

    minZoom() {
        const c = this.cam,
            N = this.w.n * TILE + 160;
        return clamp(Math.max(c.w / N, (c.h - PANEL_H - 40) / N), 0.35, 1);
    }

    // The view may go past the map, black beyond it, until a map edge reaches the middle of the screen.
    clampCam() {
        const c = this.cam,
            N = this.w.n * TILE;
        c.z = Math.max(c.z, this.minZoom());
        const vw = c.w / c.z,
            vh = (c.h - PANEL_H - 40) / c.z,
            top = 40 / c.z;
        c.x = clamp(c.x, -vw / 2, N - vw / 2);
        c.y = clamp(c.y, -top - vh / 2, N - top - vh / 2);
    }

    centerOn(x: number, y: number) {
        this.cam.x = x - this.cam.w / this.cam.z / 2;
        this.cam.y = y - (this.cam.h - PANEL_H) / this.cam.z / 2;
        this.clampCam();
    }

    world(sx: number, sy: number) {
        return { x: sx / this.cam.z + this.cam.x, y: sy / this.cam.z + this.cam.y };
    }

    // ---------- picking ----------
    pick(x: number, y: number): Ent | null {
        const w = this.w;
        let best: Ent | null = null,
            bd = 14;
        for (const u of w.units) {
            if (u.garrisoned || !(u.owner === 1 || w.visibleTo(u))) continue;
            const d = dist(u.x, u.y - 3, x, y) - u.radius;
            if (d < bd) {
                bd = d;
                best = u;
            }
        }
        if (best) return best;
        for (const b of w.blds) {
            if (b.owner !== 1 && !this.r.explored(b)) continue;
            const x0 = b.tx * TILE,
                y0 = b.ty * TILE - (b.size === 1 ? 30 : 12);
            if (x >= x0 && x <= x0 + b.w * TILE && y >= y0 && y <= (b.ty + b.h) * TILE) return b;
        }
        for (const r of w.res) {
            if (r.animal) {
                if (w.visibleTo(r) && dist(r.x, r.y, x, y) < 12) return r;
                continue;
            }
            if (!this.r.explored(r)) continue;
            const big = r.type === 'tree' || r.type === 'pine';
            if (x >= r.tx * TILE && x < (r.tx + 1) * TILE && y >= r.ty * TILE - (big ? 26 : 4) && y < (r.ty + 1) * TILE)
                return r;
        }
        return null;
    }

    updateHover() {
        if (!this.running || !this.mouse.in) {
            this.hover = null;
            return;
        }
        const p = this.world(this.mouse.x, this.mouse.y);
        this.hover = this.placing ? null : this.pick(p.x, p.y);
        let cur = 'default';
        const own = this.myUnits();
        const h = this.hover;
        if (this.placing) cur = cursorUrl('hammer', 6, 6);
        else if (this.amove) cur = cursorUrl('amove', 16, 16);
        else if (this.patrol) cur = cursorUrl('patrol', 16, 16);
        else if (own.length && h) {
            const vil = own.some((u) => u.type === 'villager');
            if (this.w.hostile(1, h.owner) || (!vil && h instanceof Resource && h.animal && h.alive))
                cur = cursorUrl('sword', 6, 6);
            else if (vil && h instanceof Resource)
                cur = cursorUrl(h.res === 'wood' ? 'axe' : h.res === 'food' ? 'plow' : 'pick', 6, 6);
            else if (vil && h instanceof Building && h.owner === 1 && (!h.built || h.hp < this.w.bMax(h)))
                cur = cursorUrl('hammer', 6, 6);
            else if (vil && h instanceof Building && h.type === 'farm') cur = cursorUrl('plow', 6, 6);
        }
        if (this.canvas.style.cursor !== cur) this.canvas.style.cursor = cur;
    }

    myUnits() {
        return [...this.sel].filter((e): e is Unit => e instanceof Unit && e.owner === 1);
    }
    myBlds() {
        return [...this.sel].filter((e): e is Building => e instanceof Building && e.owner === 1);
    }

    // ---------- placement ----------
    wallLine(a: [number, number], b: [number, number]): [number, number][] {
        const out: [number, number][] = [];
        const [x0, y0] = a,
            [x1, y1] = b;
        const sx = Math.sign(x1 - x0),
            sy = Math.sign(y1 - y0);
        if (Math.abs(x1 - x0) >= Math.abs(y1 - y0)) {
            for (let x = x0; x !== x1 + sx || (sx === 0 && x === x0); x += sx || 1) {
                out.push([x, y0]);
                if (!sx) break;
            }
            for (let y = y0 + sy; sy && y !== y1 + sy; y += sy) out.push([x1, y]);
        } else {
            for (let y = y0; y !== y1 + sy; y += sy) out.push([x0, y]);
            for (let x = x0 + sx; sx && x !== x1 + sx; x += sx) out.push([x, y1]);
        }
        return out.slice(0, 40);
    }

    ghost(): Ghost | null {
        if (!this.placing || !this.running || !this.mouse.in) return null;
        const k = this.placing.kind,
            p = this.world(this.mouse.x, this.mouse.y);
        // A gate turns to run along the wall under the cursor.
        const vert = !!BLDS[k].gate && this.w.gateVert(Math.floor(p.x / TILE), Math.floor(p.y / TILE), 1),
            [fw, fh] = foot(k, vert);
        const tx = Math.floor(p.x / TILE - fw / 2 + 0.5),
            ty = Math.floor(p.y / TILE - fh / 2 + 0.5);
        const tiles = this.placing.start ? this.wallLine(this.placing.start, [tx, ty]) : [[tx, ty] as [number, number]];
        return { kind: k, tiles, vert, ok: tiles.map(([x, y]) => this.w.canPlace(k, x, y, 1, vert)) };
    }

    beginPlace(kind: BldKind) {
        const p = this.w.players[1];
        const req = this.w.buildReq(1, kind);
        if (req) return this.err(req);
        if (!this.w.afford(p, BLDS[kind].cost))
            return this.err(`Not enough ${this.w.missing(p, BLDS[kind].cost).join(' and ')}`);
        this.placing = { kind };
        this.amove = false;
        this.snd.play('click');
    }

    commitPlace(shift: boolean) {
        const g = this.ghost();
        if (!g || !this.placing) return;
        const builders = this.myUnits().filter((u) => u.type === 'villager'),
            chain = !!this.placing.chain;
        let placed = 0,
            error = '';
        g.tiles.forEach(([tx, ty], i) => {
            if (!g.ok[i]) return;
            // The builders start on the first piece (or queue it after earlier shift-placed work) and queue the rest of a wall line.
            const b = this.w.place(1, g.kind, tx, ty, [], g.vert);
            if (typeof b === 'string') {
                error ||= b;
                return;
            }
            for (const u of builders) this.w.give(u, { type: 'build', target: b }, placed > 0 || chain);
            placed++;
        });
        if (placed && shift) this.placing.chain = true;
        if (!placed) this.err(error || 'Cannot build there');
        else {
            this.snd.play('order');
            this.ack(true);
            if (!shift || !this.w.afford(this.w.players[1], BLDS[g.kind].cost)) this.placing = null;
        }
        if (this.placing) this.placing.start = undefined;
    }

    err(msg: string) {
        this.snd.play('error');
        this.note(msg, 'warn');
    }

    // ---------- commands ----------
    rightClick(sx: number, sy: number, shift = false) {
        const p = this.world(sx, sy),
            w = this.w;
        const units = this.myUnits();
        const target = this.pick(p.x, p.y);
        if (units.length && this.patrol) {
            w.moveGroup(
                units.filter((u) => u.def.atk > 0),
                p.x,
                p.y,
                false,
                shift,
                true,
            );
            this.r.markers.push({ x: p.x, y: p.y, t: this.t, color: '#ffd84a' });
            this.patrol = false;
            this.snd.play('order');
            this.ack(true);
            return;
        }
        if (units.length) {
            if (target && !(target instanceof Unit && units.includes(target))) {
                w.command(units, target, 1, shift);
                const hostile = w.hostile(1, target.owner);
                this.r.markers.push({
                    x: target.x,
                    y: target.y,
                    t: this.t,
                    color: hostile ? '#ff5a4a' : target instanceof Resource ? '#ffe680' : '#7dff7a',
                });
                if (hostile) this.r.markers.push({ x: target.x, y: target.y, t: this.t + 0.15, color: '#ff5a4a' });
            } else {
                w.moveGroup(units, p.x, p.y, this.amove, shift);
                this.r.markers.push({ x: p.x, y: p.y, t: this.t, color: this.amove ? '#ff9a4a' : '#7dff7a' });
            }
            this.amove = false;
            this.snd.play('order');
            this.ack(true);
            return;
        }
        const blds = this.myBlds().filter((b) => b.built && trainsAt(this.w.players[1], b.type).length);
        for (const b of blds) b.rally = { x: p.x, y: p.y, ent: target ?? undefined };
        if (blds.length) {
            this.r.markers.push({ x: p.x, y: p.y, t: this.t, color: '#7dff7a' });
            this.snd.play('order');
        }
    }

    select(list: Ent[], add: boolean) {
        if (!add) this.sel.clear();
        for (const e of list) this.sel.add(e);
        this.page = 'main';
        this.amove = this.patrol = false;
        if (list.length) this.snd.play('select');
        this.ack(false);
    }

    // Voice of the first own unit in the selection.
    ack(order: boolean) {
        const u = this.myUnits()[0];
        if (!u) return;
        const d = u.def;
        this.snd.voice(
            u.type === 'villager'
                ? 'villager'
                : u.type === 'monk'
                  ? 'monk'
                  : d.naval
                    ? 'ship'
                    : d.tag === 'siege'
                      ? 'siege'
                      : d.tag === 'cavalry'
                        ? 'cavalry'
                        : d.range
                          ? 'archer'
                          : 'infantry',
            order,
        );
    }

    boxSelect(x0: number, y0: number, x1: number, y1: number, add: boolean) {
        const a = this.world(Math.min(x0, x1), Math.min(y0, y1)),
            b = this.world(Math.max(x0, x1), Math.max(y0, y1));
        const units = this.w.units.filter(
            (u) => u.owner === 1 && !u.garrisoned && u.x >= a.x && u.x <= b.x && u.y >= a.y - 6 && u.y <= b.y + 6,
        );
        if (units.length) this.select(units, add);
        else if (!add) this.sel.clear();
    }

    clickSelect(sx: number, sy: number, add: boolean) {
        const p = this.world(sx, sy);
        const e = this.pick(p.x, p.y);
        const now = performance.now();
        if (e && e instanceof Unit && e.owner === 1 && this.lastClick.id === e.id && now - this.lastClick.t < 350) {
            const a = this.world(0, 0),
                b = this.world(this.cam.w, this.cam.h);
            this.select(
                this.w.units.filter(
                    (u) =>
                        u.owner === 1 &&
                        u.type === e.type &&
                        !u.garrisoned &&
                        u.x > a.x &&
                        u.x < b.x &&
                        u.y > a.y &&
                        u.y < b.y,
                ),
                add,
            );
            return;
        }
        if (e && e instanceof Building && e.owner === 1 && this.lastClick.id === e.id && now - this.lastClick.t < 350) {
            this.select(
                this.w.blds.filter((o) => o.owner === 1 && o.type === e.type && o.built),
                add,
            );
            return;
        }
        this.lastClick = { t: now, id: e?.id ?? 0 };
        if (!e) {
            if (!add) this.sel.clear();
            this.page = 'main';
            return;
        }
        if (add && e.owner === 1 && e instanceof Unit) {
            if (this.sel.has(e)) this.sel.delete(e);
            else this.sel.add(e);
            return;
        }
        this.select([e], false);
    }

    deleteSel() {
        for (const e of [...this.sel]) {
            if (e.owner !== 1) continue;
            if (e instanceof Building && !e.built && e.progress < 0.01)
                this.w.pay(this.w.players[1], BLDS[e.type].cost, -1);
            if (e instanceof Building) for (let i = e.queue.length - 1; i >= 0; i--) this.w.cancel(e, i);
            this.w.kill(e);
        }
        this.sel.clear();
    }

    rightClickWorld(x: number, y: number) {
        const units = this.myUnits();
        if (units.length) {
            this.w.moveGroup(units, x, y, this.amove);
            this.amove = false;
            this.snd.play('order');
            this.ack(true);
        }
    }

    toMenu() {
        this.paused = false;
        $('pause').classList.add('hidden');
        $('over').classList.add('hidden');
        $('hud').classList.add('hidden');
        $('menu').classList.remove('hidden');
        this.preview();
    }

    togglePause() {
        if (!this.running) return;
        this.paused = !this.paused;
        $('pause').classList.toggle('hidden', !this.paused);
    }

    // Idle units of the player: villagers, or military (ships included, fishing ships not).
    idle(military: boolean) {
        return this.w.units.filter(
            (u) =>
                u.owner === 1 &&
                u.order.type === 'idle' &&
                !u.garrisoned &&
                (military
                    ? u.type !== 'villager' && u.def.atk > 0 && u.type !== 'fishing_ship'
                    : u.type === 'villager'),
        );
    }

    nextIdle(military = false) {
        const idle = this.idle(military);
        if (!idle.length) return;
        const u = idle[this.idleIdx++ % idle.length];
        this.select([u], false);
        this.centerOn(u.x, u.y);
    }
}
