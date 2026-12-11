/*
 * Copyright (c) 2026 Bastiaan van der Plaat
 *
 * SPDX-License-Identifier: MIT
 */

// Procedural art in the spirit of Kenney's Medieval RTS pack: flat, saturated, soft-shaded top-down sprites.
import { ArchStyle, BLDS, BldKind, CIVS, TILE } from './defs';
import { rng, shade } from './util';

export interface Team {
    color: string;
    dark: string;
    light: string;
    civ?: string; // builds in its civilization's style
}
type C = CanvasRenderingContext2D;

export function canvas(w: number, h: number): [HTMLCanvasElement, C] {
    const c = document.createElement('canvas');
    c.width = Math.ceil(w);
    c.height = Math.ceil(h);
    return [c, c.getContext('2d')!];
}

// Art drawn once and reused is made at RES pixels per world pixel, so it stays crisp zoomed in on a sharp
// screen; it is always drawn at its size in world pixels, spriteSize.
export const RES = typeof devicePixelRatio !== 'undefined' && devicePixelRatio > 1 ? 3 : 2;
function sprite(w: number, h: number): [HTMLCanvasElement, C] {
    const [cv, c] = canvas(w * RES, h * RES);
    c.scale(RES, RES);
    return [cv, c];
}
export const spriteSize = (sp: HTMLCanvasElement) => ({ w: sp.width / RES, h: sp.height / RES });

const STONE = '#d6cfc0',
    STONE_D = '#a69e8e',
    WOOD = '#c99b62',
    WOOD_D = '#8d6539',
    OUT = 'rgba(40,30,20,0.55)';

function rr(c: C, x: number, y: number, w: number, h: number, r: number) {
    c.beginPath();
    c.roundRect(x, y, w, h, r);
}

function fillStroke(c: C, fill: string | CanvasGradient, stroke = OUT, lw = 1.2) {
    c.fillStyle = fill;
    c.fill();
    c.strokeStyle = stroke;
    c.lineWidth = lw;
    c.stroke();
}

function shadow(c: C, x: number, y: number, w: number, h: number, r = 6) {
    c.fillStyle = 'rgba(20,30,10,0.28)';
    rr(c, x + 5, y + 6, w, h, r);
    c.fill();
}

// A gabled building seen in 3/4 top-down view. (x,y,w,d) is the ground footprint.
// Buildings change look with their owner's age: thatch and plaster in the Dark Age, painted tiles in the Feudal Age,
// stone ground floors from the Castle Age, and gilded ridges in the Imperial Age. Set while a sprite is painted.
let AGE = 1;
const THATCH = '#c9a55a',
    PLASTER = '#e4d2a6';
const roofOf = (roof: string) => (AGE === 0 ? THATCH : AGE === 2 ? shade(roof, -0.15) : roof);
const MARBLE = '#efe8d8';
// The architecture style of the building being painted: its stone, plaster and roofs.
let STYLE: ArchStyle = 'west';
const MATERIAL: Record<Exclude<ArchStyle, 'west'>, [string, string, string]> = {
    north: ['#bdb7ab', '#8f897e', '#a97c52'], // granite, dark granite, plank walls
    med: ['#e9d3a5', '#c7aa78', '#f4ead4'], // sandstone, dark sandstone, whitewash
    east: ['#dcd6ca', '#a39d91', '#f6f1e7'], // pale stone, dark stone, white plaster
};
function restyle(wall: string) {
    if (STYLE === 'west' || wall === WOOD || wall === WOOD_D) return wall;
    const [stone, dark, plain] = MATERIAL[STYLE];
    // Imperial marble in the style's own stone, dressed lighter.
    return wall === MARBLE ? shade(stone, 0.12) : wall === STONE ? stone : wall === STONE_D ? dark : plain;
}
const wallOf = (wall: string) => restyle(ageWall(wall));
const ageWall = (wall: string) =>
    AGE === 0 && wall === STONE
        ? PLASTER
        : AGE === 3 && wall === STONE
          ? MARBLE
          : AGE >= 2 && wall !== STONE && wall !== '#f5eedc' && wall !== '#ece3cf'
            ? AGE === 3
                ? MARBLE
                : STONE
            : wall;
function gild(c: C, x0: number, y0: number, x1: number, y1: number) {
    if (AGE < 3) return;
    c.strokeStyle = '#ffd84a';
    c.lineWidth = 2.4;
    c.beginPath();
    c.moveTo(x0, y0);
    c.lineTo(x1, y1);
    c.stroke();
    c.fillStyle = '#ffd84a';
    for (const [x, y] of [
        [x0, y0],
        [x1, y1],
    ]) {
        c.beginPath();
        c.arc(x, y - 2, 2.6, 0, 7);
        c.fill();
    }
}
// Castle Age and later: dressed stone blocks on a wall face.
function blocks(c: C, x: number, y: number, w: number, h: number) {
    if (AGE < 2) return;
    c.strokeStyle = AGE === 3 ? 'rgba(150,120,60,0.35)' : 'rgba(0,0,0,0.2)';
    c.lineWidth = 1;
    for (let yy = y + 4, row = 0; yy < y + h; yy += 4, row++)
        for (let xx = x + (row % 2 ? 3 : 7); xx < x + w - 1; xx += 8) {
            c.beginPath();
            c.moveTo(xx, yy);
            c.lineTo(xx, yy + 4);
            c.stroke();
        }
}

function hall(
    c: C,
    x: number,
    y: number,
    w: number,
    d: number,
    wallH: number,
    wall: string,
    roof: string,
    o: { timber?: boolean; door?: boolean; windows?: number; chimney?: boolean } = {},
) {
    wall = wallOf(wall);
    roof = roofOf(roof);
    // Northern halls are planked and East Asian ones framed in dark posts in every age; elsewhere framing gives
    // way to stone from the Castle Age.
    const timber = STYLE === 'north' || STYLE === 'east' || (o.timber && AGE < 2);
    shadow(c, x, y, w, d);
    const fy = y + d - wallH;
    // Front wall.
    rr(c, x, fy, w, wallH, 2);
    fillStroke(c, wall);
    if (STYLE === 'north') {
        c.strokeStyle = 'rgba(40,25,10,0.22)';
        c.lineWidth = 1;
        for (let xx = x + 3; xx < x + w; xx += 3.5) {
            c.beginPath();
            c.moveTo(xx, fy + 1);
            c.lineTo(xx, y + d - 1);
            c.stroke();
        }
    }
    if (timber) {
        c.strokeStyle = STYLE === 'east' ? '#3b2a20' : WOOD_D;
        c.lineWidth = 2;
        for (let i = 0; i <= 4; i++) {
            c.beginPath();
            c.moveTo(x + (w * i) / 4, fy);
            c.lineTo(x + (w * i) / 4, y + d);
            c.stroke();
        }
        c.beginPath();
        c.moveTo(x, fy + 2);
        c.lineTo(x + w, fy + 2);
        c.stroke();
    } else {
        c.strokeStyle = 'rgba(0,0,0,0.12)';
        c.lineWidth = 1;
        for (let yy = fy + 5; yy < y + d; yy += 5) {
            c.beginPath();
            c.moveTo(x + 1, yy);
            c.lineTo(x + w - 1, yy);
            c.stroke();
        }
        blocks(c, x, fy, w, wallH);
    }
    const win = o.windows ?? Math.floor(w / 30);
    for (let i = 0; i < win; i++) {
        const wx = x + ((i + 0.5) * w) / win - 3;
        if (o.door && Math.abs(wx + 3 - (x + w / 2)) < 10) continue;
        const wy = fy + wallH * 0.3,
            wh = wallH * 0.38;
        if (STYLE === 'east') {
            // Paper screens in a lattice.
            c.beginPath();
            c.rect(wx - 1, wy, 8, wh);
            fillStroke(c, '#f3e7c8', '#3b2a20', 1);
            c.beginPath();
            c.moveTo(wx + 3, wy);
            c.lineTo(wx + 3, wy + wh);
            c.moveTo(wx - 1, wy + wh / 2);
            c.lineTo(wx + 7, wy + wh / 2);
            c.stroke();
            continue;
        }
        // Mediterranean windows are tall arches.
        rr(c, wx, wy - (STYLE === 'med' ? 2 : 0), 6, wh + (STYLE === 'med' ? 2 : 0), STYLE === 'med' ? 3 : 2);
        fillStroke(c, '#3b2a1c', OUT, 1);
        c.fillStyle = 'rgba(255,210,120,0.35)';
        c.fillRect(wx + 1, wy + 1, 2, 2);
    }
    if (o.door) {
        const dw = Math.min(14, w * 0.22);
        c.beginPath();
        c.moveTo(x + w / 2 - dw / 2, y + d);
        c.lineTo(x + w / 2 - dw / 2, fy + wallH * 0.35);
        c.arc(x + w / 2, fy + wallH * 0.35, dw / 2, Math.PI, 0);
        c.lineTo(x + w / 2 + dw / 2, y + d);
        fillStroke(c, '#5a3b22', OUT, 1);
    }
    if (STYLE === 'north') northRoof(c, x, y, w, d, wallH, roof);
    else if (STYLE === 'med') medRoof(c, x, y, w, d, wallH, roof, wall);
    else if (STYLE === 'east') eastRoof(c, x, y, w, d, wallH, roof);
    else gableRoof(c, x, y, w, d, wallH, roof, !!o.chimney);
}

// Western European: a tiled (thatched in the Dark Age) gable roof, with a chimney on houses.
function gableRoof(c: C, x: number, y: number, w: number, d: number, wallH: number, roof: string, chimney: boolean) {
    const fy = y + d - wallH;
    const ridge = y - wallH * 0.25 + (d - wallH) * 0.42;
    const top = y - wallH - 2,
        bottom = fy + 3;
    c.beginPath();
    c.moveTo(x - 4, top);
    c.lineTo(x + w + 4, top);
    c.lineTo(x + w + 4, ridge);
    c.lineTo(x - 4, ridge);
    c.closePath();
    fillStroke(c, shade(roof, 0.18));
    c.beginPath();
    c.moveTo(x - 4, ridge);
    c.lineTo(x + w + 4, ridge);
    c.lineTo(x + w + 4, bottom);
    c.lineTo(x - 4, bottom);
    c.closePath();
    const g = c.createLinearGradient(0, ridge, 0, bottom);
    g.addColorStop(0, roof);
    g.addColorStop(1, shade(roof, -0.25));
    fillStroke(c, g);
    // Tiles.
    c.strokeStyle = 'rgba(0,0,0,0.16)';
    c.lineWidth = 1;
    for (let yy = ridge + 4; yy < bottom - 1; yy += 4) {
        c.beginPath();
        c.moveTo(x - 3, yy);
        c.lineTo(x + w + 3, yy);
        c.stroke();
    }
    for (let yy = ridge - 4; yy > top + 1; yy -= 4) {
        c.beginPath();
        c.moveTo(x - 3, yy);
        c.lineTo(x + w + 3, yy);
        c.stroke();
    }
    c.strokeStyle = shade(roof, -0.45);
    c.lineWidth = 2.2;
    c.beginPath();
    c.moveTo(x - 4, ridge);
    c.lineTo(x + w + 4, ridge);
    c.stroke();
    c.strokeStyle = 'rgba(255,255,255,0.3)';
    c.lineWidth = 1;
    c.beginPath();
    c.moveTo(x - 3, ridge - 1.5);
    c.lineTo(x + w + 3, ridge - 1.5);
    c.stroke();
    gild(c, x - 4, ridge, x + w + 4, ridge);
    if (AGE === 0) {
        // straw texture instead of tiles
        c.strokeStyle = 'rgba(120,90,30,0.35)';
        c.lineWidth = 1;
        for (let xx = x; xx < x + w; xx += 3) {
            c.beginPath();
            c.moveTo(xx, ridge + 1);
            c.lineTo(xx + 1, bottom - 1);
            c.stroke();
        }
    }
    if (chimney) {
        const cx = x + w * 0.72,
            cy = top + (ridge - top) * 0.3;
        rr(c, cx, cy - 8, 8, 12, 1);
        fillStroke(c, STONE_D);
        c.fillStyle = '#3a3330';
        c.fillRect(cx + 1.5, cy - 7, 5, 3);
    }
}

