/*
 * Copyright (c) 2026 Bastiaan van der Plaat
 *
 * SPDX-License-Identifier: MIT
 */

// Procedural unit sprites: every unit, animal and ship is drawn from shapes in its team colors.
import { UnitKind, UNITS } from './defs';
import { scratch, Unit } from './entities';
import { icon, Team } from './sprites';
import { shade } from './util';

type C = CanvasRenderingContext2D;
const UNIT_SCALE = 1.3;
export const SKIN = ['#f1c8a0', '#d9a77c', '#b07a52', '#f5d5b5'];

// ---------- units ----------
// Far zoom stand-in: body, head and facing in team colors with a handful of draw calls.
export function drawDot(c: C, u: Unit, team: Team) {
    const r = u.radius * UNIT_SCALE,
        big = u.def.tag === 'cavalry' || u.def.tag === 'siege';
    c.fillStyle = 'rgba(0,0,0,0.25)';
    c.fillRect(u.x - r + 2, u.y - r * 0.4 + 3, r * 2, r * 0.9);
    c.fillStyle = u.type === 'villager' ? team.light : team.color;
    c.strokeStyle = team.dark;
    c.lineWidth = 2;
    c.beginPath();
    if (big) c.ellipse(u.x, u.y, r, r * 0.6, u.facing, 0, 7);
    else c.arc(u.x, u.y, r * 0.75, 0, 7);
    c.fill();
    c.stroke();
    c.fillStyle = u.def.tag === 'animal' ? '#6b6f75' : '#f0d2b0';
    c.fillRect(u.x + Math.cos(u.facing) * r * 0.5 - 2, u.y + Math.sin(u.facing) * r * 0.5 - 2, 4, 4);
}

// Unit gradients sit in each unit's local space, so one per shape and color serves every unit (and every frame).
const grads = new Map<string, CanvasGradient>();
function radial(c: C, x0: number, y0: number, r0: number, r1: number, inner: string, outer: string) {
    const k = `${x0},${y0},${r0},${r1},${inner},${outer}`;
    let g = grads.get(k);
    if (!g) {
        g = c.createRadialGradient(x0, y0, r0, 0, 0, r1);
        g.addColorStop(0, inner);
        g.addColorStop(1, outer);
        grads.set(k, g);
    }
    return g;
}
export function drawUnit(c: C, u: Unit, team: Team, now: number) {
    const r = u.radius,
        tag = u.def.tag;
    c.save();
    c.translate(u.x, u.y);
    if (tag !== 'ship') {
        c.fillStyle = 'rgba(0,0,0,0.25)';
        c.beginPath();
        c.ellipse(1.5, 4.5, r * 1.4, r * 0.75, 0, 0, 7);
        c.fill();
    }
    c.scale(UNIT_SCALE, UNIT_SCALE);
    c.rotate(u.facing);
    const swing = u.anim > 0 ? Math.sin((1 - u.anim / 0.4) * Math.PI) : 0;
    const work =
        u.task && !u.moving && (u.order.type === 'gather' || u.order.type === 'build')
            ? Math.max(0, Math.sin(now * 8 + u.id))
            : 0;
    const step = u.moving ? Math.sin(u.walk) : 0;
    const skin = SKIN[u.id % SKIN.length];
    if (tag === 'ship') drawShip(c, u, team, now, swing);
    else if (tag === 'animal') drawWolf(c, step, swing);
    else if (tag === 'trade') drawCart(c, u, team, step);
    else if (u.type === 'war_elephant') drawElephant(c, team, step, swing);
    else if (tag === 'cavalry') drawRider(c, u, team, step, swing, skin);
    else if (u.type === 'ram') drawRam(c, team, swing);
    else if (u.type === 'mangonel') drawMangonel(c, team, swing, u.cd);
    else if (u.type === 'trebuchet') drawTrebuchet(c, team, u.deploy, u.cd / u.def.reload);
    else drawFoot(c, u, team, step, Math.max(swing, work), skin);
    c.restore();
    if (u.hitFlash > 0) {
        c.fillStyle = 'rgba(255,255,255,0.5)';
        c.beginPath();
        c.arc(u.x, u.y, r, 0, 7);
        c.fill();
    }
    if (u.type === 'monk' && u.order.type === 'convert' && u.channel > 0) {
        c.strokeStyle = `rgba(255,246,168,${0.4 + 0.4 * Math.sin(now * 10)})`;
        c.lineWidth = 1.5;
        c.beginPath();
        c.arc(u.x, u.y, 10 + ((now * 10) % 6), 0, 7);
        c.stroke();
    }
}

