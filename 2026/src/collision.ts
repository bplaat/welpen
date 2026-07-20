/*
 * Copyright (c) 2026 Bastiaan van der Plaat
 *
 * SPDX-License-Identifier: MIT
 */

import * as THREE from 'three';
import { getTerrainY } from './renderer.ts';
import type { ObjectDef, ObjectInstance, Terrain } from './types.ts';

type BoxShape = {
    instanceId: string;
    cx: number;
    cy: number;
    cz: number;
    hy: number;
    hx: number;
    axX: number;
    axZ: number;
    hz: number;
    azX: number;
    azZ: number;
    broadR: number;
};

type SphereShape = {
    instanceId: string;
    cx: number;
    cy: number;
    cz: number;
    r: number;
    broadR: number;
};

export interface PlayerCollisionConfig {
    height: number;
    radius: number;
    stepUpMax: number;
    skinWidth: number;
    checkRadius: number;
    maxResolveIterations: number;
}

export interface PlayerCollisionState {
    verticalVelocity: number;
    grounded: boolean;
}

export class CollisionWorld {
    private readonly boxes: BoxShape[] = [];
    private readonly spheres: SphereShape[] = [];
    private readonly defs: Map<string, ObjectDef>;
    private readonly _instQuat = new THREE.Quaternion();
    private readonly _compQuat = new THREE.Quaternion();
    private readonly _euler = new THREE.Euler();
    private readonly _localOfs = new THREE.Vector3();

    constructor(
        private readonly terrain: Terrain,
        objects: ObjectInstance[],
        objectDefs: ObjectDef[],
    ) {
        this.defs = new Map(objectDefs.map((d) => [d.id, d]));
        for (const instance of objects) {
            const def = this.defs.get(instance.defId);
            if (def) this.addInstance(instance, def);
        }
    }

    updateInstance(instance: ObjectInstance): void {
        const def = this.defs.get(instance.defId);
        if (!def) return;
        this.removeInstance(instance.id);
        this.addInstance(instance, def);
    }

    addInstance(inst: ObjectInstance, def: ObjectDef): void {
        const sx = inst.scale?.[0] ?? 1;
        const sy = inst.scale?.[1] ?? 1;
        const sz = inst.scale?.[2] ?? 1;
        this._euler.set(inst.rotation?.[0] ?? 0, inst.rotation?.[1] ?? 0, inst.rotation?.[2] ?? 0);
        this._instQuat.setFromEuler(this._euler);

        for (const comp of def.components) {
            if (
                comp.type !== 'collision-box' &&
                comp.type !== 'collision-sphere' &&
                comp.type !== 'collision-capsule'
            ) {
                continue;
            }
            this._localOfs.set(comp.position[0] * sx, comp.position[1] * sy, comp.position[2] * sz);
            this._localOfs.applyQuaternion(this._instQuat);
            const wx = inst.position[0] + this._localOfs.x;
            const wy = inst.position[1] + this._localOfs.y;
            const wz = inst.position[2] + this._localOfs.z;

            if (comp.type === 'collision-box') {
                this._euler.set(comp.rotation[0], comp.rotation[1], comp.rotation[2]);
                this._compQuat.setFromEuler(this._euler);
                this._localOfs.set(comp.size[0] / 2, 0, 0).applyQuaternion(this._compQuat);
                this._localOfs.set(
                    this._localOfs.x * sx,
                    this._localOfs.y * sy,
                    this._localOfs.z * sz,
                );
                this._localOfs.applyQuaternion(this._instQuat);
                const hx = Math.hypot(this._localOfs.x, this._localOfs.z);
                const axX = hx > 1e-6 ? this._localOfs.x / hx : 1;
                const axZ = hx > 1e-6 ? this._localOfs.z / hx : 0;
                this._localOfs.set(0, 0, comp.size[2] / 2).applyQuaternion(this._compQuat);
                this._localOfs.set(
                    this._localOfs.x * sx,
                    this._localOfs.y * sy,
                    this._localOfs.z * sz,
                );
                this._localOfs.applyQuaternion(this._instQuat);
                const hz = Math.hypot(this._localOfs.x, this._localOfs.z);
                const azX = hz > 1e-6 ? this._localOfs.x / hz : 0;
                const azZ = hz > 1e-6 ? this._localOfs.z / hz : 1;
                this.boxes.push({
                    instanceId: inst.id,
                    cx: wx,
                    cy: wy,
                    cz: wz,
                    hy: (comp.size[1] * sy) / 2,
                    hx,
                    axX,
                    axZ,
                    hz,
                    azX,
                    azZ,
                    broadR: Math.hypot(hx, hz),
                });
            } else if (comp.type === 'collision-sphere') {
                const r = comp.radius * Math.max(sx, sy, sz);
                this.spheres.push({ instanceId: inst.id, cx: wx, cy: wy, cz: wz, r, broadR: r });
            } else {
                this._localOfs.set(0, comp.height * sy, 0).applyQuaternion(this._instQuat);
                const r = comp.radius * Math.max(sx, sz);
                this.spheres.push({ instanceId: inst.id, cx: wx, cy: wy, cz: wz, r, broadR: r });
                this.spheres.push({
                    instanceId: inst.id,
                    cx: wx + this._localOfs.x,
                    cy: wy + this._localOfs.y,
                    cz: wz + this._localOfs.z,
                    r,
                    broadR: r,
                });
            }
        }
    }