// Northern European: a steep shingle roof with carved dragon heads crossing at the gable ends.
function northRoof(c: C, x: number, y: number, w: number, d: number, wallH: number, roof: string) {
    const fy = y + d - wallH,
        top = y - wallH * 1.7 - 4,
        ridge = y - wallH * 0.75 + (d - wallH) * 0.3,
        bottom = fy + 3;
    quad(c, [x - 3, top, x + w + 3, top, x + w + 5, ridge, x - 5, ridge], shade(roof, 0.12));
    const g = c.createLinearGradient(0, ridge, 0, bottom);
    g.addColorStop(0, roof);
    g.addColorStop(1, shade(roof, -0.3));
    quad(c, [x - 5, ridge, x + w + 5, ridge, x + w + 6, bottom, x - 6, bottom], g);
    // Shingles in staggered rows.
    c.strokeStyle = 'rgba(0,0,0,0.2)';
    c.lineWidth = 1;
    for (const [a, b] of [
        [top + 2, ridge - 1],
        [ridge + 2, bottom - 1],
    ])
        for (let yy = a, row = 0; yy < b; yy += 4, row++) {
            c.beginPath();
            c.moveTo(x - 3, yy);
            c.lineTo(x + w + 3, yy);
            for (let xx = x - 2 + (row % 2) * 3; xx < x + w + 3; xx += 6) {
                c.moveTo(xx, yy);
                c.lineTo(xx, Math.min(b, yy + 4));
            }
            c.stroke();
        }
    c.strokeStyle = shade(roof, -0.5);
    c.lineWidth = 2.4;
    c.beginPath();
    c.moveTo(x - 5, ridge);
    c.lineTo(x + w + 5, ridge);
    c.stroke();
    c.strokeStyle = WOOD_D;
    c.lineWidth = 2.2;
    for (const [ex, k] of [
        [x - 5, -1],
        [x + w + 5, 1],
    ]) {
        c.beginPath();
        c.moveTo(ex - k * 3, ridge + 3);
        c.quadraticCurveTo(ex + k * 4, ridge - 3, ex + k * 2, ridge - 11);
        c.quadraticCurveTo(ex + k * 6, ridge - 12, ex + k * 7, ridge - 9);
        c.moveTo(ex + k * 3, ridge + 3);
        c.lineTo(ex - k * 3, ridge - 8);
        c.stroke();
    }
    gild(c, x - 5, ridge, x + w + 5, ridge);
}

// Mediterranean: a flat terrace behind a parapet, with a dome over the middle.
function medRoof(c: C, x: number, y: number, w: number, d: number, wallH: number, roof: string, wall: string) {
    const fy = y + d - wallH,
        top = y - wallH + 2,
        bottom = fy + 2;
    rr(c, x - 2, top, w + 4, bottom - top, 2);
    fillStroke(c, shade(wall, 0.1));
    c.strokeStyle = 'rgba(0,0,0,0.08)';
    c.lineWidth = 1;
    for (let yy = top + 5; yy < bottom - 2; yy += 5) {
        c.beginPath();
        c.moveTo(x, yy);
        c.lineTo(x + w, yy);
        c.stroke();
    }
    for (let xx = x - 1; xx < x + w; xx += 7) {
        rr(c, xx, bottom - 4, 4, 5, 1);
        fillStroke(c, shade(wall, 0.04), OUT, 0.8);
    }
    // Small buildings keep a plain terrace; larger ones get a dome.
    if (w < 60) return;
    const r = Math.min(w * 0.2, (bottom - top) * 0.75, 18);
    dome(c, x + w / 2, (top + bottom) / 2 + r * 0.25, r, roof, wall);
}

// A dome on a drum, in the team's colour, gilded in the Imperial Age. (cx, by) is the foot of the drum.
function dome(c: C, cx: number, by: number, r: number, roof: string, wall: string) {
    rr(c, cx - r, by - r * 0.55, r * 2, r * 0.6, 2);
    fillStroke(c, shade(wall, -0.04));
    for (let i = -2; i <= 2; i++) {
        rr(c, cx + i * r * 0.36 - 1.2, by - r * 0.45, 2.4, r * 0.38, 1.2);
        fillStroke(c, '#3b2a1c', OUT, 0.6);
    }
    const g = c.createRadialGradient(cx - r * 0.35, by - r * 1.1, r * 0.1, cx, by - r * 0.55, r * 1.1);
    g.addColorStop(0, shade(roof, 0.35));
    g.addColorStop(0.6, roof);
    g.addColorStop(1, shade(roof, -0.35));
    c.beginPath();
    c.ellipse(cx, by - r * 0.55, r, r * 1.05, 0, Math.PI, 0);
    c.closePath();
    fillStroke(c, g);
    c.strokeStyle = 'rgba(255,255,255,0.25)';
    c.lineWidth = 1;
    for (const k of [-0.5, 0, 0.5]) {
        c.beginPath();
        c.ellipse(cx, by - r * 0.55, Math.abs(k) * r || 0.1, r * 1.05, 0, Math.PI, 0);
        c.stroke();
    }
    c.strokeStyle = AGE >= 3 ? '#ffd84a' : '#8a7a5a';
    c.lineWidth = 1.6;
    c.beginPath();
    c.moveTo(cx, by - r * 1.6);
    c.lineTo(cx, by - r * 1.6 - 7);
    c.stroke();
    c.fillStyle = AGE >= 3 ? '#ffd84a' : '#b9a26a';
    c.beginPath();
    c.arc(cx, by - r * 1.6 - 7, 2, 0, 7);
    c.fill();
}

// East Asian: a curved roof whose eaves sweep up at the corners, ribbed tiles and a heavy ridge.
function eastRoof(c: C, x: number, y: number, w: number, d: number, wallH: number, roof: string) {
    const fy = y + d - wallH,
        top = y - wallH - 2,
        ridge = y - wallH * 0.3 + (d - wallH) * 0.4,
        bottom = fy + 4;
    quad(c, [x - 4, ridge, x, top, x + w, top, x + w + 4, ridge], shade(roof, 0.15));
    flare(c, x - 4, x + w + 4, ridge, bottom, 9, roof);
    c.strokeStyle = shade(roof, -0.55);
    c.lineWidth = 3;
    c.beginPath();
    c.moveTo(x - 4, ridge);
    c.lineTo(x + w + 4, ridge);
    c.stroke();
    c.fillStyle = shade(roof, -0.55);
    for (const ex of [x - 4, x + w + 4]) {
        c.beginPath();
        c.arc(ex, ridge - 3, 3, 0, 7);
        c.fill();
    }
    gild(c, x - 4, ridge, x + w + 4, ridge);
}

// A roof face from a ridge (x0..x1 at ry) down to eaves at by that sweep up by e at both corners.
function flare(c: C, x0: number, x1: number, ry: number, by: number, e: number, roof: string) {
    const g = c.createLinearGradient(0, ry, 0, by);
    g.addColorStop(0, roof);
    g.addColorStop(1, shade(roof, -0.3));
    c.beginPath();
    c.moveTo(x0, ry);
    c.lineTo(x1, ry);
    c.quadraticCurveTo(x1 + e * 0.3, by - 3, x1 + e, by - e * 0.7);
    c.quadraticCurveTo(x1 + 1, by + 1.5, x1 - e, by);
    c.lineTo(x0 + e, by);
    c.quadraticCurveTo(x0 - 1, by + 1.5, x0 - e, by - e * 0.7);
    c.quadraticCurveTo(x0 - e * 0.3, by - 3, x0, ry);
    c.closePath();
    fillStroke(c, g);
    c.strokeStyle = 'rgba(0,0,0,0.18)';
    c.lineWidth = 1;
    for (let xx = x0 + 3; xx < x1 - 1; xx += 4.5) {
        c.beginPath();
        c.moveTo(xx, ry + 1);
        c.lineTo(xx, by - 1);
        c.stroke();
    }
    c.strokeStyle = 'rgba(255,255,255,0.35)';
    c.beginPath();
    c.moveTo(x0 + e, by - 0.5);
    c.lineTo(x1 - e, by - 0.5);
    c.stroke();
}

function quad(c: C, p: number[], fill: string | CanvasGradient) {
    c.beginPath();
    c.moveTo(p[0], p[1]);
    for (let i = 2; i < p.length; i += 2) c.lineTo(p[i], p[i + 1]);
    c.closePath();
    fillStroke(c, fill);
}

// Square tower with a pyramid roof.
function keep(c: C, x: number, y: number, s: number, h: number, wall: string, roof: string, flag?: Team) {
    wall = wallOf(wall);
    roof = roofOf(roof);
    shadow(c, x, y, s, s, 3);
    const fy = y + s - h;
    rr(c, x, fy, s, h, 2);
    const g = c.createLinearGradient(x, 0, x + s, 0);
    g.addColorStop(0, shade(wall, 0.1));
    g.addColorStop(1, shade(wall, -0.18));
    fillStroke(c, g);
    c.strokeStyle = 'rgba(0,0,0,0.1)';
    for (let yy = fy + 6; yy < y + s; yy += 6) {
        c.beginPath();
        c.moveTo(x + 1, yy);
        c.lineTo(x + s - 1, yy);
        c.stroke();
    }
    rr(c, x + s / 2 - 3, fy + h * 0.25, 6, 9, 3);
    fillStroke(c, '#2e2218', OUT, 1);
    const t = fy - s * 0.2,
        cx = x + s / 2,
        cy = t - s * 0.35;
    const L = x - 3,
        R = x + s + 3,
        T = fy - s * 0.55,
        B = fy + 3;
    const tri = (pts: number[], col: string) => {
        c.beginPath();
        c.moveTo(pts[0], pts[1]);
        for (let i = 2; i < pts.length; i += 2) c.lineTo(pts[i], pts[i + 1]);
        c.closePath();
        fillStroke(c, col);
    };
    void t;
    if (STYLE === 'med') {
        // Flat top behind battlements, crowned by a dome.
        for (let xx = x - 1; xx < x + s; xx += 6) {
            rr(c, xx, fy - 4, 4, 5, 1);
            fillStroke(c, shade(wall, 0.05), OUT, 0.8);
        }
        dome(c, cx, fy - 1, s * 0.34, roof, wall);
        if (flag) banner(c, x + s - 3, fy - 3, flag, 16);
        return;
    }
    if (STYLE === 'east') {
        // Two tiers of upswept eaves, like a pagoda.
        flare(c, x - 2, x + s + 2, fy - s * 0.22, fy + 3, 8, roof);
        rr(c, x + s * 0.22, fy - s * 0.42, s * 0.56, s * 0.22, 1);
        fillStroke(c, wall);
        flare(c, x + s * 0.12, x + s * 0.88, fy - s * 0.62, fy - s * 0.38, 6, roof);
        quad(c, [x + s * 0.12, fy - s * 0.62, cx, fy - s * 0.82, x + s * 0.88, fy - s * 0.62], shade(roof, 0.12));
        if (flag) banner(c, cx, fy - s * 0.8, flag, 18);
        return;
    }
    const peak = cy + s * 0.1 - (STYLE === 'north' ? s * 0.45 : 0); // Northern spires are taller
    tri([L, B, R, B, cx, peak], shade(roof, -0.12));
    tri([L, T + 6, L, B, cx, peak], shade(roof, -0.28));
    tri([R, T + 6, R, B, cx, peak], roof);
    tri([L, T + 6, R, T + 6, cx, peak], shade(roof, 0.2));
    gild(c, cx, peak, cx, B - 2);
    if (flag) banner(c, cx, peak, flag, 18);
}