function drawFoot(c: C, u: Unit, team: Team, step: number, act: number, skin: string) {
    const type = u.type;
    // Feet.
    c.fillStyle = '#4a3020';
    c.beginPath();
    c.ellipse(step * 3.5, 2.8, 2.2, 1.6, 0, 0, 7);
    c.fill();
    c.beginPath();
    c.ellipse(-step * 3.5, -2.8, 2.2, 1.6, 0, 0, 7);
    c.fill();
    // Carry bundle.
    if (u.carry && u.carry.amt > 0.5) {
        const col = { food: '#d64b3a', wood: '#a06a35', gold: '#ffd84a', stone: '#b8bcc2' }[u.carry.res];
        c.fillStyle = col;
        c.strokeStyle = 'rgba(0,0,0,0.4)';
        c.lineWidth = 0.8;
        c.beginPath();
        c.ellipse(-5.5, 0, 3.5, 4.5, 0, 0, 7);
        c.fill();
        c.stroke();
    }
    if (u.relic) drawRelic(c, -7, 0, 0.6);
    if (type === 'archer' || type === 'longbow') {
        c.fillStyle = '#7a4f2a';
        c.fillRect(-7, -1, 4, 6);
        c.fillStyle = '#e8e2d0';
        c.fillRect(-8, 0, 2, 1);
        c.fillRect(-8, 2.5, 2, 1);
    }
    // Body.
    const body = type === 'monk' ? '#8a6a3a' : type === 'villager' ? team.light : team.color;
    c.fillStyle = radial(c, -1, -2, 1, 7, shade(body, 0.25), shade(body, -0.15));
    c.strokeStyle = 'rgba(30,20,10,0.65)';
    c.lineWidth = 1;
    c.beginPath();
    c.ellipse(0, 0, type === 'monk' ? 5.5 : 4.5, type === 'monk' ? 7 : 6.2, 0, 0, 7);
    c.fill();
    c.stroke();
    if (type === 'villager') {
        c.fillStyle = team.dark;
        c.fillRect(-1, -6, 2, 12);
    }
    if (type === 'monk') {
        c.strokeStyle = team.color;
        c.lineWidth = 1.5;
        c.beginPath();
        c.moveTo(1, -6);
        c.lineTo(1, 6);
        c.stroke();
    }
    // Arms and gear.
    const arm = (y: number, x = 2.5) => {
        c.fillStyle = skin;
        c.beginPath();
        c.arc(x, y, 1.8, 0, 7);
        c.fill();
    };
    const reach = act * 4;
    switch (type) {
        case 'militia': {
            c.save();
            c.translate(2, 5);
            c.rotate(-0.9 + act * 1.8);
            c.fillStyle = '#c9a227';
            c.fillRect(-1, -2, 2, 4);
            c.fillStyle = '#e4e9ee';
            c.strokeStyle = 'rgba(30,30,30,0.6)';
            c.lineWidth = 0.6;
            c.beginPath();
            c.moveTo(1, -1);
            c.lineTo(12, -0.8);
            c.lineTo(13.5, 0);
            c.lineTo(12, 0.8);
            c.lineTo(1, 1);
            c.fill();
            c.stroke();
            c.restore();
            arm(5, 2);
            c.fillStyle = team.dark;
            c.strokeStyle = '#c9cdd2';
            c.lineWidth = 1.2;
            c.beginPath();
            c.ellipse(3.5, -5, 2.2, 4, 0, 0, 7);
            c.fill();
            c.stroke();
            break;
        }
        case 'spearman': {
            const th = act * 6;
            c.strokeStyle = '#8d6539';
            c.lineWidth = 1.5;
            c.beginPath();
            c.moveTo(-6 + th, 4);
            c.lineTo(16 + th, 4);
            c.stroke();
            c.fillStyle = '#dfe5ea';
            c.beginPath();
            c.moveTo(16 + th, 2.5);
            c.lineTo(20 + th, 4);
            c.lineTo(16 + th, 5.5);
            c.fill();
            arm(4, 3 + th * 0.5);
            arm(-3, 2);
            break;
        }
        case 'archer':
        case 'longbow':
        case 'skirmisher': {
            if (type === 'skirmisher') {
                c.strokeStyle = '#8d6539';
                c.lineWidth = 1.3;
                c.beginPath();
                c.moveTo(-4 + reach, 4);
                c.lineTo(10 + reach * 2, 4);
                c.stroke();
                c.fillStyle = '#c9cdd2';
                c.beginPath();
                c.moveTo(10 + reach * 2, 3);
                c.lineTo(13 + reach * 2, 4);
                c.lineTo(10 + reach * 2, 5);
                c.fill();
                arm(4, 3 + reach);
                c.fillStyle = shade(team.color, -0.3);
                c.beginPath();
                c.arc(2, -5, 2.6, 0, 7);
                c.fill();
            } else {
                const big = type === 'longbow' ? 1.35 : 1;
                c.strokeStyle = '#7a4f2a';
                c.lineWidth = 1.6;
                c.beginPath();
                c.arc(4, 0, 7 * big, -1.1, 1.1);
                c.stroke();
                c.strokeStyle = 'rgba(255,255,255,0.7)';
                c.lineWidth = 0.6;
                c.beginPath();
                c.moveTo(4 + Math.cos(-1.1) * 7 * big, Math.sin(-1.1) * 7 * big);
                c.lineTo(4 - act * 4, 0);
                c.lineTo(4 + Math.cos(1.1) * 7 * big, Math.sin(1.1) * 7 * big);
                c.stroke();
                arm(0, 10 * big - 2);
                arm(0, 3 - act * 3);
            }
            break;
        }
        case 'throwing_axeman': {
            c.save();
            c.translate(2, 5);
            c.rotate(-1 + act * 2);
            c.strokeStyle = '#6b4a2b';
            c.lineWidth = 1.6;
            c.beginPath();
            c.moveTo(0, 0);
            c.lineTo(9, 0);
            c.stroke();
            c.fillStyle = '#d4dae0';
            c.beginPath();
            c.moveTo(7, -1);
            c.lineTo(11, -4);
            c.lineTo(11, 3);
            c.closePath();
            c.fill();
            c.restore();
            arm(5, 2);
            arm(-4, 2);
            break;
        }
        case 'teutonic_knight': {
            c.save();
            c.translate(2, 5.5);
            c.rotate(-0.9 + act * 1.8);
            c.fillStyle = '#e4e9ee';
            c.strokeStyle = 'rgba(30,30,30,0.6)';
            c.lineWidth = 0.6;
            c.beginPath();
            c.moveTo(1, -1.2);
            c.lineTo(15, -1);
            c.lineTo(17, 0);
            c.lineTo(15, 1);
            c.lineTo(1, 1.2);
            c.fill();
            c.stroke();
            c.fillStyle = '#4a4f55';
            c.fillRect(-1, -3, 2, 6);
            c.restore();
            c.fillStyle = '#f3efe4';
            c.strokeStyle = '#2a2a2a';
            c.lineWidth = 1.2;
            c.beginPath();
            c.ellipse(3.5, -5.5, 2.6, 4.6, 0, 0, 7);
            c.fill();
            c.stroke();
            c.fillStyle = '#1e1e1e';
            c.fillRect(2.9, -9, 1.2, 7);
            c.fillRect(1.5, -6.2, 4, 1.2);
            break;
        }
        case 'samurai': {
            // Katana held two-handed, lacquered shoulder plates.
            c.save();
            c.translate(3, 3);
            c.rotate(-1.1 + act * 2.1);
            c.fillStyle = '#1e1e1e';
            c.fillRect(-1, -1.2, 4, 2.4);
            c.strokeStyle = '#eef2f5';
            c.lineWidth = 1.4;
            c.beginPath();
            c.moveTo(3, 0);
            c.quadraticCurveTo(10, -1.5, 16, -0.5);
            c.stroke();
            c.restore();
            arm(3, 3);
            arm(-1, 3.5);
            c.fillStyle = team.dark;
            c.strokeStyle = '#1e1e1e';
            c.lineWidth = 0.8;
            for (const k of [1, -1]) {
                c.beginPath();
                c.ellipse(-0.5, k * 5, 3, 1.8, 0, 0, 7);
                c.fill();
                c.stroke();
            }
            break;
        }
        case 'berserk': {
            // Bearded axe and a round shield in team colors.
            c.save();
            c.translate(2, 5);
            c.rotate(-1 + act * 2);
            c.strokeStyle = '#6b4a2b';
            c.lineWidth = 1.8;
            c.beginPath();
            c.moveTo(0, 0);
            c.lineTo(12, 0);
            c.stroke();
            c.fillStyle = '#d4dae0';
            c.strokeStyle = 'rgba(30,30,30,0.6)';
            c.lineWidth = 0.6;
            c.beginPath();
            c.moveTo(9, 0);
            c.lineTo(13, -4.5);
            c.quadraticCurveTo(15, 0, 13, 3.5);
            c.closePath();
            c.fill();
            c.stroke();
            c.restore();
            arm(5, 2);
            c.fillStyle = team.color;
            c.strokeStyle = '#5b3f22';
            c.lineWidth = 1.4;
            c.beginPath();
            c.arc(2.5, -5.5, 4.2, 0, 7);
            c.fill();
            c.stroke();
            c.fillStyle = '#c9cdd2';
            c.beginPath();
            c.arc(2.5, -5.5, 1.3, 0, 7);
            c.fill();
            break;
        }
        case 'monk': {
            c.strokeStyle = '#6b4a2b';
            c.lineWidth = 1.5;
            c.beginPath();
            c.moveTo(-2, 6);
            c.lineTo(10, 6);
            c.stroke();
            c.fillStyle = '#d9a336';
            c.beginPath();
            c.arc(10, 6, 1.8, 0, 7);
            c.fill();
            arm(6, 4);
            if (u.order.type === 'heal' && u.anim > 0) {
                c.fillStyle = 'rgba(160,255,160,0.5)';
                c.beginPath();
                c.arc(8, 0, 3 + act * 2, 0, 7);
                c.fill();
            }
            break;
        }
        default: {
            // Villager tools.
            const tool = u.task;
            if (tool) {
                c.save();
                c.translate(3, 4);
                c.rotate(-1.2 + act * 1.6);
                c.strokeStyle = '#8d6539';
                c.lineWidth = 1.4;
                c.beginPath();
                c.moveTo(0, 0);
                c.lineTo(10, 0);
                c.stroke();
                if (tool === 'wood') {
                    c.fillStyle = '#c9d0d7';
                    c.fillRect(8, -3, 3, 4);
                } else if (tool === 'gold' || tool === 'stone') {
                    c.strokeStyle = '#9aa3ad';
                    c.lineWidth = 1.6;
                    c.beginPath();
                    c.moveTo(10, -4);
                    c.quadraticCurveTo(12, 0, 10, 4);
                    c.stroke();
                } else if (tool === 'build') {
                    c.fillStyle = '#9aa3ad';
                    c.fillRect(8.5, -2.5, 3, 5);
                } else {
                    c.strokeStyle = '#c9a227';
                    c.beginPath();
                    c.moveTo(10, 0);
                    c.lineTo(10, 4);
                    c.stroke();
                }
                c.restore();
            }
            arm(4.5, 2 + (tool ? 1 : 0));
            arm(-4.5, 2);
        }
    }
    // Head.
    const helmet = type === 'militia' || type === 'spearman' || type === 'teutonic_knight' || type === 'berserk';
    c.fillStyle = type === 'monk' ? '#7a5a2e' : helmet ? '#a8b0b8' : skin;
    c.strokeStyle = 'rgba(30,20,10,0.6)';
    c.lineWidth = 0.8;
    c.beginPath();
    c.arc(0.5, 0, 3.3, 0, 7);
    c.fill();
    c.stroke();
    if (type === 'samurai') {
        c.fillStyle = '#26221f';
        c.beginPath();
        c.arc(0, 0, 3.6, Math.PI * 0.35, Math.PI * 1.65);
        c.fill();
        c.strokeStyle = '#d9a336';
        c.lineWidth = 1.1;
        c.beginPath();
        c.moveTo(2.6, -2.8);
        c.lineTo(1.4, 0);
        c.lineTo(2.6, 2.8);
        c.stroke();
    } else if (type === 'berserk') {
        c.fillStyle = '#9aa3ad';
        c.beginPath();
        c.arc(-0.3, 0, 2.9, 0, 7);
        c.fill();
        c.fillStyle = '#efe6cf';
        c.strokeStyle = 'rgba(60,40,20,0.6)';
        c.lineWidth = 0.5;
        for (const k of [1, -1]) {
            c.beginPath();
            c.moveTo(-0.5, k * 2.2);
            c.quadraticCurveTo(-1, k * 5.5, -4, k * 6);
            c.quadraticCurveTo(-1.8, k * 4.2, -1.6, k * 2);
            c.closePath();
            c.fill();
            c.stroke();
        }
        c.fillStyle = '#b4703a';
        c.beginPath();
        c.arc(3, 0, 1.6, -1.2, 1.2);
        c.fill(); // beard
    } else if (type === 'teutonic_knight') {
        c.fillStyle = '#8f98a3';
        c.fillRect(-2.8, -2.8, 5.6, 5.6);
        c.fillStyle = '#1e1e1e';
        c.fillRect(1.5, -2, 1, 4);
    } else if (helmet) {
        c.fillStyle = '#e1e6ea';
        c.beginPath();
        c.arc(-0.3, -1, 1.3, 0, 7);
        c.fill();
        if (u.type === 'militia') {
            c.fillStyle = team.color;
            c.fillRect(-2.5, -0.7, 4, 1.4);
        }
    } else if (type === 'villager') {
        c.fillStyle = '#e3c77a';
        c.beginPath();
        c.arc(0.3, 0, 2.6, 0, 7);
        c.fill();
        c.strokeStyle = '#b89545';
        c.stroke();
    } else if (type === 'archer' || type === 'longbow') {
        c.fillStyle = type === 'longbow' ? '#3f6b2e' : team.dark;
        c.beginPath();
        c.arc(-0.3, 0, 2.6, Math.PI * 0.4, Math.PI * 1.6);
        c.fill();
    } else if (type !== 'monk') {
        c.fillStyle = '#5a3b22';
        c.beginPath();
        c.arc(-0.6, 0, 2.4, Math.PI * 0.5, Math.PI * 1.5);
        c.fill();
    }
}