    removeInstance(instanceId: string): void {
        for (let i = this.boxes.length - 1; i >= 0; i--) {
            if (this.boxes[i]!.instanceId === instanceId) this.boxes.splice(i, 1);
        }
        for (let i = this.spheres.length - 1; i >= 0; i--) {
            if (this.spheres[i]!.instanceId === instanceId) this.spheres.splice(i, 1);
        }
    }

    resolvePlayer(
        position: THREE.Vector3,
        terrainGroundY: number,
        state: PlayerCollisionState,
        config: PlayerCollisionConfig,
    ): PlayerCollisionState {
        const { height, radius, stepUpMax, skinWidth, checkRadius, maxResolveIterations } = config;
        const px = position.x;
        const pz = position.z;
        const r2 = checkRadius * checkRadius;
        let verticalVelocity = state.verticalVelocity;
        let grounded = state.grounded;
        let overrideGroundY = terrainGroundY;
        const feetY = () => position.y - height;
        const headY = () => position.y;

        for (let iter = 0; iter < maxResolveIterations; iter++) {
            let pushX = 0;
            let pushZ = 0;
            for (const box of this.boxes) {
                const broadX = px - box.cx;
                const broadZ = pz - box.cz;
                const broadLimit = checkRadius + box.broadR;
                if (broadX * broadX + broadZ * broadZ > Math.max(r2, broadLimit * broadLimit)) continue;
                const relX = position.x - box.cx;
                const relZ = position.z - box.cz;
                const localX = box.axX * relX + box.axZ * relZ;
                const localZ = box.azX * relX + box.azZ * relZ;
                const overlapX = radius + box.hx - Math.abs(localX);
                const overlapZ = radius + box.hz - Math.abs(localZ);
                if (overlapX <= 0 || overlapZ <= 0) continue;
                const boxTop = box.cy + box.hy;
                const boxBottom = box.cy - box.hy;
                if (feetY() >= boxTop - skinWidth) {
                    overrideGroundY = Math.max(overrideGroundY, boxTop);
                    continue;
                }
                if (headY() <= boxBottom) continue;
                if (boxTop <= feetY() + stepUpMax && verticalVelocity >= -2) {
                    position.y = boxTop + height + skinWidth;
                    if (verticalVelocity < 0) verticalVelocity = 0;
                    grounded = true;
                    continue;
                }
                if (feetY() < boxBottom && verticalVelocity > 0) {
                    verticalVelocity = 0;
                    position.y = boxBottom - skinWidth;
                    continue;
                }
                const signX = localX >= 0 ? 1 : -1;
                const signZ = localZ >= 0 ? 1 : -1;
                if (overlapX < overlapZ) {
                    pushX += box.axX * overlapX * signX;
                    pushZ += box.axZ * overlapX * signX;
                } else {
                    pushX += box.azX * overlapZ * signZ;
                    pushZ += box.azZ * overlapZ * signZ;
                }
            }
            for (const sph of this.spheres) {
                const broadX = px - sph.cx;
                const broadZ = pz - sph.cz;
                const broadLimit = checkRadius + sph.broadR;
                if (broadX * broadX + broadZ * broadZ > Math.max(r2, broadLimit * broadLimit)) continue;
                const dx = position.x - sph.cx;
                const dz = position.z - sph.cz;
                const dist2D = Math.hypot(dx, dz);
                const needed = sph.r + radius;
                if (dist2D >= needed || Math.abs(position.y - sph.cy) > sph.r + height) continue;
                if (dist2D > 0.001) {
                    pushX += (dx / dist2D) * (needed - dist2D);
                    pushZ += (dz / dist2D) * (needed - dist2D);
                }
            }
            if (pushX === 0 && pushZ === 0) break;
            position.x += pushX;
            position.z += pushZ;
        }
        const groundLevel = overrideGroundY + height;
        if (position.y <= groundLevel) {
            position.y = groundLevel;
            if (verticalVelocity < 0) verticalVelocity = 0;
            grounded = true;
        } else if (grounded && position.y > groundLevel + skinWidth) {
            grounded = false;
        }
        return { verticalVelocity, grounded };
    }