function banner(c: C, x: number, y: number, t: Team, h = 16) {
    c.strokeStyle = '#4a3624';
    c.lineWidth = 1.6;
    c.beginPath();
    c.moveTo(x, y);
    c.lineTo(x, y - h);
    c.stroke();
    c.beginPath();
    c.moveTo(x, y - h);
    c.lineTo(x + 11, y - h + 3);
    c.lineTo(x + 8, y - h + 5.5);
    c.lineTo(x + 11, y - h + 8);
    c.lineTo(x, y - h + 8);
    c.closePath();
    fillStroke(c, t.color, t.dark, 1);
    c.fillStyle = '#ffd84a';
    c.beginPath();
    c.arc(x + 1, y - h, 1.6, 0, 7);
    c.fill();
}

function roundTower(c: C, cx: number, by: number, r: number, h: number, roof: string, wall = STONE) {
    wall = wallOf(wall);
    roof = roofOf(roof);
    c.fillStyle = 'rgba(20,30,10,0.28)';
    c.beginPath();
    c.ellipse(cx + 5, by + 2, r + 2, r * 0.6, 0, 0, 7);
    c.fill();
    const g = c.createLinearGradient(cx - r, 0, cx + r, 0);
    g.addColorStop(0, shade(wall, 0.15));
    g.addColorStop(0.6, wall);
    g.addColorStop(1, shade(wall, -0.3));
    c.beginPath();
    c.ellipse(cx, by, r, r * 0.5, 0, 0, Math.PI);
    c.lineTo(cx - r, by - h);
    c.ellipse(cx, by - h, r, r * 0.5, 0, Math.PI, 0, true);
    c.closePath();
    fillStroke(c, g);
    c.strokeStyle = 'rgba(0,0,0,0.12)';
    for (let yy = by - h + 6; yy < by; yy += 6) {
        c.beginPath();
        c.ellipse(cx, yy, r - 0.5, r * 0.5, 0, 0.2, Math.PI - 0.2);
        c.stroke();
    }
    rr(c, cx - 2.5, by - h * 0.6, 5, 8, 2.5);
    fillStroke(c, '#2e2218', OUT, 1);
    // Crenellations then the roof: a cone, a tall northern spire, a dome or upswept eaves.
    if (STYLE === 'east') {
        flare(c, cx - r, cx + r, by - h - r * 0.9, by - h + 2, 6, roof);
        quad(c, [cx - r, by - h - r * 0.9, cx, by - h - r * 1.8, cx + r, by - h - r * 0.9], shade(roof, 0.12));
        return;
    }
    if (STYLE === 'med') {
        dome(c, cx, by - h + 2, r * 0.95, roof, wall);
        return;
    }
    for (let i = 0; i < 8; i++) {
        const a = Math.PI * (i / 7);
        rr(c, cx + Math.cos(a) * r - 2.5, by - h + Math.sin(a) * r * 0.5 - 4, 5, 5, 1);
        fillStroke(c, shade(wall, -0.05), OUT, 0.8);
    }
    const rg = c.createLinearGradient(cx - r, 0, cx + r, 0);
    rg.addColorStop(0, shade(roof, 0.2));
    rg.addColorStop(1, shade(roof, -0.35));
    c.beginPath();
    c.moveTo(cx - r - 2, by - h - 2);
    c.quadraticCurveTo(cx, by - h + r * 0.55, cx + r + 2, by - h - 2);
    const tip = by - h - r * (STYLE === 'north' ? 2.6 : 1.7);
    c.lineTo(cx, tip);
    c.closePath();
    fillStroke(c, rg);
    if (AGE >= 3) {
        c.fillStyle = '#ffd84a';
        c.beginPath();
        c.arc(cx, tip, 2.2, 0, 7);
        c.fill();
    }
}

function crenWall(c: C, x: number, y: number, w: number, h: number, wall: string) {
    wall = restyle(wall);
    rr(c, x, y, w, h, 1);
    const g = c.createLinearGradient(0, y, 0, y + h);
    g.addColorStop(0, shade(wall, 0.1));
    g.addColorStop(1, shade(wall, -0.2));
    fillStroke(c, g);
    for (let xx = x + 1; xx < x + w - 3; xx += 7) {
        rr(c, xx, y - 3, 4, 4, 1);
        fillStroke(c, shade(wall, 0.12), OUT, 0.8);
    }
}

function logs(c: C, x: number, y: number, n: number) {
    for (let i = 0; i < n; i++) {
        const lx = x + (i % 3) * 7 + (i > 2 ? 3.5 : 0),
            ly = y - Math.floor(i / 3) * 5;
        rr(c, lx, ly, 18, 5, 2.5);
        fillStroke(c, '#9c6b3a', OUT, 0.8);
        c.fillStyle = '#e6c08a';
        c.beginPath();
        c.ellipse(lx + 17, ly + 2.5, 2, 2.5, 0, 0, 7);
        c.fill();
    }
}

function sacks(c: C, x: number, y: number) {
    for (const [dx, dy] of [
        [0, 0],
        [7, 1],
        [3.5, -4],
    ]) {
        c.beginPath();
        c.ellipse(x + dx, y + dy, 4, 3.5, 0, 0, 7);
        fillStroke(c, '#e2cfa0', OUT, 0.8);
    }
}

function dirtPad(c: C, x: number, y: number, w: number, h: number, col = '#c9a874') {
    rr(c, x, y, w, h, 8);
    c.fillStyle = col;
    c.fill();
    const r = rng(w * 7 + h);
    c.fillStyle = shade(col, -0.15);
    for (let i = 0; i < (w * h) / 90; i++) {
        c.beginPath();
        c.arc(x + 4 + r() * (w - 8), y + 4 + r() * (h - 8), 0.8 + r(), 0, 7);
        c.fill();
    }
}

function target(c: C, x: number, y: number) {
    c.strokeStyle = '#6b4a2b';
    c.lineWidth = 1.5;
    c.beginPath();
    c.moveTo(x - 4, y + 9);
    c.lineTo(x, y + 2);
    c.lineTo(x + 4, y + 9);
    c.stroke();
    for (const [r, col] of [
        [7, '#f3efe4'],
        [5, '#d23c32'],
        [3, '#f3efe4'],
        [1.5, '#d23c32'],
    ] as [number, string][]) {
        c.beginPath();
        c.arc(x, y, r, 0, 7);
        c.fillStyle = col;
        c.fill();
    }
    c.strokeStyle = OUT;
    c.lineWidth = 1;
    c.beginPath();
    c.arc(x, y, 7, 0, 7);
    c.stroke();
}

function fence(c: C, x: number, y: number, w: number, h: number) {
    c.strokeStyle = '#8d6539';
    c.lineWidth = 1.8;
    c.strokeRect(x, y, w, h);
    c.fillStyle = '#6b4a2b';
    for (let xx = x; xx <= x + w; xx += 8) {
        c.fillRect(xx - 1.2, y - 1.5, 2.4, 3);
        c.fillRect(xx - 1.2, y + h - 1.5, 2.4, 3);
    }
    for (let yy = y; yy <= y + h; yy += 8) {
        c.fillRect(x - 1.5, yy - 1.2, 3, 2.4);
        c.fillRect(x + w - 1.5, yy - 1.2, 3, 2.4);
    }
}

export const HEADROOM: Partial<Record<BldKind, number>> = {
    dock: 26,
    market: 26,
    town_center: 70,
    castle: 60,
    wonder: 90,
    tower: 56,
    house: 26,
    mill: 34,
    monastery: 60,
    blacksmith: 34,
};
const PAD = 8;