function drawRider(c: C, u: Unit, team: Team, step: number, act: number, skin: string) {
    const cata = u.type === 'cataphract',
        knight = u.type === 'knight' || cata;
    const horse = cata ? '#8f969e' : knight ? '#e6e0d6' : ['#8a5a33', '#6b4626', '#a0703f'][u.id % 3];
    c.fillStyle = '#2a211c';
    for (const [lx, ly, ph] of [
        [7, 4, 1],
        [7, -4, -1],
        [-7, 4, -1],
        [-7, -4, 1],
    ]) {
        c.beginPath();
        c.arc(lx + step * 2.5 * ph, ly, 1.7, 0, 7);
        c.fill();
    }
    c.strokeStyle = '#3a2a1c';
    c.lineWidth = 2;
    c.beginPath();
    c.moveTo(-10, 0);
    c.quadraticCurveTo(-14, step * 2, -16, 1);
    c.stroke();
    c.fillStyle = radial(c, -2, -3, 1, 12, shade(horse, 0.2), shade(horse, -0.2));
    c.strokeStyle = 'rgba(30,20,10,0.6)';
    c.lineWidth = 1;
    c.beginPath();
    c.ellipse(0, 0, 11, 5.5, 0, 0, 7);
    c.fill();
    c.stroke();
    c.beginPath();
    c.ellipse(12, 0, 4.5, 2.8, 0, 0, 7);
    c.fill();
    c.stroke();
    c.fillStyle = '#2a211c';
    c.fillRect(8, -1, 4, 2);
    if (knight) {
        c.fillStyle = team.color;
        c.globalAlpha = 0.9;
        c.beginPath();
        c.ellipse(-1, 0, 9, 6.2, 0, 0, 7);
        c.fill();
        c.globalAlpha = 1;
        c.fillStyle = '#ffd84a';
        c.fillRect(-9, -0.5, 16, 1);
        if (cata) {
            c.strokeStyle = 'rgba(40,40,50,0.45)';
            c.lineWidth = 0.6;
            for (let x = -8; x < 8; x += 2.5) {
                c.beginPath();
                c.arc(x, 0, 2.2, 0.3, Math.PI - 0.3);
                c.stroke();
            }
        }
    }
    // Rider.
    c.fillStyle = team.color;
    c.strokeStyle = 'rgba(30,20,10,0.65)';
    c.beginPath();
    c.ellipse(-1, 0, 3.8, 5.2, 0, 0, 7);
    c.fill();
    c.stroke();
    if (u.def.projectile) {
        c.strokeStyle = '#7a4f2a';
        c.lineWidth = 1.5;
        c.beginPath();
        c.arc(3, 0, 6.5, -1.1, 1.1);
        c.stroke();
        c.strokeStyle = 'rgba(255,255,255,0.7)';
        c.lineWidth = 0.6;
        c.beginPath();
        c.moveTo(3 + Math.cos(-1.1) * 6.5, Math.sin(-1.1) * 6.5);
        c.lineTo(3 - act * 3, 0);
        c.lineTo(3 + Math.cos(1.1) * 6.5, Math.sin(1.1) * 6.5);
        c.stroke();
        c.fillStyle = '#7a4f2a';
        c.fillRect(-6, -4, 3, 6);
    } else if (knight) {
        c.strokeStyle = '#8d6539';
        c.lineWidth = 1.6;
        c.beginPath();
        c.moveTo(-4 + act * 5, 5);
        c.lineTo(20 + act * 5, 5);
        c.stroke();
        c.fillStyle = '#dfe5ea';
        c.beginPath();
        c.moveTo(20 + act * 5, 3.8);
        c.lineTo(24 + act * 5, 5);
        c.lineTo(20 + act * 5, 6.2);
        c.fill();
        c.fillStyle = team.dark;
        c.strokeStyle = '#c9cdd2';
        c.beginPath();
        c.ellipse(1, -5, 2, 3.5, 0, 0, 7);
        c.fill();
        c.stroke();
    } else {
        c.save();
        c.translate(0, 4.5);
        c.rotate(-0.8 + act * 1.6);
        c.fillStyle = '#e4e9ee';
        c.fillRect(0, -0.8, 11, 1.6);
        c.restore();
    }
    c.fillStyle = knight ? '#b9c1c9' : skin;
    c.strokeStyle = 'rgba(30,20,10,0.6)';
    c.lineWidth = 0.8;
    c.beginPath();
    c.arc(-0.5, 0, 3, 0, 7);
    c.fill();
    c.stroke();
    if (knight) {
        c.fillStyle = team.color;
        c.fillRect(-3, -0.6, 4, 1.2);
    } else {
        c.fillStyle = team.dark;
        c.beginPath();
        c.arc(-1, 0, 2.3, Math.PI * 0.5, Math.PI * 1.5);
        c.fill();
    }
}