    sweepSphere(from: THREE.Vector3, to: THREE.Vector3, radius: number): boolean {
        for (const box of this.boxes) {
            const a = this.toBoxLocal(from, box);
            const b = this.toBoxLocal(to, box);
            if (segmentIntersectsAabb(a, b, box.hx + radius, box.hy + radius, box.hz + radius)) return true;
        }
        for (const sphere of this.spheres) {
            if (segmentPointDistanceSquared(from, to, sphere.cx, sphere.cy, sphere.cz) <= (sphere.r + radius) ** 2) {
                return true;
            }
        }
        const distance = from.distanceTo(to);
        const steps = Math.max(1, Math.ceil(distance / Math.max(radius, 0.1)));
        for (let i = 1; i <= steps; i++) {
            const t = i / steps;
            const x = THREE.MathUtils.lerp(from.x, to.x, t);
            const y = THREE.MathUtils.lerp(from.y, to.y, t);
            const z = THREE.MathUtils.lerp(from.z, to.z, t);
            if (y - radius <= getTerrainY(this.terrain, x, z)) return true;
        }
        const halfW = ((this.terrain.width - 1) * this.terrain.cellSize) / 2;
        const halfD = ((this.terrain.depth - 1) * this.terrain.cellSize) / 2;
        return Math.abs(to.x) > halfW || Math.abs(to.z) > halfD;
    }

    private toBoxLocal(point: THREE.Vector3, box: BoxShape): THREE.Vector3 {
        const relX = point.x - box.cx;
        const relZ = point.z - box.cz;
        return new THREE.Vector3(
            box.axX * relX + box.axZ * relZ,
            point.y - box.cy,
            box.azX * relX + box.azZ * relZ,
        );
    }
}

function segmentIntersectsAabb(a: THREE.Vector3, b: THREE.Vector3, hx: number, hy: number, hz: number): boolean {
    let tMin = 0;
    let tMax = 1;
    for (const [start, end, half] of [
        [a.x, b.x, hx],
        [a.y, b.y, hy],
        [a.z, b.z, hz],
    ] as const) {
        const delta = end - start;
        if (Math.abs(delta) < 1e-8) {
            if (start < -half || start > half) return false;
            continue;
        }
        const inv = 1 / delta;
        let near = (-half - start) * inv;
        let far = (half - start) * inv;
        if (near > far) [near, far] = [far, near];
        tMin = Math.max(tMin, near);
        tMax = Math.min(tMax, far);
        if (tMin > tMax) return false;
    }
    return true;
}

function segmentPointDistanceSquared(
    a: THREE.Vector3,
    b: THREE.Vector3,
    x: number,
    y: number,
    z: number,
): number {
    const abX = b.x - a.x;
    const abY = b.y - a.y;
    const abZ = b.z - a.z;
    const lengthSquared = abX * abX + abY * abY + abZ * abZ;
    const t = lengthSquared === 0
        ? 0
        : Math.max(0, Math.min(1, ((x - a.x) * abX + (y - a.y) * abY + (z - a.z) * abZ) / lengthSquared));
    const dx = a.x + abX * t - x;
    const dy = a.y + abY * t - y;
    const dz = a.z + abZ * t - z;
    return dx * dx + dy * dy + dz * dz;
}