const painters: Record<BldKind, (c: C, w: number, t: Team) => void> = {
    house(c, w, t) {
        hall(c, 6, 18, w - 12, w - 24, 14, '#e9d6ae', t.color, { timber: true, door: true, windows: 2, chimney: true });
        c.fillStyle = '#7fae4b';
        c.beginPath();
        c.arc(8, w - 6, 4, 0, 7);
        c.arc(14, w - 4, 3, 0, 7);
        c.fill();
    },
    town_center(c, w, t) {
        rr(c, 2, 4, w - 4, w - 6, 10);
        c.fillStyle = '#bdb5a3';
        c.fill();
        const r = rng(9);
        c.strokeStyle = 'rgba(0,0,0,0.08)';
        for (let i = 0; i < 90; i++) {
            rr(c, 6 + r() * (w - 18), 8 + r() * (w - 18), 8, 5, 2);
            c.stroke();
        }
        hall(c, 8, 44, w - 16, 62, 18, STONE, t.color, { door: true, windows: 5 });
        keep(c, w / 2 - 22, 18, 44, 40, STONE, t.color, t);
        roundTower(c, 14, w - 10, 9, 26, t.color);
        roundTower(c, w - 14, w - 10, 9, 26, t.color);
        banner(c, 22, 52, t, 14);
        banner(c, w - 26, 52, t, 14);
    },
    mill(c, w, t) {
        sacks(c, 10, w - 10);
        sacks(c, w - 18, w - 8);
        roundTower(c, w / 2, w - 16, 17, 26, t.color, '#ece3cf');
    },
    lumber_camp(c, w, t) {
        dirtPad(c, 2, 4, w - 4, w - 6, '#c7a46e');
        shadow(c, 6, 8, w - 14, 26);
        c.fillStyle = WOOD_D;
        for (const px of [8, w - 12]) c.fillRect(px, 22, 4, 16);
        c.beginPath();
        c.moveTo(4, 4);
        c.lineTo(w - 4, 4);
        c.lineTo(w - 2, 26);
        c.lineTo(2, 26);
        c.closePath();
        fillStroke(c, t.color);
        c.strokeStyle = 'rgba(0,0,0,0.2)';
        for (let x = 10; x < w - 4; x += 6) {
            c.beginPath();
            c.moveTo(x, 5);
            c.lineTo(x - 1, 25);
            c.stroke();
        }
        logs(c, 8, w - 12, 6);
        c.beginPath();
        c.ellipse(w - 14, w - 14, 7, 5, 0, 0, 7);
        fillStroke(c, '#a77945');
        c.fillStyle = '#e1bf8a';
        c.beginPath();
        c.ellipse(w - 14, w - 15, 5.5, 3.5, 0, 0, 7);
        c.fill();
        c.strokeStyle = '#5b3f22';
        c.lineWidth = 2;
        c.beginPath();
        c.moveTo(w - 14, w - 16);
        c.lineTo(w - 6, w - 24);
        c.stroke();
        c.fillStyle = '#c0c6cc';
        c.fillRect(w - 10, w - 20, 4, 5);
    },
    mining_camp(c, w, t) {
        dirtPad(c, 2, 4, w - 4, w - 6, '#b9a58a');
        hall(c, 6, 14, w - 12, 26, 11, WOOD, t.color, { windows: 1 });
        // Cart with ore.
        const x = 10,
            y = w - 18;
        rr(c, x, y, 22, 11, 2);
        fillStroke(c, '#8d6539');
        c.fillStyle = '#ffd84a';
        for (const [dx, dy] of [
            [5, 1],
            [10, -1],
            [15, 1],
            [8, 3],
        ]) {
            c.beginPath();
            c.arc(x + dx, y + dy, 2.6, 0, 7);
            c.fill();
        }
        c.fillStyle = '#9aa0a6';
        for (const [dx, dy] of [
            [13, 3],
            [18, 2],
        ]) {
            c.beginPath();
            c.arc(x + dx, y + dy, 2.4, 0, 7);
            c.fill();
        }
        c.fillStyle = '#3a2c20';
        for (const dx of [3, 19]) {
            c.beginPath();
            c.arc(x + dx, y + 11, 3, 0, 7);
            c.fill();
        }
        c.strokeStyle = '#5b3f22';
        c.lineWidth = 2;
        c.beginPath();
        c.moveTo(w - 14, w - 8);
        c.lineTo(w - 8, w - 20);
        c.stroke();
        c.strokeStyle = '#9aa0a6';
        c.beginPath();
        c.moveTo(w - 12, w - 21);
        c.quadraticCurveTo(w - 8, w - 23, w - 4, w - 19);
        c.stroke();
    },
    farm() {},
    palisade() {},
    stone_wall() {},
    palisade_gate() {},
    gate() {},
    tower(c, w, t) {
        roundTower(c, w / 2, w - 6, 13, 44, t.color);
        banner(c, w / 2, w - 6 - 44 - 22, t, 12);
    },
    barracks(c, w, t) {
        dirtPad(c, 2, w - 34, w - 4, 32);
        hall(c, 4, 10, w - 8, 52, 16, STONE, t.color, { door: true, windows: 4 });
        // Weapon rack and dummy.
        c.strokeStyle = '#6b4a2b';
        c.lineWidth = 2;
        c.beginPath();
        c.moveTo(12, w - 8);
        c.lineTo(12, w - 22);
        c.moveTo(30, w - 8);
        c.lineTo(30, w - 22);
        c.moveTo(10, w - 19);
        c.lineTo(32, w - 19);
        c.stroke();
        c.strokeStyle = '#c0c6cc';
        c.lineWidth = 1.4;
        for (const x of [15, 20, 25]) {
            c.beginPath();
            c.moveTo(x, w - 8);
            c.lineTo(x + 2, w - 28);
            c.stroke();
        }
        c.strokeStyle = '#6b4a2b';
        c.lineWidth = 2.2;
        c.beginPath();
        c.moveTo(w - 20, w - 6);
        c.lineTo(w - 20, w - 24);
        c.moveTo(w - 27, w - 18);
        c.lineTo(w - 13, w - 18);
        c.stroke();
        c.beginPath();
        c.arc(w - 20, w - 24, 4, 0, 7);
        fillStroke(c, '#e2cfa0');
        banner(c, w - 8, 30, t, 16);
    },
    archery_range(c, w, t) {
        dirtPad(c, 2, 34, w - 4, w - 36, '#d2b884');
        shadow(c, 6, 4, w - 12, 30);
        c.fillStyle = WOOD_D;
        for (const px of [8, w / 2 - 2, w - 12]) c.fillRect(px, 18, 4, 18);
        c.beginPath();
        c.moveTo(4, 0);
        c.lineTo(w - 4, 0);
        c.lineTo(w - 2, 24);
        c.lineTo(2, 24);
        c.closePath();
        const g = c.createLinearGradient(0, 0, 0, 24);
        g.addColorStop(0, shade(t.color, 0.15));
        g.addColorStop(1, shade(t.color, -0.25));
        fillStroke(c, g);
        c.strokeStyle = 'rgba(0,0,0,0.18)';
        for (let x = 10; x < w - 4; x += 6) {
            c.beginPath();
            c.moveTo(x, 1);
            c.lineTo(x - 1, 23);
            c.stroke();
        }
        target(c, 22, w - 26);
        target(c, w / 2, w - 22);
        target(c, w - 22, w - 26);
        for (const x of [14, w - 30]) {
            rr(c, x, w - 12, 16, 8, 3);
            fillStroke(c, '#e5c86a', OUT, 0.8);
        }
    },
    stable(c, w, t) {
        hall(c, 4, 6, w - 8, 44, 15, WOOD, t.color, { timber: true, door: true, windows: 3 });
        c.fillStyle = '#9fc36a';
        rr(c, 6, 52, w - 12, w - 56, 4);
        c.fill();
        fence(c, 6, 52, w - 12, w - 56);
        for (const [x, y] of [
            [20, 66],
            [w - 26, 72],
        ]) {
            c.beginPath();
            c.ellipse(x, y, 8, 5, 0, 0, 7);
            fillStroke(c, '#e5c86a', OUT, 0.8);
        }
        rr(c, w / 2 - 10, w - 18, 20, 6, 2);
        fillStroke(c, '#8d6539');
        c.fillStyle = '#5aa0d8';
        c.fillRect(w / 2 - 8, w - 17, 16, 3);
    },
    blacksmith(c, w, t) {
        hall(c, 4, 22, w - 8, 52, 16, STONE_D, t.color, { door: true, windows: 3 });
        rr(c, w - 30, -4, 12, 24, 2);
        fillStroke(c, '#8f877a');
        c.fillStyle = '#2e2622';
        c.fillRect(w - 28, -3, 8, 4);
        // Anvil and forge glow.
        c.fillStyle = '#4a4f55';
        rr(c, 14, w - 14, 14, 5, 1);
        c.fill();
        c.fillRect(18, w - 10, 6, 6);
        const g = c.createRadialGradient(w - 22, w - 10, 1, w - 22, w - 10, 10);
        g.addColorStop(0, '#ffd27a');
        g.addColorStop(0.5, '#ff7a2a');
        g.addColorStop(1, 'rgba(255,90,30,0)');
        c.fillStyle = g;
        c.beginPath();
        c.arc(w - 22, w - 10, 10, 0, 7);
        c.fill();
    },
    siege_workshop(c, w, t) {
        dirtPad(c, 2, w - 30, w - 4, 28);
        hall(c, 4, 10, w - 8, 52, 18, WOOD, t.color, { timber: true, door: true, windows: 2 });
        for (const [x, y, r] of [
            [18, w - 14, 9],
            [40, w - 10, 6],
        ]) {
            c.beginPath();
            c.arc(x, y, r, 0, 7);
            fillStroke(c, '#8d6539');
            c.strokeStyle = '#5b3f22';
            c.lineWidth = 1.4;
            for (let a = 0; a < 6; a++) {
                c.beginPath();
                c.moveTo(x, y);
                c.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r);
                c.stroke();
            }
        }
        logs(c, w - 36, w - 12, 3);
    },
    monastery(c, w, t) {
        c.fillStyle = '#9fc36a';
        rr(c, 2, w - 28, w - 4, 26, 6);
        c.fill();
        for (const [x, y] of [
            [16, w - 12],
            [w - 18, w - 14],
            [w / 2 + 14, w - 8],
        ]) {
            c.fillStyle = '#5f9a3a';
            c.beginPath();
            c.arc(x, y, 6, 0, 7);
            c.fill();
            c.fillStyle = '#f4a3c0';
            c.beginPath();
            c.arc(x + 2, y - 2, 1.6, 0, 7);
            c.fill();
        }
        hall(c, 4, 18, w - 34, 48, 18, '#f1ebdf', t.color, { door: true, windows: 3 });
        keep(c, w - 30, 8, 26, 58, '#f1ebdf', t.color);
        if (STYLE === 'west' || STYLE === 'north') {
            c.fillStyle = '#d9a336'; // the bell under the spire
            c.beginPath();
            c.arc(w - 17, -18, 3.5, 0, 7);
            c.fill();
        }
    },
    university(c, w, t) {
        c.fillStyle = '#cfc6ad';
        rr(c, 4, w - 26, w - 8, 22, 5);
        c.fill();
        hall(c, 4, 26, w - 8, 44, 22, '#efe6d2', t.color, { door: true, windows: 4 });
        // Domed observatory over the hall.
        const cx = w / 2,
            by = 40;
        c.fillStyle = '#e6dcc4';
        c.fillRect(cx - 15, by - 14, 30, 16);
        c.strokeStyle = OUT;
        c.lineWidth = 1.2;
        c.strokeRect(cx - 15, by - 14, 30, 16);
        for (let x = cx - 11; x < cx + 12; x += 7.5) {
            rr(c, x - 1.5, by - 11, 3, 8, 1.5);
            fillStroke(c, '#3a4a5a', OUT, 0.8);
        }
        const g = c.createLinearGradient(cx - 17, 0, cx + 17, 0);
        g.addColorStop(0, '#a8c8e0');
        g.addColorStop(1, '#4f7590');
        c.beginPath();
        c.moveTo(cx - 17, by - 14);
        c.arc(cx, by - 14, 17, Math.PI, 0);
        c.closePath();
        fillStroke(c, g);
        c.strokeStyle = 'rgba(255,255,255,0.35)';
        c.beginPath();
        c.arc(cx, by - 14, 11, Math.PI * 1.15, Math.PI * 1.45);
        c.stroke();
        banner(c, cx, by - 31, t, 12);
        // Scholars' scrolls and an armillary sphere in the yard.
        c.strokeStyle = '#c9a227';
        c.lineWidth = 1.5;
        c.beginPath();
        c.ellipse(16, w - 14, 6, 6, 0, 0, 7);
        c.ellipse(16, w - 14, 6, 2.5, 0.6, 0, 7);
        c.stroke();
        rr(c, w - 26, w - 18, 14, 6, 3);
        fillStroke(c, '#f3ecdc', OUT, 0.8);
    },
    castle(c, w, t) {
        shadow(c, 4, 4, w - 8, w - 8, 12);
        crenWall(c, 10, 6, w - 20, 10, STONE_D);
        c.fillStyle = '#b9b09d';
        c.fillRect(10, 16, w - 20, w - 34);
        crenWall(c, 6, 16, 10, w - 30, STONE_D);
        crenWall(c, w - 16, 16, 10, w - 30, STONE_D);
        keep(c, w / 2 - 26, 22, 52, 48, STONE, t.color, t);
        crenWall(c, 10, w - 28, w - 20, 18, STONE);
        // Gate.
        c.beginPath();
        c.moveTo(w / 2 - 9, w - 10);
        c.lineTo(w / 2 - 9, w - 20);
        c.arc(w / 2, w - 20, 9, Math.PI, 0);
        c.lineTo(w / 2 + 9, w - 10);
        fillStroke(c, '#3a2c20');
        c.strokeStyle = '#6b6259';
        c.lineWidth = 1;
        for (let x = w / 2 - 7; x < w / 2 + 8; x += 3.5) {
            c.beginPath();
            c.moveTo(x, w - 26);
            c.lineTo(x, w - 10);
            c.stroke();
        }
        for (const [x, y] of [
            [12, 18],
            [w - 12, 18],
            [12, w - 10],
            [w - 12, w - 10],
        ])
            roundTower(c, x, y, 12, 30, t.color);
        rr(c, 26, w - 24, 8, 12, 1);
        fillStroke(c, t.color, t.dark, 1);
        rr(c, w - 34, w - 24, 8, 12, 1);
        fillStroke(c, t.color, t.dark, 1);
    },
    dock(c, w, t) {
        // Plank deck on posts over the water, a boat shed, a crane and coiled rope.
        for (const [x, y] of [
            [4, 8],
            [w - 8, 8],
            [4, w - 8],
            [w - 8, w - 8],
            [w / 2 - 2, w - 6],
        ]) {
            c.fillStyle = WOOD_D;
            c.fillRect(x, y, 5, 6);
            c.fillStyle = 'rgba(255,255,255,0.35)';
            c.fillRect(x - 2, y + 6, 9, 1.5);
        }
        shadow(c, 2, 6, w - 4, w - 8, 3);
        rr(c, 2, 4, w - 4, w - 10, 2);
        fillStroke(c, WOOD);
        c.strokeStyle = 'rgba(80,50,20,0.45)';
        c.lineWidth = 1;
        for (let y = 9; y < w - 8; y += 5) {
            c.beginPath();
            c.moveTo(3, y);
            c.lineTo(w - 3, y);
            c.stroke();
        }
        hall(c, 10, 4, 44, 26, 12, '#e8d9b8', t.color, { door: true, windows: 1 });
        c.strokeStyle = WOOD_D;
        c.lineWidth = 3;
        c.beginPath();
        c.moveTo(w - 18, w - 14);
        c.lineTo(w - 18, 34);
        c.lineTo(w - 6, 30);
        c.stroke();
        c.strokeStyle = '#3a2a1c';
        c.lineWidth = 1;
        c.beginPath();
        c.moveTo(w - 6, 30);
        c.lineTo(w - 6, 44);
        c.stroke();
        c.fillStyle = '#a06a35';
        c.fillRect(w - 9, 44, 6, 5);
        c.strokeStyle = '#d9c08a';
        c.lineWidth = 2;
        for (const rad of [5, 3]) {
            c.beginPath();
            c.arc(16, w - 16, rad, 0, 7);
            c.stroke();
        }
        c.fillStyle = '#8d6539';
        c.beginPath();
        c.ellipse(30, w - 16, 5, 4, 0, 0, 7);
        c.fill();
        c.fillStyle = '#9fc6e0';
        for (let i = 0; i < 3; i++) {
            c.beginPath();
            c.ellipse(28 + i * 3, w - 18, 2.5, 1.2, 0.3, 0, 7);
            c.fill();
        }
        banner(c, w - 14, 14, t, 14);
    },
    market(c, w, t) {
        dirtPad(c, 2, 4, w - 4, w - 6, '#d6bb85');
        // Three striped stalls in team colors.
        for (const [x, y, sw] of [
            [6, 10, 38],
            [w - 44, 10, 38],
            [w / 2 - 20, 46, 40],
        ]) {
            shadow(c, x, y, sw, 22, 3);
            rr(c, x + 2, y + 12, sw - 4, 12, 2);
            fillStroke(c, WOOD);
            for (let i = 0; i < 5; i++) {
                c.fillStyle = ['#d64b3a', '#e5c86a', '#7cc152', '#a06a35', '#ffd84a'][i];
                c.beginPath();
                c.arc(x + 7 + i * 6.5, y + 15, 2.6, 0, 7);
                c.fill();
            }
            for (let i = 0; i < 6; i++) {
                c.beginPath();
                c.moveTo(x + (sw / 6) * i, y);
                c.lineTo(x + (sw / 6) * (i + 1), y);
                c.lineTo(x + (sw / 6) * (i + 1), y + 10);
                c.quadraticCurveTo(x + (sw / 6) * (i + 0.5), y + 14, x + (sw / 6) * i, y + 10);
                c.closePath();
                fillStroke(c, i % 2 ? '#f3efe4' : t.color, OUT, 0.8);
            }
        }
        for (const [x, y] of [
            [14, w - 18],
            [24, w - 14],
            [w - 20, w - 16],
        ]) {
            c.beginPath();
            c.ellipse(x, y, 5, 6, 0, 0, 7);
            fillStroke(c, '#8d6539');
            c.strokeStyle = '#5b3f22';
            c.beginPath();
            c.moveTo(x - 5, y - 2);
            c.lineTo(x + 5, y - 2);
            c.moveTo(x - 5, y + 2);
            c.lineTo(x + 5, y + 2);
            c.stroke();
        }
        rr(c, w - 34, w - 26, 12, 10, 1);
        fillStroke(c, '#b88448');
        rr(c, w - 46, w - 22, 12, 10, 1);
        fillStroke(c, '#a5753f');
        banner(c, w / 2, 44, t, 16);
    },
    wonder(c, w, t) {
        if (STYLE !== 'med') return WONDERS[STYLE](c, w, t);
        shadow(c, 2, 2, w - 4, w - 4, 10);
        for (let i = 0; i < 3; i++) {
            const p = 4 + i * 12;
            rr(c, p, p + 4, w - p * 2, w - p * 2 - 4, 6);
            fillStroke(c, shade('#e9dfc8', -i * 0.06));
        }
        hall(c, 36, 60, w - 72, 56, 30, '#f5eedc', t.color, { door: true, windows: 4 });
        // Golden dome.
        const cx = w / 2,
            cy = 40;
        const g = c.createRadialGradient(cx - 10, cy - 18, 4, cx, cy, 34);
        g.addColorStop(0, '#fff6c8');
        g.addColorStop(0.4, '#ffd84a');
        g.addColorStop(1, '#b8860b');
        rr(c, cx - 26, cy - 4, 52, 30, 3);
        fillStroke(c, '#f5eedc');
        c.beginPath();
        c.arc(cx, cy - 2, 28, Math.PI, 0);
        c.closePath();
        fillStroke(c, g);
        c.strokeStyle = '#a07408';
        c.lineWidth = 2;
        c.beginPath();
        c.moveTo(cx, cy - 30);
        c.lineTo(cx, cy - 46);
        c.stroke();
        c.fillStyle = '#ffd84a';
        c.beginPath();
        c.arc(cx, cy - 47, 3.5, 0, 7);
        c.fill();
        for (const [x, y] of [
            [20, 30],
            [w - 20, 30],
            [20, w - 16],
            [w - 20, w - 16],
        ])
            roundTower(c, x, y, 9, 40, t.color, '#f5eedc');
    },
};