// Ships point along +x. Hull, deck, then mast and sail in team colors.
// Trade cart: an ox pulls a two-wheeled cart; loaded with bales on the way home.
function drawCart(c: C, u: Unit, team: Team, step: number) {
    c.fillStyle = '#2a211c';
    for (const [lx, ly] of [
        [11, 2.2],
        [11, -2.2],
        [6.5, 2.2],
        [6.5, -2.2],
    ]) {
        c.beginPath();
        c.arc(lx + (lx > 9 ? step : -step) * 1.2, ly, 1.1, 0, 7);
        c.fill();
    }
    c.fillStyle = '#7a5a3a';
    c.beginPath();
    c.ellipse(8.8, 0, 4.6, 2.8, 0, 0, 7);
    c.fill();
    c.fillStyle = '#5c4129';
    c.beginPath();
    c.ellipse(13.6, 0, 1.9, 1.6, 0, 0, 7);
    c.fill();
    c.strokeStyle = '#e8dcc0';
    c.lineWidth = 0.8;
    c.beginPath();
    c.moveTo(12.6, -1.4);
    c.lineTo(13.4, -3);
    c.moveTo(12.6, 1.4);
    c.lineTo(13.4, 3);
    c.stroke();
    c.strokeStyle = '#5b3f22';
    c.lineWidth = 1.2;
    c.beginPath();
    c.moveTo(4.5, -2);
    c.lineTo(-1, -2.2);
    c.moveTo(4.5, 2);
    c.lineTo(-1, 2.2);
    c.stroke();
    for (const k of [1, -1]) {
        c.fillStyle = '#3a2a1c';
        c.fillRect(-7, k * 5.4 - 1, 6, 2);
    }
    c.fillStyle = '#9a6c38';
    c.strokeStyle = '#4a3018';
    c.lineWidth = 0.8;
    c.fillRect(-9, -4.6, 9, 9.2);
    c.strokeRect(-9, -4.6, 9, 9.2);
    c.fillStyle = team.color;
    c.fillRect(-9, -4.6, 1.8, 9.2);
    if (u.carry?.amt)
        for (const [bx, by] of [
            [-6.4, -2],
            [-6.4, 2],
            [-2.6, -2],
            [-2.6, 2],
        ]) {
            c.fillStyle = '#d8c48a';
            c.beginPath();
            c.arc(bx, by, 1.9, 0, 7);
            c.fill();
            c.strokeStyle = '#8a7444';
            c.lineWidth = 0.5;
            c.stroke();
        }
}

function drawShip(c: C, u: Unit, team: Team, now: number, act: number) {
    const type = u.type,
        L = type === 'fishing_ship' ? 13 : type === 'longboat' ? 18 : type === 'trade_cog' ? 15 : 16,
        W = type === 'transport_ship' ? 8 : type === 'fishing_ship' ? 5.5 : 6.5;
    c.rotate(Math.sin(now * 1.6 + u.id) * 0.03);
    if (u.moving) {
        c.strokeStyle = 'rgba(255,255,255,0.55)';
        c.lineWidth = 1.4;
        for (const k of [1, -1]) {
            c.beginPath();
            c.moveTo(L - 2, 0);
            c.quadraticCurveTo(-L * 0.6, k * (W + 3), -L * 1.6, k * (W + 7));
            c.stroke();
        }
    }
    c.fillStyle = 'rgba(10,40,70,0.3)';
    c.beginPath();
    c.ellipse(1, 2, L + 2, W + 1.5, 0, 0, 7);
    c.fill();
    const hull = type === 'fire_ship' ? '#4a3426' : '#8a5a2e';
    c.beginPath();
    c.moveTo(L + 3, 0);
    c.quadraticCurveTo(L - 2, -W - 1, -L * 0.3, -W);
    c.lineTo(-L, -W * 0.75);
    c.lineTo(-L, W * 0.75);
    c.lineTo(-L * 0.3, W);
    c.quadraticCurveTo(L - 2, W + 1, L + 3, 0);
    c.closePath();
    c.fillStyle = hull;
    c.strokeStyle = '#2e1d10';
    c.lineWidth = 1.2;
    c.fill();
    c.stroke();
    c.beginPath();
    c.moveTo(L, 0);
    c.quadraticCurveTo(L - 3, -W + 1.6, -L * 0.3, -W + 1.6);
    c.lineTo(-L + 1.6, -W * 0.6);
    c.lineTo(-L + 1.6, W * 0.6);
    c.lineTo(-L * 0.3, W - 1.6);
    c.quadraticCurveTo(L - 3, W - 1.6, L, 0);
    c.closePath();
    c.fillStyle = shade(hull, 0.35);
    c.fill();
    c.strokeStyle = 'rgba(60,35,15,0.4)';
    c.lineWidth = 0.6;
    for (let x = -L + 4; x < L - 2; x += 3.5) {
        c.beginPath();
        c.moveTo(x, -W + 2);
        c.lineTo(x, W - 2);
        c.stroke();
    }
    c.fillStyle = team.color;
    c.fillRect(-L + 0.5, -W * 0.6, 2.5, W * 1.2);
    if (type === 'longboat') {
        // Rows of oars, shields along the rails and a carved dragon prow.
        c.strokeStyle = '#5b3f22';
        c.lineWidth = 1.1;
        for (let i = -3; i <= 3; i++)
            for (const k of [1, -1]) {
                const sw = Math.sin(now * 6 + i) * 1.6;
                c.beginPath();
                c.moveTo(i * 3.4, k * W);
                c.lineTo(i * 3.4 - 2 + sw, k * (W + 4.5));
                c.stroke();
            }
        for (let i = -3; i <= 2; i++)
            for (const k of [1, -1]) {
                c.fillStyle = (i + 3) % 2 ? team.color : '#e8dcc0';
                c.strokeStyle = '#3a2a1c';
                c.lineWidth = 0.6;
                c.beginPath();
                c.arc(i * 3.6 + 1.5, k * (W - 1), 1.7, 0, 7);
                c.fill();
                c.stroke();
            }
        c.strokeStyle = '#5b3f22';
        c.lineWidth = 2;
        c.beginPath();
        c.moveTo(L, 0);
        c.quadraticCurveTo(L + 6, -1, L + 6, -4);
        c.stroke();
        c.fillStyle = '#c9a227';
        c.beginPath();
        c.arc(L + 6, -4.5, 1.6, 0, 7);
        c.fill();
    }
    if (type === 'galley') {
        c.strokeStyle = '#5b3f22';
        c.lineWidth = 1.2;
        for (let i = -2; i <= 2; i++)
            for (const k of [1, -1]) {
                const sw = Math.sin(now * 5 + i) * 1.5;
                c.beginPath();
                c.moveTo(i * 3.5, k * W);
                c.lineTo(i * 3.5 - 2 + sw, k * (W + 4));
                c.stroke();
            }
    }
    if (type === 'fishing_ship') {
        c.strokeStyle = 'rgba(240,230,200,0.75)';
        c.lineWidth = 0.6;
        for (let i = 0; i < 4; i++) {
            c.beginPath();
            c.moveTo(-L, -3 + i * 2);
            c.lineTo(-L - 6, -5 + i * 3.4);
            c.stroke();
        }
        if (u.carry && u.carry.amt > 1) {
            c.fillStyle = '#9fc6e0';
            for (let i = 0; i < Math.min(5, u.carry.amt / 3); i++) {
                c.beginPath();
                c.ellipse(-6 + i * 2.6, 2, 1.8, 0.9, 0.3, 0, 7);
                c.fill();
            }
        }
    }
    if (type === 'trade_cog') {
        const full = !!u.carry?.amt;
        for (let i = 0; i < (full ? 4 : 1); i++) {
            c.fillStyle = i % 2 ? '#b98a4e' : '#9a6c38';
            c.strokeStyle = '#4a3018';
            c.lineWidth = 0.6;
            c.fillRect(-9 + i * 3.6, -2.4, 3, 3);
            c.strokeRect(-9 + i * 3.6, -2.4, 3, 3);
        }
    }
    if (type === 'transport_ship') {
        for (let i = 0; i < u.cargo.length; i++) {
            c.fillStyle = SKIN[u.cargo[i].id % SKIN.length];
            c.strokeStyle = team.dark;
            c.lineWidth = 0.8;
            c.beginPath();
            c.arc(-8 + (i % 5) * 3.6, i < 5 ? -2.6 : 2.6, 1.6, 0, 7);
            c.fill();
            c.stroke();
        }
    }
    if (type === 'fire_ship') {
        c.fillStyle = '#2a1c12';
        c.beginPath();
        c.arc(L - 1, 0, 2.2, 0, 7);
        c.fill();
        if (act > 0 || u.order.type === 'attack') {
            for (let i = 0; i < 5; i++) {
                const k = (now * 7 + i * 0.37) % 1,
                    fx = L + 3 + k * 22,
                    fy = Math.sin(i * 2.4 + now * 9) * k * 5;
                c.fillStyle = `rgba(255,${Math.round(220 - k * 160)},60,${0.9 - k * 0.8})`;
                c.beginPath();
                c.arc(fx, fy, 2 + k * 3.5, 0, 7);
                c.fill();
            }
        }
    }
    // Mast and sail.
    const mx = type === 'transport_ship' ? 3 : 1,
        sail = type === 'fire_ship' ? '#3b2f2a' : type === 'longboat' ? team.light : '#f3ecdc';
    c.fillStyle = '#5b3f22';
    c.beginPath();
    c.arc(mx, 0, 1.4, 0, 7);
    c.fill();
    c.save();
    c.translate(mx + 1, 0);
    c.beginPath();
    c.moveTo(0, -W - 3);
    c.quadraticCurveTo(3.5, 0, 0, W + 3);
    c.lineTo(-2.2, W + 3);
    c.quadraticCurveTo(1.2, 0, -2.2, -W - 3);
    c.closePath();
    c.fillStyle = sail;
    c.strokeStyle = 'rgba(40,30,20,0.6)';
    c.lineWidth = 0.8;
    c.fill();
    c.stroke();
    c.fillStyle = team.color;
    c.beginPath();
    c.moveTo(0.6, -W);
    c.quadraticCurveTo(2.6, 0, 0.6, W);
    c.lineTo(-0.8, W);
    c.quadraticCurveTo(1.2, 0, -0.8, -W);
    c.closePath();
    c.fill();
    c.restore();
}