// Every style has its own Wonder, as in AoE2: a cathedral, a stave church and a pagoda (the Mediterranean golden
// dome is the painter's own).
const WONDERS: Record<'west' | 'north' | 'east', (c: C, w: number, t: Team) => void> = {
    west(c, w, t) {
        shadow(c, 4, 4, w - 8, w - 8, 10);
        rr(c, 6, 24, w - 12, w - 28, 6);
        fillStroke(c, '#cfc6b0');
        // Nave and transept, then the facade towers with their spires.
        hall(c, 40, 6, w - 80, 70, 26, STONE, t.color, { windows: 3 });
        hall(c, 18, 40, w - 36, 44, 24, STONE, t.color, { windows: 5 });
        hall(c, 46, 70, w - 92, 70, 34, STONE, t.color, { door: true, windows: 2 });
        // Rose window.
        c.beginPath();
        c.arc(w / 2, w - 44, 8, 0, 7);
        fillStroke(c, '#5a86c8', OUT, 1.2);
        c.strokeStyle = '#f3e7c8';
        c.lineWidth = 1;
        for (let a = 0; a < 8; a++) {
            c.beginPath();
            c.moveTo(w / 2, w - 44);
            c.lineTo(w / 2 + Math.cos((a * Math.PI) / 4) * 8, w - 44 + Math.sin((a * Math.PI) / 4) * 8);
            c.stroke();
        }
        for (const x of [30, w - 54]) keep(c, x, w - 52, 24, 74, STONE, t.color, t);
    },
    north(c, w, t) {
        shadow(c, 4, 4, w - 8, w - 8, 10);
        rr(c, 8, 10, w - 16, w - 14, 8);
        fillStroke(c, '#b9a789');
        // Three tiers of steep roofs, one over the other, under a spire.
        hall(c, 14, 64, w - 28, 84, 24, WOOD, t.color, { door: true, windows: 4 });
        hall(c, 34, 26, w - 68, 70, 22, WOOD, t.color, { windows: 3 });
        hall(c, 52, -8, w - 104, 56, 20, WOOD, t.color, { windows: 1 });
        keep(c, w / 2 - 10, -34, 20, 18, WOOD, t.color, t);
    },
    east(c, w, t) {
        shadow(c, 10, 10, w - 20, w - 20, 10);
        rr(c, 8, 20, w - 16, w - 24, 6);
        fillStroke(c, '#cfc8b4');
        for (let x = 14; x < w - 14; x += 12) {
            c.fillStyle = 'rgba(0,0,0,0.08)';
            c.fillRect(x, 22, 1, w - 28);
        }
        // Five storeys, each under upswept eaves, smaller as they rise, crowned with a gilded spire.
        const cx = w / 2,
            wall = restyle(PLASTER);
        for (let i = 0; i < 5; i++) {
            const half = 58 - i * 9,
                by = w - 20 - i * 30;
            rr(c, cx - half * 0.72, by - 18, half * 1.44, 18, 1);
            fillStroke(c, wall);
            c.strokeStyle = '#3b2a20';
            c.lineWidth = 2;
            for (let k = 0; k <= 4; k++) {
                const px = cx - half * 0.72 + (half * 1.44 * k) / 4;
                c.beginPath();
                c.moveTo(px, by - 18);
                c.lineTo(px, by);
                c.stroke();
            }
            if (i === 0) {
                rr(c, cx - 7, by - 14, 14, 14, 1);
                fillStroke(c, '#5a3b22');
            }
            flare(c, cx - half * 0.8, cx + half * 0.8, by - 30, by - 14, 9, roofOf(t.color));
        }
        const top = w - 20 - 4 * 30 - 30;
        c.strokeStyle = '#c9a227';
        c.lineWidth = 2.4;
        c.beginPath();
        c.moveTo(cx, top);
        c.lineTo(cx, top - 26);
        c.stroke();
        c.fillStyle = '#ffd84a';
        for (let k = 0; k < 4; k++) {
            c.beginPath();
            c.ellipse(cx, top - 6 - k * 5, 4 - k * 0.6, 1.4, 0, 0, 7);
            c.fill();
        }
        banner(c, cx, top - 26, t, 14);
    },
};

const bldCache = new Map<string, HTMLCanvasElement>();

export function bldSprite(kind: BldKind, t: Team, age = 1) {
    const style = CIVS[t.civ ?? '']?.style ?? 'west',
        key = kind + t.color + age + style;
    let cv = bldCache.get(key);
    if (!cv) {
        const w = BLDS[kind].size * TILE,
            top = HEADROOM[kind] ?? 30;
        const [c, x] = sprite(w + PAD * 2, w + top + PAD);
        x.translate(PAD, top);
        AGE = age;
        STYLE = style;
        painters[kind](x, w, t);
        AGE = 1;
        STYLE = 'west';
        bldCache.set(key, (cv = c));
    }
    return cv;
}

export function bldOffset(kind: BldKind) {
    return { x: PAD, y: HEADROOM[kind] ?? 30 };
}

// ---------- nature ----------
// Snowy trees wear white on top: muted winter green under a cap of snow lit from the top-left.
function treeSprite(seed: number, pine: boolean, snow = false) {
    const r = rng(seed);
    const [cv, c] = sprite(56, 70);
    const cx = 28,
        cy = 52;
    c.fillStyle = snow ? 'rgba(40,60,90,0.25)' : 'rgba(20,40,10,0.3)';
    c.beginPath();
    c.ellipse(cx + 6, cy + 4, 16, 8, 0, 0, 7);
    c.fill();
    c.fillStyle = '#6b4626';
    rr(c, cx - 3, cy - 10, 6, 14, 2);
    c.fill();
    if (pine) {
        const base = (snow ? ['#2d5a4a', '#33634f', '#284f44'] : ['#2f7a45', '#3a8a4c', '#2a6e40'])[
            Math.floor(r() * 3)
        ];
        for (let i = 0; i < 4; i++) {
            const y = cy - 6 - i * 10,
                w = 20 - i * 4;
            c.beginPath();
            c.moveTo(cx - w, y);
            c.lineTo(cx, y - 16);
            c.lineTo(cx + w, y);
            c.closePath();
            const g = c.createLinearGradient(cx - w, 0, cx + w, 0);
            g.addColorStop(0, shade(base, 0.2));
            g.addColorStop(1, shade(base, -0.3));
            fillStroke(c, g, 'rgba(10,40,20,0.5)', 1);
            if (snow) {
                // Snow on the upper part of each tier, drooping at the edges.
                c.beginPath();
                c.moveTo(cx - w * 0.72, y - 3);
                c.lineTo(cx, y - 16);
                c.lineTo(cx + w * 0.72, y - 3);
                c.quadraticCurveTo(cx + w * 0.3, y - 7 + r() * 2, cx, y - 5);
                c.quadraticCurveTo(cx - w * 0.3, y - 8 + r() * 2, cx - w * 0.72, y - 3);
                const sg = c.createLinearGradient(cx - w, 0, cx + w, 0);
                sg.addColorStop(0, '#ffffff');
                sg.addColorStop(1, '#c9d8e6');
                c.fillStyle = sg;
                c.fill();
            }
        }
    } else {
        const base = (
            snow ? ['#56705a', '#4d6852', '#5e7862', '#48624e'] : ['#5aa83c', '#4f9c37', '#67b445', '#4a9440']
        )[Math.floor(r() * 4)];
        const blobs: [number, number, number][] = [];
        for (let i = 0; i < 6; i++) blobs.push([cx + (r() - 0.5) * 18, cy - 22 + (r() - 0.5) * 16, 9 + r() * 5]);
        blobs.sort((a, b) => a[1] - b[1]);
        c.fillStyle = shade(base, -0.35);
        for (const [x, y, s] of blobs) {
            c.beginPath();
            c.arc(x + 1, y + 2, s + 1.5, 0, 7);
            c.fill();
        }
        for (const [x, y, s] of blobs) {
            const g = c.createRadialGradient(x - s * 0.4, y - s * 0.5, 1, x, y, s);
            g.addColorStop(0, shade(base, 0.25));
            g.addColorStop(1, base);
            c.fillStyle = g;
            c.beginPath();
            c.arc(x, y, s, 0, 7);
            c.fill();
            if (snow) {
                // A cap of snow on each clump.
                c.fillStyle = '#f4f8fc';
                c.beginPath();
                c.ellipse(x - s * 0.15, y - s * 0.45, s * 0.75, s * 0.45, -0.2, Math.PI, 0);
                c.fill();
            }
        }
        if (!snow && r() < 0.25) {
            c.fillStyle = '#e4473b';
            for (let i = 0; i < 4; i++) {
                c.beginPath();
                c.arc(cx + (r() - 0.5) * 22, cy - 22 + (r() - 0.5) * 16, 1.8, 0, 7);
                c.fill();
            }
        }
    }
    return cv;
}

function palmSprite(seed: number) {
    const r = rng(seed);
    const [cv, c] = sprite(56, 70);
    const cx = 28 + (r() - 0.5) * 6,
        cy = 52;
    c.fillStyle = 'rgba(60,40,10,0.28)';
    c.beginPath();
    c.ellipse(cx + 8, cy + 4, 18, 7, 0, 0, 7);
    c.fill();
    const tx = 28 + (r() - 0.5) * 10,
        ty = 18;
    c.strokeStyle = '#8a6a3e';
    c.lineWidth = 4;
    c.lineCap = 'round';
    c.beginPath();
    c.moveTo(cx, cy);
    c.quadraticCurveTo(cx + 4, (cy + ty) / 2, tx, ty);
    c.stroke();
    c.strokeStyle = 'rgba(60,40,20,0.4)';
    c.lineWidth = 1;
    for (let k = 0.15; k < 1; k += 0.15) {
        const x = cx + (tx - cx) * k + 2 * k * (1 - k) * 8,
            y = cy + (ty - cy) * k;
        c.beginPath();
        c.moveTo(x - 2, y);
        c.lineTo(x + 2, y);
        c.stroke();
    }
    c.lineCap = 'butt';
    const base = ['#4f9c37', '#5aa83c', '#468f35'][Math.floor(r() * 3)];
    for (let i = 0; i < 7; i++) {
        const a = (i / 7) * Math.PI * 2 + r() * 0.4,
            L = 15 + r() * 6;
        c.save();
        c.translate(tx, ty);
        c.rotate(a);
        c.beginPath();
        c.moveTo(0, 0);
        c.quadraticCurveTo(L * 0.5, -5, L, 3);
        c.quadraticCurveTo(L * 0.5, 2, 0, 0);
        fillStroke(c, i % 2 ? base : shade(base, 0.18), 'rgba(20,50,10,0.5)', 0.8);
        c.restore();
    }
    c.fillStyle = '#7a4f2a';
    for (const [dx, dy] of [
        [-2, 2],
        [2, 3],
        [0, 4],
    ]) {
        c.beginPath();
        c.arc(tx + dx, ty + dy, 2, 0, 7);
        c.fill();
    }
    return cv;
}

function mineSprite(seed: number, gold: boolean) {
    const r = rng(seed);
    const [cv, c] = sprite(40, 40);
    c.fillStyle = 'rgba(20,30,10,0.25)';
    c.beginPath();
    c.ellipse(22, 28, 16, 8, 0, 0, 7);
    c.fill();
    const base = gold ? '#a59a86' : '#a9adb3';
    for (let i = 0; i < 4; i++) {
        const x = 10 + r() * 20,
            y = 16 + r() * 12,
            s = 6 + r() * 5;
        c.beginPath();
        for (let k = 0; k < 7; k++) {
            const a = (k / 7) * Math.PI * 2,
                rr2 = s * (0.75 + r() * 0.3);
            c.lineTo(x + Math.cos(a) * rr2, y + Math.sin(a) * rr2 * 0.8);
        }
        c.closePath();
        const g = c.createLinearGradient(x - s, y - s, x + s, y + s);
        g.addColorStop(0, shade(base, 0.3));
        g.addColorStop(1, shade(base, -0.25));
        fillStroke(c, g, 'rgba(30,30,30,0.5)', 1);
        if (gold)
            for (let k = 0; k < 3; k++) {
                c.fillStyle = r() < 0.5 ? '#ffd84a' : '#f5b82e';
                c.beginPath();
                c.arc(x + (r() - 0.5) * s, y + (r() - 0.5) * s * 0.7, 1.6 + r() * 1.4, 0, 7);
                c.fill();
            }
    }
    if (gold) {
        c.fillStyle = '#fff8d0';
        c.beginPath();
        c.arc(16, 15, 1.2, 0, 7);
        c.fill();
    }
    return cv;
}

function bushSprite(seed: number) {
    const r = rng(seed);
    const [cv, c] = sprite(40, 40);
    c.fillStyle = 'rgba(20,30,10,0.25)';
    c.beginPath();
    c.ellipse(22, 28, 14, 7, 0, 0, 7);
    c.fill();
    for (let i = 0; i < 5; i++) {
        const x = 13 + r() * 14,
            y = 16 + r() * 10,
            s = 6 + r() * 3;
        const g = c.createRadialGradient(x - 2, y - 2, 1, x, y, s);
        g.addColorStop(0, '#7cc152');
        g.addColorStop(1, '#3f8a34');
        c.fillStyle = g;
        c.beginPath();
        c.arc(x, y, s, 0, 7);
        c.fill();
    }
    return cv;
}

export const nature = {
    tree: [] as HTMLCanvasElement[],
    pine: [] as HTMLCanvasElement[],
    gold: [] as HTMLCanvasElement[],
    stone: [] as HTMLCanvasElement[],
    bush: [] as HTMLCanvasElement[],
    palm: [] as HTMLCanvasElement[],
    snowTree: [] as HTMLCanvasElement[],
    snowPine: [] as HTMLCanvasElement[],
};

export function initSprites() {
    if (nature.tree.length) return;
    for (let i = 0; i < 6; i++) nature.tree.push(treeSprite(i * 13 + 1, false));
    for (let i = 0; i < 4; i++) nature.pine.push(treeSprite(i * 17 + 5, true));
    for (let i = 0; i < 4; i++) nature.gold.push(mineSprite(i * 11 + 3, true));
    for (let i = 0; i < 4; i++) nature.stone.push(mineSprite(i * 19 + 7, false));
    for (let i = 0; i < 3; i++) nature.bush.push(bushSprite(i * 23 + 2));
    for (let i = 0; i < 4; i++) nature.palm.push(palmSprite(i * 29 + 4));
    for (let i = 0; i < 6; i++) nature.snowTree.push(treeSprite(i * 13 + 1, false, true));
    for (let i = 0; i < 4; i++) nature.snowPine.push(treeSprite(i * 17 + 5, true, true));
}

// ---------- icons ----------
const iconCache = new Map<string, string>();

export function icon(key: string, draw: (c: C, s: number) => void, size = 48) {
    let url = iconCache.get(key);
    if (!url) {
        const [cv, c] = canvas(size, size);
        draw(c, size);
        iconCache.set(key, (url = cv.toDataURL()));
    }
    return url;
}

// Windmill sails around their hub at (x, y). Built mills turn them; icons and the placement preview
// show them standing still.
export const SAIL_Y = 8, // hub height below the mill's top edge
    SAIL_REST = Math.PI / 4;
export function millSails(c: C, x: number, y: number, angle: number) {
    c.save();
    c.translate(x, y);
    c.rotate(angle);
    for (let i = 0; i < 4; i++) {
        c.rotate(Math.PI / 2);
        c.fillStyle = '#6b4a2b';
        c.fillRect(-1, 0, 2, 26);
        c.fillStyle = 'rgba(245,238,220,0.92)';
        c.strokeStyle = 'rgba(60,40,20,0.6)';
        c.lineWidth = 0.8;
        c.beginPath();
        c.rect(1, 6, 7, 19);
        c.fill();
        c.stroke();
    }
    c.fillStyle = '#4a3624';
    c.beginPath();
    c.arc(0, 0, 3, 0, 7);
    c.fill();
    c.restore();
}

export function bldIcon(kind: BldKind, t: Team) {
    return icon('b' + kind + t.color + (t.civ ?? ''), (c, s) => {
        const sp = bldSprite(kind, t);
        if (kind === 'farm' || BLDS[kind].wall) return glyphs[kind](c, s);
        const { w, h } = spriteSize(sp),
            k = Math.min(s / w, s / h) * 1.05,
            ox = (s - w * k) / 2,
            oy = (s - h * k) / 2;
        c.drawImage(sp, ox, oy, w * k, h * k);
        if (kind === 'mill') {
            c.save();
            c.translate(ox, oy);
            c.scale(k, k);
            millSails(c, w / 2, (HEADROOM.mill ?? 30) + SAIL_Y, SAIL_REST);
            c.restore();
        }
    });
}