// Packed: a wagon carrying the folded arm. Deployed: an A-frame with a long throwing arm and counterweight.
function drawTrebuchet(c: C, team: Team, deploy: number, cd: number) {
    c.fillStyle = '#6b4a2b';
    c.strokeStyle = '#2e1d10';
    c.lineWidth = 1;
    for (const [x, y] of [
        [-8, -8],
        [8, -8],
        [-8, 8],
        [8, 8],
    ]) {
        c.beginPath();
        c.ellipse(x, y, 3.5, 1.8, 0, 0, 7);
        c.fill();
        c.stroke();
    }
    c.fillStyle = '#a87b4a';
    c.fillRect(-12, -7, 24, 14);
    c.strokeRect(-12, -7, 24, 14);
    c.fillStyle = team.color;
    c.fillRect(-12, -7, 3, 14);
    if (deploy < 0.5) {
        c.fillStyle = '#8d6539';
        c.fillRect(-14, -1.5, 30, 3);
        c.strokeRect(-14, -1.5, 30, 3);
        c.fillStyle = '#5b5b5b';
        c.fillRect(-6, -4, 6, 8);
        return;
    }
    // One throw over the reload (cd: 1 just fired .. 0 loaded): the arm whips over the top, wobbles, is winched
    // back down, and a stone is put in the sling. Seen from above, a raised arm looks shorter, its tip bigger,
    // and its shadow falls further off.
    const k = (deploy - 0.5) * 2,
        ease = (x: number) => x * x * (3 - 2 * x),
        T0 = -0.3, // cocked: throwing end low at the back
        T1 = 2.6; // thrown: over the top and down in front
    let th = T0;
    if (deploy >= 1) {
        if (cd > 0.9) th = T0 + (T1 - T0) * (1 - ((cd - 0.9) / 0.1) ** 3);
        else if (cd > 0.78) {
            const p = (0.9 - cd) / 0.12;
            th = T1 + Math.sin(p * Math.PI * 3) * 0.3 * (1 - p);
        } else if (cd > 0.15) th = T1 + (T0 - T1) * ease((0.78 - cd) / 0.63);
    }
    const lift = Math.max(0, Math.sin(th)),
        tip = -26 * k * Math.cos(th),
        cw = 10 * k * Math.cos(th);
    // Dust kicked up as the counterweight drops.
    if (deploy >= 1 && cd > 0.9) {
        const p = (1 - cd) / 0.1;
        c.strokeStyle = `rgba(150,130,100,${0.5 * (1 - p)})`;
        c.lineWidth = 2;
        c.beginPath();
        c.ellipse(0, 0, 10 + p * 14, 7 + p * 10, 0, 0, 7);
        c.stroke();
    }
    // A-frame uprights and the axle across them.
    c.fillStyle = '#7a5530';
    c.strokeStyle = '#2e1d10';
    c.lineWidth = 1;
    for (const y of [-7, 4]) {
        c.fillRect(-3, y, 6, 3 * k);
        c.strokeRect(-3, y, 6, 3 * k);
    }
    // The arm's shadow on the ground, then the arm itself.
    const off = 2 + lift * 5;
    c.strokeStyle = 'rgba(0,0,0,0.25)';
    c.lineWidth = 3;
    c.beginPath();
    c.moveTo(cw + off, off);
    c.lineTo(tip + off, off);
    c.stroke();
    c.strokeStyle = '#8d6539';
    c.lineWidth = 3.6;
    c.beginPath();
    c.moveTo(cw, 0);
    c.lineTo(tip, 0);
    c.stroke();
    c.strokeStyle = '#2e1d10';
    c.lineWidth = 1;
    c.beginPath();
    c.arc(0, 0, 2.2, 0, 7);
    c.stroke();
    // Counterweight: drops as the arm throws, so it looks a little smaller then.
    const box = 1 + Math.sin(-th) * 0.2;
    c.fillStyle = '#5b5b5b';
    c.fillRect(cw - 3.5 * box, -5 * box, 7 * box, 10 * box);
    c.strokeRect(cw - 3.5 * box, -5 * box, 7 * box, 10 * box);
    // Sling from the tip; it trails behind the swing and holds a stone once reloaded.
    const sling = tip - 9 * k * Math.cos(th - 1.1),
        sy = 3 + lift * 2;
    c.strokeStyle = '#d9c08a';
    c.beginPath();
    c.moveTo(tip, 0);
    c.lineTo(sling, sy);
    c.stroke();
    c.fillStyle = '#6b4a2b';
    c.beginPath();
    c.arc(tip, 0, 1.6 + lift * 1.6, 0, 7);
    c.fill();
    if (deploy >= 1 && cd < 0.15) {
        c.fillStyle = '#8a8580';
        c.beginPath();
        c.arc(sling, sy, 2.6, 0, 7);
        c.fill();
        c.stroke();
    }
}