// Simple glyph art for technologies and actions.
export const glyphs: Record<string, (c: C, s: number) => void> = {
    farm(c, s) {
        c.fillStyle = '#8a5f34';
        rr(c, 4, 8, s - 8, s - 14, 4);
        c.fill();
        c.strokeStyle = '#e5c86a';
        c.lineWidth = 3;
        for (let x = 10; x < s - 6; x += 7) {
            c.beginPath();
            c.moveTo(x, 12);
            c.lineTo(x, s - 10);
            c.stroke();
        }
    },
    palisade(c, s) {
        for (let x = 6; x < s - 4; x += 7) {
            c.beginPath();
            c.moveTo(x, s - 8);
            c.lineTo(x, 14);
            c.lineTo(x + 3, 8);
            c.lineTo(x + 6, 14);
            c.lineTo(x + 6, s - 8);
            fillStroke(c, '#b58450');
        }
    },
    stone_wall(c, s) {
        crenWall(c, 4, 16, s - 8, s - 24, STONE);
        c.strokeStyle = 'rgba(0,0,0,0.25)';
        c.lineWidth = 1;
        for (let y = 22; y < s - 8; y += 6) {
            c.beginPath();
            c.moveTo(5, y);
            c.lineTo(s - 5, y);
            c.stroke();
        }
    },
    palisade_gate(c, s) {
        glyphs.palisade(c, s);
        rr(c, s / 2 - 9, 20, 18, s - 28, 2);
        fillStroke(c, '#6b4a2b');
        c.strokeStyle = '#3a2a1c';
        c.lineWidth = 1.5;
        c.beginPath();
        c.moveTo(s / 2, 20);
        c.lineTo(s / 2, s - 8);
        c.stroke();
    },
    gate(c, s) {
        glyphs.stone_wall(c, s);
        c.beginPath();
        c.moveTo(s / 2 - 9, s - 8);
        c.lineTo(s / 2 - 9, 26);
        c.arc(s / 2, 26, 9, Math.PI, 0);
        c.lineTo(s / 2 + 9, s - 8);
        c.closePath();
        fillStroke(c, '#5b3f22');
        c.strokeStyle = 'rgba(0,0,0,0.5)';
        c.lineWidth = 1;
        for (let x = s / 2 - 6; x < s / 2 + 8; x += 4) {
            c.beginPath();
            c.moveTo(x, 20);
            c.lineTo(x, s - 8);
            c.stroke();
        }
    },
    sword(c, s) {
        c.save();
        c.translate(s / 2, s / 2);
        c.rotate(-Math.PI / 4);
        rr(c, -2.5, -18, 5, 26, 2);
        fillStroke(c, '#dfe5ea');
        rr(c, -9, 8, 18, 4, 2);
        fillStroke(c, '#c9a227');
        rr(c, -2, 12, 4, 8, 1);
        fillStroke(c, '#6b4a2b');
        c.restore();
    },
    arrow(c, s) {
        c.save();
        c.translate(s / 2, s / 2);
        c.rotate(-Math.PI / 4);
        c.strokeStyle = '#8d6539';
        c.lineWidth = 3;
        c.beginPath();
        c.moveTo(0, 16);
        c.lineTo(0, -12);
        c.stroke();
        c.beginPath();
        c.moveTo(-6, -10);
        c.lineTo(0, -20);
        c.lineTo(6, -10);
        fillStroke(c, '#c0c6cc');
        c.fillStyle = '#e8e2d0';
        c.beginPath();
        c.moveTo(0, 10);
        c.lineTo(-6, 18);
        c.lineTo(0, 15);
        c.lineTo(6, 18);
        c.fill();
        c.restore();
    },
    shield(c, s) {
        c.beginPath();
        c.moveTo(s / 2, 6);
        c.lineTo(s - 9, 12);
        c.quadraticCurveTo(s - 10, s - 12, s / 2, s - 5);
        c.quadraticCurveTo(10, s - 12, 9, 12);
        c.closePath();
        fillStroke(c, '#8f98a3');
        c.fillStyle = '#c9d0d7';
        c.fillRect(s / 2 - 2, 10, 4, s - 18);
    },
    barding(c, s) {
        glyphs.shield(c, s);
        c.fillStyle = '#7a4f2a';
        c.beginPath();
        c.arc(s / 2, s / 2, 6, 0, 7);
        c.fill();
    },
    padded(c, s) {
        glyphs.shield(c, s);
        glyphs.arrow(c, s * 0.9);
    },
    axe(c, s) {
        c.strokeStyle = '#8d6539';
        c.lineWidth = 4;
        c.beginPath();
        c.moveTo(12, s - 8);
        c.lineTo(s - 14, 10);
        c.stroke();
        c.beginPath();
        c.moveTo(s - 20, 6);
        c.quadraticCurveTo(s - 4, 8, s - 8, 24);
        c.lineTo(s - 16, 14);
        c.closePath();
        fillStroke(c, '#c9d0d7');
    },
    pick(c, s) {
        c.strokeStyle = '#8d6539';
        c.lineWidth = 4;
        c.beginPath();
        c.moveTo(12, s - 8);
        c.lineTo(s - 16, 14);
        c.stroke();
        c.strokeStyle = '#9aa3ad';
        c.lineWidth = 5;
        c.beginPath();
        c.moveTo(s - 30, 8);
        c.quadraticCurveTo(s - 12, 4, s - 6, 22);
        c.stroke();
    },
    gold(c, s) {
        glyphs.pick(c, s);
        c.fillStyle = '#ffd84a';
        c.beginPath();
        c.arc(14, 16, 6, 0, 7);
        c.fill();
    },
    stone(c, s) {
        glyphs.pick(c, s);
        c.fillStyle = '#b8bcc2';
        c.beginPath();
        c.arc(14, 16, 6, 0, 7);
        c.fill();
    },
    wheel(c, s) {
        c.strokeStyle = '#6b4a2b';
        c.lineWidth = 4;
        c.beginPath();
        c.arc(s / 2, s / 2, s / 2 - 8, 0, 7);
        c.stroke();
        c.lineWidth = 2;
        for (let a = 0; a < 8; a++) {
            c.beginPath();
            c.moveTo(s / 2, s / 2);
            c.lineTo(s / 2 + Math.cos(a * 0.785) * (s / 2 - 8), s / 2 + Math.sin(a * 0.785) * (s / 2 - 8));
            c.stroke();
        }
    },
    plow(c, s) {
        c.strokeStyle = '#8d6539';
        c.lineWidth = 4;
        c.beginPath();
        c.moveTo(8, 12);
        c.lineTo(s - 14, s - 16);
        c.stroke();
        c.beginPath();
        c.moveTo(s - 22, s - 20);
        c.lineTo(s - 6, s - 10);
        c.lineTo(s - 20, s - 6);
        fillStroke(c, '#9aa3ad');
    },
    collar(c, s) {
        c.strokeStyle = '#8d6539';
        c.lineWidth = 6;
        c.beginPath();
        c.ellipse(s / 2, s / 2, 13, 16, 0, 0, 7);
        c.stroke();
        c.strokeStyle = '#c9a227';
        c.lineWidth = 2;
        c.stroke();
    },
    loom(c, s) {
        c.fillStyle = '#d9c7a0';
        rr(c, 8, 10, s - 16, s - 20, 3);
        c.fill();
        c.strokeStyle = '#b5523b';
        c.lineWidth = 2;
        for (let y = 14; y < s - 10; y += 4) {
            c.beginPath();
            c.moveTo(9, y);
            c.lineTo(s - 9, y);
            c.stroke();
        }
        c.strokeStyle = '#3d6fd1';
        for (let x = 12; x < s - 8; x += 5) {
            c.beginPath();
            c.moveTo(x, 11);
            c.lineTo(x, s - 11);
            c.stroke();
        }
    },
    watch(c, s) {
        c.beginPath();
        c.ellipse(s / 2, s / 2, 16, 10, 0, 0, 7);
        fillStroke(c, '#f3efe4');
        c.fillStyle = '#3d6fd1';
        c.beginPath();
        c.arc(s / 2, s / 2, 6, 0, 7);
        c.fill();
        c.fillStyle = '#111';
        c.beginPath();
        c.arc(s / 2, s / 2, 3, 0, 7);
        c.fill();
    },
    crown(c, s) {
        c.beginPath();
        c.moveTo(8, s - 12);
        c.lineTo(8, 16);
        c.lineTo(17, 26);
        c.lineTo(s / 2, 10);
        c.lineTo(s - 17, 26);
        c.lineTo(s - 8, 16);
        c.lineTo(s - 8, s - 12);
        c.closePath();
        const g = c.createLinearGradient(0, 10, 0, s);
        g.addColorStop(0, '#fff2a8');
        g.addColorStop(1, '#c9921a');
        fillStroke(c, g, '#7a5408', 1.5);
        c.fillStyle = '#d23c32';
        c.beginPath();
        c.arc(s / 2, s - 19, 3.5, 0, 7);
        c.fill();
    },
    bell(c, s) {
        c.beginPath();
        c.moveTo(s / 2 - 13, s - 12);
        c.quadraticCurveTo(s / 2 - 12, 10, s / 2, 10);
        c.quadraticCurveTo(s / 2 + 12, 10, s / 2 + 13, s - 12);
        c.closePath();
        fillStroke(c, '#e0b23a', '#7a5408', 1.5);
        c.fillStyle = '#7a5408';
        c.beginPath();
        c.arc(s / 2, s - 9, 3.5, 0, 7);
        c.fill();
    },
    out(c, s) {
        c.strokeStyle = '#f3efe4';
        c.lineWidth = 4;
        c.beginPath();
        c.moveTo(10, s / 2);
        c.lineTo(s - 12, s / 2);
        c.moveTo(s - 22, s / 2 - 10);
        c.lineTo(s - 12, s / 2);
        c.lineTo(s - 22, s / 2 + 10);
        c.stroke();
    },
    stop(c, s) {
        c.beginPath();
        for (let i = 0; i < 8; i++) {
            const a = Math.PI / 8 + (i * Math.PI) / 4;
            c.lineTo(s / 2 + Math.cos(a) * 16, s / 2 + Math.sin(a) * 16);
        }
        c.closePath();
        fillStroke(c, '#c23a30', '#fff', 2);
    },
    del(c, s) {
        c.strokeStyle = '#ff6a5a';
        c.lineWidth = 5;
        c.beginPath();
        c.moveTo(12, 12);
        c.lineTo(s - 12, s - 12);
        c.moveTo(s - 12, 12);
        c.lineTo(12, s - 12);
        c.stroke();
    },
    amove(c, s) {
        glyphs.sword(c, s);
        c.strokeStyle = '#ffd84a';
        c.lineWidth = 2;
        c.beginPath();
        c.arc(s / 2, s / 2, 18, 0, 7);
        c.stroke();
    },
    eco(c, s) {
        glyphs.pick(c, s * 0.9);
        c.save();
        c.translate(10, 10);
        glyphs.axe(c, s * 0.7);
        c.restore();
    },
    mil(c, s) {
        glyphs.sword(c, s);
        c.save();
        c.scale(-1, 1);
        c.translate(-s, 0);
        glyphs.sword(c, s);
        c.restore();
    },
    back(c, s) {
        c.strokeStyle = '#f3efe4';
        c.lineWidth = 4;
        c.beginPath();
        c.moveTo(s - 12, s / 2);
        c.lineTo(12, s / 2);
        c.moveTo(22, s / 2 - 10);
        c.lineTo(12, s / 2);
        c.lineTo(22, s / 2 + 10);
        c.stroke();
    },
    hammer(c, s) {
        c.strokeStyle = '#8d6539';
        c.lineWidth = 4;
        c.beginPath();
        c.moveTo(12, s - 8);
        c.lineTo(s - 16, 16);
        c.stroke();
        rr(c, s - 26, 6, 18, 11, 2);
        fillStroke(c, '#9aa3ad');
    },
    masonry(c, s) {
        glyphs.stone_wall(c, s);
    },
    gear(c, s) {
        c.beginPath();
        for (let i = 0; i < 16; i++) {
            const r = i % 2 ? 12 : 17,
                a = (i * Math.PI) / 8;
            c.lineTo(s / 2 + Math.cos(a) * r, s / 2 + Math.sin(a) * r);
        }
        c.closePath();
        fillStroke(c, '#9aa3ad');
        c.fillStyle = '#4a3624';
        c.beginPath();
        c.arc(s / 2, s / 2, 5, 0, 7);
        c.fill();
    },
    food(c, s) {
        c.fillStyle = '#d64b3a';
        c.beginPath();
        c.arc(s / 2 - 4, s / 2 + 3, 9, 0, 7);
        c.arc(s / 2 + 5, s / 2 + 4, 8, 0, 7);
        c.fill();
        c.fillStyle = '#5aa83c';
        c.beginPath();
        c.ellipse(s / 2 + 2, s / 2 - 9, 6, 3, -0.6, 0, 7);
        c.fill();
        c.fillStyle = 'rgba(255,255,255,0.5)';
        c.beginPath();
        c.arc(s / 2 - 7, s / 2, 2.5, 0, 7);
        c.fill();
    },
    wood(c, s) {
        for (const y of [s / 2 + 6, s / 2 - 2, s / 2 - 10]) {
            const o = y < s / 2 - 5 ? 5 : 0;
            rr(c, 8 + o, y - 4, s - 16 - o * 2, 9, 4.5);
            fillStroke(c, '#a06a35');
            c.fillStyle = '#ebc48e';
            c.beginPath();
            c.ellipse(s - 10 - o, y + 0.5, 3, 4, 0, 0, 7);
            c.fill();
        }
    },
    goldres(c) {
        for (const [x, y, r] of [
            [18, 28, 9],
            [30, 30, 8],
            [24, 19, 8],
        ]) {
            const g = c.createRadialGradient(x - 3, y - 3, 1, x, y, r);
            g.addColorStop(0, '#fff6c8');
            g.addColorStop(1, '#d9a41a');
            c.fillStyle = g;
            c.beginPath();
            c.arc(x, y, r, 0, 7);
            c.fill();
        }
    },
    stoneres(c) {
        for (const [x, y, r] of [
            [18, 28, 9],
            [31, 29, 8],
            [24, 18, 8],
        ]) {
            const g = c.createRadialGradient(x - 3, y - 3, 1, x, y, r);
            g.addColorStop(0, '#eef0f2');
            g.addColorStop(1, '#8b9096');
            c.fillStyle = g;
            c.beginPath();
            c.arc(x, y, r, 0, 7);
            c.fill();
        }
    },
    pop(c, s) {
        c.fillStyle = '#f3e3c3';
        c.beginPath();
        c.arc(s / 2, 15, 7, 0, 7);
        c.fill();
        c.beginPath();
        c.ellipse(s / 2, s - 12, 13, 11, 0, Math.PI, 0);
        c.fill();
    },
    anchor(c, s) {
        c.strokeStyle = '#e8e2d0';
        c.lineWidth = 3.5;
        c.lineCap = 'round';
        c.beginPath();
        c.arc(s / 2, 12, 4, 0, 7);
        c.moveTo(s / 2, 16);
        c.lineTo(s / 2, s - 10);
        c.moveTo(s / 2 - 8, 20);
        c.lineTo(s / 2 + 8, 20);
        c.moveTo(s / 2 - 13, s - 18);
        c.quadraticCurveTo(s / 2 - 10, s - 8, s / 2, s - 10);
        c.quadraticCurveTo(s / 2 + 10, s - 8, s / 2 + 13, s - 18);
        c.stroke();
        c.lineCap = 'butt';
    },
    unload(c, s) {
        c.fillStyle = '#8d6539';
        c.beginPath();
        c.moveTo(6, s / 2 + 4);
        c.lineTo(s - 6, s / 2 + 4);
        c.lineTo(s - 12, s - 8);
        c.lineTo(12, s - 8);
        c.closePath();
        c.fill();
        c.fillStyle = '#7dff7a';
        c.beginPath();
        c.moveTo(s / 2, 6);
        c.lineTo(s / 2 + 9, 16);
        c.lineTo(s / 2 + 3, 16);
        c.lineTo(s / 2 + 3, s / 2);
        c.lineTo(s / 2 - 3, s / 2);
        c.lineTo(s / 2 - 3, 16);
        c.lineTo(s / 2 - 9, 16);
        c.closePath();
        c.fill();
    },
    relic(c, s) {
        rr(c, s / 2 - 11, s / 2 - 13, 22, 26, 4);
        fillStroke(c, '#e9c45a', '#7a5408', 1.5);
        c.fillStyle = '#b8323a';
        c.beginPath();
        c.arc(s / 2, s / 2, 5, 0, 7);
        c.fill();
        c.fillStyle = '#fff6c8';
        c.fillRect(s / 2 - 8, s / 2 - 10, 3, 3);
        c.fillRect(s / 2 + 5, s / 2 + 7, 3, 3);
    },
    buy(c, s) {
        glyphs.goldres(c, s);
        c.fillStyle = '#7dff7a';
        c.font = '900 22px sans-serif';
        c.fillText('+', 2, 20);
    },
    sell(c, s) {
        glyphs.goldres(c, s);
        c.fillStyle = '#ff7a68';
        c.font = '900 24px sans-serif';
        c.fillText('-', 4, 20);
    },
    aggressive(c, s) {
        glyphs.sword(c, s);
        c.fillStyle = '#ff6a4a';
        c.beginPath();
        c.moveTo(s - 14, 6);
        c.lineTo(s - 6, 14);
        c.lineTo(s - 14, 22);
        c.closePath();
        c.fill();
    },
    defensive(c, s) {
        glyphs.shield(c, s);
        c.save();
        c.translate(s * 0.2, s * 0.2);
        c.scale(0.6, 0.6);
        glyphs.sword(c, s);
        c.restore();
    },
    stand(c, s) {
        glyphs.shield(c, s);
        c.fillStyle = '#4a3624';
        c.fillRect(s / 2 - 9, s - 10, 18, 4);
        c.fillRect(s / 2 - 2, s / 2 - 6, 4, 14);
    },
    patrol(c, s) {
        c.strokeStyle = '#ffd84a';
        c.lineWidth = 3.5;
        c.setLineDash([5, 4]);
        c.beginPath();
        c.moveTo(10, s - 14);
        c.lineTo(s - 10, 14);
        c.stroke();
        c.setLineDash([]);
        for (const [x, y] of [
            [10, s - 14],
            [s - 10, 14],
        ]) {
            c.beginPath();
            c.arc(x, y, 5, 0, 7);
            fillStroke(c, '#f3efe4');
        }
    },
    ballistics(c, s) {
        c.strokeStyle = 'rgba(255,255,255,0.6)';
        c.lineWidth = 2;
        c.setLineDash([3, 3]);
        c.beginPath();
        c.moveTo(8, s - 10);
        c.quadraticCurveTo(s / 2, 0, s - 12, s / 2 + 2);
        c.stroke();
        c.setLineDash([]);
        c.strokeStyle = '#ff6a4a';
        c.lineWidth = 2.5;
        c.beginPath();
        c.arc(s - 12, s / 2 + 2, 7, 0, 7);
        c.moveTo(s - 21, s / 2 + 2);
        c.lineTo(s - 3, s / 2 + 2);
        c.moveTo(s - 12, s / 2 - 7);
        c.lineTo(s - 12, s / 2 + 11);
        c.stroke();
    },
    holes(c, s) {
        glyphs.stone_wall(c, s);
        c.fillStyle = '#1e1812';
        for (const x of [14, s / 2, s - 14]) {
            c.fillRect(x - 2.5, 26, 5, 8);
        }
        c.strokeStyle = '#c0c6cc';
        c.lineWidth = 2;
        c.beginPath();
        c.moveTo(s / 2, 36);
        c.lineTo(s / 2, s - 4);
        c.stroke();
    },
    crane(c, s) {
        c.strokeStyle = '#8d6539';
        c.lineWidth = 3;
        c.beginPath();
        c.moveTo(12, s - 6);
        c.lineTo(20, 8);
        c.lineTo(s - 8, 12);
        c.stroke();
        c.beginPath();
        c.arc(16, s - 14, 8, 0, 7);
        c.lineWidth = 2.5;
        c.stroke();
        c.strokeStyle = '#d6d0c4';
        c.lineWidth = 1.2;
        c.beginPath();
        c.moveTo(s - 10, 12);
        c.lineTo(s - 10, s - 18);
        c.stroke();
        rr(c, s - 16, s - 18, 12, 10, 1);
        fillStroke(c, '#b8bcc2');
    },
    chem(c, s) {
        c.beginPath();
        c.moveTo(s / 2 - 4, 8);
        c.lineTo(s / 2 - 4, 20);
        c.lineTo(s / 2 - 14, s - 8);
        c.lineTo(s / 2 + 14, s - 8);
        c.lineTo(s / 2 + 4, 20);
        c.lineTo(s / 2 + 4, 8);
        c.closePath();
        fillStroke(c, 'rgba(220,235,240,0.5)');
        c.fillStyle = '#ff8a2a';
        c.beginPath();
        c.moveTo(s / 2 - 10, s - 16);
        c.lineTo(s / 2 + 10, s - 16);
        c.lineTo(s / 2 + 13, s - 9);
        c.lineTo(s / 2 - 13, s - 9);
        c.closePath();
        c.fill();
        c.fillStyle = '#ffd84a';
        for (const [x, y] of [
            [s / 2 - 2, 26],
            [s / 2 + 4, 18],
            [s / 2 - 5, 12],
        ]) {
            c.beginPath();
            c.arc(x, y, 2.2, 0, 7);
            c.fill();
        }
    },
    save(c, s) {
        rr(c, 8, 8, s - 16, s - 16, 3);
        fillStroke(c, '#3a5a8a');
        c.fillStyle = '#e8e2d0';
        c.fillRect(14, 8, s - 28, 12);
        c.fillStyle = '#3a5a8a';
        c.fillRect(s - 22, 10, 4, 8);
        c.fillStyle = '#f3efe4';
        c.fillRect(13, s - 20, s - 26, 10);
    },
    conscription(c, s) {
        glyphs.crown(c, s * 0.8);
        c.save();
        c.translate(12, 10);
        glyphs.sword(c, s * 0.7);
        c.restore();
    },
};

export const TECH_GLYPH: Record<string, string> = {
    feudal: 'crown',
    castle: 'crown',
    imperial: 'crown',
    loom: 'loom',
    wheelbarrow: 'wheel',
    hand_cart: 'wheel',
    town_watch: 'watch',
    horse_collar: 'collar',
    heavy_plow: 'plow',
    double_bit_axe: 'axe',
    bow_saw: 'axe',
    gold_mining: 'gold',
    stone_mining: 'stone',
    forging: 'sword',
    iron_casting: 'sword',
    fletching: 'arrow',
    bodkin_arrow: 'arrow',
    scale_mail: 'shield',
    scale_barding: 'barding',
    padded_armor: 'padded',
    man_at_arms: 'sword',
    long_swordsman: 'sword',
    champion: 'sword',
    pikeman: 'arrow',
    crossbowman: 'arrow',
    arbalest: 'arrow',
    light_cavalry: 'barding',
    cavalier: 'barding',
    masonry: 'masonry',
    conscription: 'conscription',
    two_handed: 'sword',
    halberdier: 'arrow',
    elite_skirmisher: 'arrow',
    heavy_cav_archer: 'barding',
    hussar: 'barding',
    architecture: 'masonry',
    ballistics: 'ballistics',
    murder_holes: 'holes',
    treadmill_crane: 'crane',
    chemistry: 'chem',
    gillnets: 'anchor',
    careening: 'anchor',
    war_galley: 'anchor',
    supplies: 'sword',
    town_patrol: 'watch',
    caravan: 'wheel',
    guilds: 'gold',
    coinage: 'gold',
    banking: 'gold',
};

export function glyphIcon(name: string, bg: string | null = '#3a2a1c') {
    return icon('g' + name + bg, (c, s) => {
        if (bg) {
            const g = c.createRadialGradient(s / 2, s / 2, 4, s / 2, s / 2, s / 1.4);
            g.addColorStop(0, shade(bg, 0.25));
            g.addColorStop(1, bg);
            c.fillStyle = g;
            c.fillRect(0, 0, s, s);
        }
        glyphs[name](c, s);
    });
}