// Seen from above, trunk forward: grey bulk, ears, tusks and a howdah in team colors.
function drawElephant(c: C, team: Team, step: number, act: number) {
    c.fillStyle = '#4c4a47';
    for (const [lx, ly, ph] of [
        [8, 7, 1],
        [8, -7, -1],
        [-8, 7, -1],
        [-8, -7, 1],
    ]) {
        c.beginPath();
        c.arc(lx + step * 2 * ph, ly, 3, 0, 7);
        c.fill();
    }
    c.fillStyle = radial(c, -3, -4, 2, 16, '#a9a6a0', '#6f6c67');
    c.strokeStyle = 'rgba(30,25,20,0.7)';
    c.lineWidth = 1;
    c.beginPath();
    c.ellipse(-1, 0, 15, 10, 0, 0, 7);
    c.fill();
    c.stroke();
    c.strokeStyle = '#6f6c67';
    c.lineWidth = 2;
    c.beginPath();
    c.moveTo(-15, 0);
    c.lineTo(-19, step * 2);
    c.stroke();
    for (const k of [1, -1]) {
        c.fillStyle = '#8f8b85';
        c.beginPath();
        c.ellipse(12, k * 7, 4, 6, k * 0.5, 0, 7);
        c.fill();
        c.stroke();
    }
    c.fillStyle = '#9a968f';
    c.beginPath();
    c.ellipse(15, 0, 6, 5.5, 0, 0, 7);
    c.fill();
    c.stroke();
    c.fillStyle = '#f3ecdc';
    for (const k of [1, -1]) {
        c.beginPath();
        c.moveTo(19, k * 2.5);
        c.quadraticCurveTo(25 + act * 3, k * 4, 26 + act * 3, k * 1.5);
        c.lineTo(19, k * 1.2);
        c.fill();
    }
    c.strokeStyle = '#8f8b85';
    c.lineWidth = 3;
    c.beginPath();
    c.moveTo(20, 0);
    c.quadraticCurveTo(27 + act * 4, 0, 26 + act * 6, act * 4 - 2);
    c.stroke();
    rr2(c, -10, -7, 15, 14, 2);
    c.fillStyle = team.color;
    c.fill();
    c.strokeStyle = team.dark;
    c.lineWidth = 1;
    c.stroke();
    c.fillStyle = '#ffd84a';
    c.fillRect(-10, -1, 15, 2);
    c.fillStyle = team.dark;
    c.beginPath();
    c.arc(-3, 0, 3, 0, 7);
    c.fill();
    c.fillStyle = '#c99a6e';
    c.beginPath();
    c.arc(-2.5, 0, 2, 0, 7);
    c.fill();
}

function rr2(c: C, x: number, y: number, w: number, h: number, r: number) {
    c.beginPath();
    c.roundRect(x, y, w, h, r);
}

function drawWolf(c: C, step: number, act: number) {
    c.fillStyle = '#2a2622';
    for (const [lx, ly, ph] of [
        [5, 3, 1],
        [5, -3, -1],
        [-5, 3, -1],
        [-5, -3, 1],
    ]) {
        c.beginPath();
        c.arc(lx + step * 2.5 * ph, ly, 1.3, 0, 7);
        c.fill();
    }
    c.strokeStyle = '#6b6f75';
    c.lineWidth = 2.2;
    c.beginPath();
    c.moveTo(-7, 0);
    c.quadraticCurveTo(-11, step * 2, -13, 1);
    c.stroke();
    c.fillStyle = radial(c, -1, -2, 1, 9, '#b7bcc2', '#6f747a');
    c.strokeStyle = 'rgba(30,30,30,0.6)';
    c.lineWidth = 0.8;
    c.beginPath();
    c.ellipse(0, 0, 8, 4.2, 0, 0, 7);
    c.fill();
    c.stroke();
    c.beginPath();
    c.ellipse(8 + act * 2, 0, 3.6, 2.8, 0, 0, 7);
    c.fill();
    c.stroke();
    c.fillStyle = '#4a4e53';
    c.beginPath();
    c.moveTo(7 + act * 2, -2);
    c.lineTo(6 + act * 2, -4.5);
    c.lineTo(8.5 + act * 2, -2.6);
    c.moveTo(7 + act * 2, 2);
    c.lineTo(6 + act * 2, 4.5);
    c.lineTo(8.5 + act * 2, 2.6);
    c.fill();
    c.fillStyle = '#ffdd55';
    c.fillRect(9 + act * 2, -1.4, 1, 1);
    c.fillRect(9 + act * 2, 0.6, 1, 1);
}

export function drawRelic(c: C, x: number, y: number, k = 1) {
    c.save();
    c.translate(x, y);
    c.scale(k, k);
    c.fillStyle = 'rgba(0,0,0,0.25)';
    c.beginPath();
    c.ellipse(1, 6, 7, 2.5, 0, 0, 7);
    c.fill();
    c.fillStyle = '#e9c45a';
    c.strokeStyle = '#7a5408';
    c.lineWidth = 1;
    c.beginPath();
    c.roundRect(-6, -6, 12, 11, 2);
    c.fill();
    c.stroke();
    c.fillStyle = '#fff2b0';
    c.fillRect(-6, -6, 12, 3);
    c.fillStyle = '#b8323a';
    c.beginPath();
    c.arc(0, 0.5, 2.2, 0, 7);
    c.fill();
    c.restore();
}

function drawRam(c: C, team: Team, act: number) {
    c.fillStyle = '#2a211c';
    for (const [x, y] of [
        [-9, 9],
        [7, 9],
        [-9, -9],
        [7, -9],
    ]) {
        c.beginPath();
        c.ellipse(x, y, 3.5, 1.8, 0, 0, 7);
        c.fill();
    }
    c.fillStyle = '#6b4626';
    c.fillRect(-4 + act * 5, -2.5, 22, 5);
    c.fillStyle = '#4a4f55';
    c.beginPath();
    c.arc(18 + act * 5, 0, 3.4, 0, 7);
    c.fill();
    c.strokeStyle = 'rgba(30,20,10,0.65)';
    c.lineWidth = 1;
    c.beginPath();
    c.rect(-14, -9, 26, 18);
    c.fillStyle = '#a5753f';
    c.fill();
    c.stroke();
    c.beginPath();
    c.rect(-14, -9, 26, 9);
    c.fillStyle = shade(team.color, -0.05);
    c.fill();
    c.stroke();
    c.beginPath();
    c.rect(-14, 0, 26, 9);
    c.fillStyle = shade(team.color, -0.3);
    c.fill();
    c.stroke();
    c.strokeStyle = 'rgba(0,0,0,0.25)';
    for (let x = -10; x < 12; x += 4) {
        c.beginPath();
        c.moveTo(x, -9);
        c.lineTo(x, 9);
        c.stroke();
    }
    c.strokeStyle = '#5b3f22';
    c.lineWidth = 2;
    c.beginPath();
    c.moveTo(-14, 0);
    c.lineTo(12, 0);
    c.stroke();
}

function drawMangonel(c: C, team: Team, act: number, cd: number) {
    c.fillStyle = '#2a211c';
    for (const [x, y] of [
        [-7, 8],
        [7, 8],
        [-7, -8],
        [7, -8],
    ]) {
        c.beginPath();
        c.ellipse(x, y, 3.5, 2, 0, 0, 7);
        c.fill();
    }
    c.strokeStyle = 'rgba(30,20,10,0.7)';
    c.lineWidth = 1;
    c.beginPath();
    c.rect(-10, -7, 20, 14);
    c.fillStyle = '#a5753f';
    c.fill();
    c.stroke();
    c.fillStyle = team.color;
    c.fillRect(-10, -7, 4, 14);
    const a = cd > 1 ? -0.2 - act * 1.2 : 0;
    c.save();
    c.translate(-4, 0);
    c.rotate(a);
    c.strokeStyle = '#6b4626';
    c.lineWidth = 3;
    c.beginPath();
    c.moveTo(0, 0);
    c.lineTo(14, 0);
    c.stroke();
    c.fillStyle = '#5b3f22';
    c.beginPath();
    c.arc(15, 0, 3.4, 0, 7);
    c.fill();
    if (cd <= 1) {
        c.fillStyle = '#8a8175';
        c.beginPath();
        c.arc(15, 0, 2.2, 0, 7);
        c.fill();
    }
    c.restore();
}

export function unitIcon(kind: UnitKind, team: Team) {
    return icon('u' + kind + team.color, (c, s) => {
        const g = c.createRadialGradient(s / 2, s / 2, 4, s / 2, s / 2, s / 1.3);
        g.addColorStop(0, '#6d8a4a');
        g.addColorStop(1, '#3b5228');
        c.fillStyle = g;
        c.fillRect(0, 0, s, s);
        const u = scratch(() => new Unit(kind, 1, s / 2 / 1.7 + 0.5, s / 2 / 1.7 + 1.5));
        u.facing = -Math.PI / 2 + (UNITS[kind].tag === 'cavalry' || kind === 'ram' || kind === 'mangonel' ? -0.6 : 0.3);
        u.task = kind === 'villager' ? 'wood' : null;
        c.scale(1.7, 1.7);
        drawUnit(c, u, team, 0);
    });
}
