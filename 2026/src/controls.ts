/*
 * Copyright (c) 2026 Bastiaan van der Plaat
 *
 * SPDX-License-Identifier: MIT
 */

import * as THREE from 'three';
import { getTerrainY } from './renderer.ts';
import type { CharacterController } from './character.ts';
import type { Terrain, ObjectInstance, ObjectDef } from './types.ts';

const WALK_SPEED = 6;
const RUN_SPEED = 10;
const MOUSE_SENSITIVITY = 0.002;
const TOUCH_LOOK_SENSITIVITY = 0.003;
const PITCH_MIN = -0.4;
const PITCH_MAX = 0.8;
const PLAYER_HEIGHT = 1.1;
const PLAYER_RADIUS = 0.4;
const GRAVITY = -22;
const JUMP_VELOCITY = 9;
const CAMERA_DISTANCE = 3.5;
const CAMERA_HEIGHT_OFFSET = 1;
const TURN_SPEED = 12;
const LS_KEY = 'wildwest_tps';
const STEP_UP_MAX = 0.7;
const SKIN_WIDTH = 0.02;
const COLLISION_CHECK_RADIUS = 20;
const MAX_RESOLVE_ITER = 4;

type BoxShape = {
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
    cx: number;
    cy: number;
    cz: number;
    r: number;
    broadR: number;
};

function shortestAngleDelta(from: number, to: number): number {
    return Math.atan2(Math.sin(to - from), Math.cos(to - from));
}

export class ThirdPersonControls {
    private camera: THREE.PerspectiveCamera;
    private domElement: HTMLElement;
    private terrain: Terrain;
    private character: CharacterController;
    private objects: ObjectInstance[];
    private objectDefs: Map<string, ObjectDef>;
    private locked = false;
    private keys = new Set<string>();
    private yaw = 0;
    private pitch = 0.3;
    private verticalVel = 0;
    private grounded = true;
    private jumping = false;
    private prevVerticalVel = 0;
    private playerPos = new THREE.Vector3(0, 0, 20);
    private readonly defaultPos: THREE.Vector3;
    private facingYaw = 0;
    private targetFacingYaw = 0;
    private smoothedY = 0; // visual-only Y that follows playerPos.y smoothly
    private saveTimer = 0;

    // Touch input state
    private touchActive = false;
    private touchMoveX = 0;
    private touchMoveY = 0;
    private touchLookDX = 0;
    private touchLookDY = 0;

    // Scratch vectors to avoid per-frame allocations
    private readonly _fwd = new THREE.Vector3();
    private readonly _right = new THREE.Vector3();
    private readonly _move = new THREE.Vector3();
    private readonly _instQuat = new THREE.Quaternion();
    private readonly _compQuat = new THREE.Quaternion();
    private readonly _euler = new THREE.Euler();
    private readonly _localOfs = new THREE.Vector3();
    private readonly collisionBoxes: BoxShape[] = [];
    private readonly collisionSpheres: SphereShape[] = [];

    constructor(
        camera: THREE.PerspectiveCamera,
        domElement: HTMLElement,
        terrain: Terrain,
        character: CharacterController,
        map: { objects: ObjectInstance[]; objectDefs: ObjectDef[] },
        spawnPos?: [number, number, number],
    ) {
        this.camera = camera;
        this.domElement = domElement;
        this.terrain = terrain;
        this.character = character;
        this.objects = map.objects;
        this.objectDefs = new Map(map.objectDefs.map((d) => [d.id, d]));
        this.buildCollisionCache();
        this.defaultPos = spawnPos ? new THREE.Vector3(spawnPos[0], 0, spawnPos[2]) : new THREE.Vector3(0, 0, 20);
        this.loadFromStorage();
        const terrainBasedY = getTerrainY(this.terrain, this.playerPos.x, this.playerPos.z) + PLAYER_HEIGHT;
        if (this.playerPos.y < terrainBasedY) this.playerPos.y = terrainBasedY;
        this.smoothedY = this.playerPos.y;
        this.facingYaw = this.yaw;
        this.targetFacingYaw = this.yaw;
        this.bindEvents();
        this.character.onJumpFinished = () => {
            this.jumping = false;
        };
        this.updateCamera();
    }

    private loadFromStorage(): void {
        try {
            const raw = localStorage.getItem(LS_KEY);
            if (raw) {
                const s = JSON.parse(raw) as { x: number; y?: number; z: number; yaw: number; pitch: number };
                this.playerPos.x = s.x;
                if (s.y !== undefined) this.playerPos.y = s.y;
                this.playerPos.z = s.z;
                this.yaw = s.yaw;
                this.pitch = s.pitch;
                return;
            }
        } catch {
            /* ignore */
        }
        this.playerPos.x = this.defaultPos.x;
        this.playerPos.z = this.defaultPos.z;
    }

    private saveToStorage(): void {
        localStorage.setItem(
            LS_KEY,
            JSON.stringify({
                x: this.playerPos.x,
                y: this.playerPos.y,
                z: this.playerPos.z,
                yaw: this.yaw,
                pitch: this.pitch,
            }),
        );
    }

    private buildCollisionCache(): void {
        for (const inst of this.objects) {
            const def = this.objectDefs.get(inst.defId);
            if (!def) continue;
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
                    this._localOfs.x *= sx;
                    this._localOfs.y *= sy;
                    this._localOfs.z *= sz;
                    this._localOfs.applyQuaternion(this._instQuat);
                    const hx = Math.sqrt(this._localOfs.x * this._localOfs.x + this._localOfs.z * this._localOfs.z);
                    const axX = hx > 1e-6 ? this._localOfs.x / hx : 1;
                    const axZ = hx > 1e-6 ? this._localOfs.z / hx : 0;

                    this._localOfs.set(0, 0, comp.size[2] / 2).applyQuaternion(this._compQuat);
                    this._localOfs.x *= sx;
                    this._localOfs.y *= sy;
                    this._localOfs.z *= sz;
                    this._localOfs.applyQuaternion(this._instQuat);
                    const hz = Math.sqrt(this._localOfs.x * this._localOfs.x + this._localOfs.z * this._localOfs.z);
                    const azX = hz > 1e-6 ? this._localOfs.x / hz : 0;
                    const azZ = hz > 1e-6 ? this._localOfs.z / hz : 1;

                    this.collisionBoxes.push({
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
                        broadR: Math.sqrt(hx * hx + hz * hz),
                    });
                } else if (comp.type === 'collision-sphere') {
                    const r = comp.radius * Math.max(sx, sy, sz);
                    this.collisionSpheres.push({ cx: wx, cy: wy, cz: wz, r, broadR: r });
                } else {
                    this._localOfs.set(0, comp.height * sy, 0).applyQuaternion(this._instQuat);
                    const r = comp.radius * Math.max(sx, sz);
                    this.collisionSpheres.push({ cx: wx, cy: wy, cz: wz, r, broadR: r });
                    this.collisionSpheres.push({
                        cx: wx + this._localOfs.x,
                        cy: wy + this._localOfs.y,
                        cz: wz + this._localOfs.z,
                        r,
                        broadR: r,
                    });
                }
            }
        }
    }

    private bindEvents(): void {
        this.domElement.addEventListener('click', () => {
            this.domElement.requestPointerLock();
        });
        document.addEventListener('pointerlockchange', () => {
            this.locked = document.pointerLockElement === this.domElement;
        });
        document.addEventListener('mousemove', (e: MouseEvent) => {
            if (!this.locked) return;
            this.yaw -= e.movementX * MOUSE_SENSITIVITY;
            this.pitch -= e.movementY * MOUSE_SENSITIVITY;
            this.pitch = Math.max(PITCH_MIN, Math.min(PITCH_MAX, this.pitch));
        });
        document.addEventListener('keydown', (e: KeyboardEvent) => {
            this.keys.add(e.code);
            if (e.code === 'Space' && this.grounded && this.isLocked()) {
                this.doJump();
            }
        });
        document.addEventListener('keyup', (e: KeyboardEvent) => {
            this.keys.delete(e.code);
        });
        window.addEventListener('beforeunload', () => this.saveToStorage());
    }

    private doJump(): void {
        this.verticalVel = JUMP_VELOCITY;
        this.grounded = false;
        this.jumping = true;
        this.character.setState('jump', (JUMP_VELOCITY / Math.abs(GRAVITY)) * 1.25);
    }

    private updateCamera(): void {
        const feetY = this.smoothedY - PLAYER_HEIGHT;
        const pivotY = this.smoothedY + CAMERA_HEIGHT_OFFSET;
        const camX = this.playerPos.x + Math.sin(this.yaw) * CAMERA_DISTANCE * Math.cos(this.pitch);
        const camY = pivotY + Math.sin(this.pitch) * CAMERA_DISTANCE;
        const camZ = this.playerPos.z + Math.cos(this.yaw) * CAMERA_DISTANCE * Math.cos(this.pitch);
        this.camera.position.set(camX, camY, camZ);
        this.camera.lookAt(this.playerPos.x, pivotY, this.playerPos.z);
        this.character.group.position.set(this.playerPos.x, feetY, this.playerPos.z);
        this.character.group.rotation.y = this.facingYaw;
        const groundY = getTerrainY(this.terrain, this.playerPos.x, this.playerPos.z);
        if (feetY < groundY) this.character.group.position.y = groundY;
    }

    // --- Public touch API ---

    activateTouch(): void {
        this.touchActive = true;
    }

    setTouchMove(x: number, y: number): void {
        this.touchMoveX = x;
        this.touchMoveY = y;
    }

    addLookDelta(dx: number, dy: number): void {
        this.touchLookDX += dx;
        this.touchLookDY += dy;
    }

    triggerJump(): void {
        if (this.grounded) this.doJump();
    }

    isLocked(): boolean {
        return this.locked || this.touchActive;
    }

    // ---

    update(delta: number): void {
        if (!this.locked && !this.touchActive) {
            this.character.update(delta);
            this.updateCamera();
            return;
        }

        // Apply accumulated touch look delta
        if (this.touchLookDX !== 0 || this.touchLookDY !== 0) {
            this.yaw -= this.touchLookDX * TOUCH_LOOK_SENSITIVITY;
            this.pitch -= this.touchLookDY * TOUCH_LOOK_SENSITIVITY;
            this.pitch = Math.max(PITCH_MIN, Math.min(PITCH_MAX, this.pitch));
            this.touchLookDX = 0;
            this.touchLookDY = 0;
        }

        // Combine keyboard + joystick input
        let fwd = this.touchMoveY;
        let strafe = this.touchMoveX;
        if (this.keys.has('KeyW')) fwd = Math.min(1, fwd + 1);
        if (this.keys.has('KeyS')) fwd = Math.max(-1, fwd - 1);
        if (this.keys.has('KeyA')) strafe = Math.max(-1, strafe - 1);
        if (this.keys.has('KeyD')) strafe = Math.min(1, strafe + 1);

        const inputLenSq = fwd * fwd + strafe * strafe;
        const moving = inputLenSq > 0.0001;

        // Auto-sprint when joystick is pushed past 75% or shift held
        const touchMag = Math.sqrt(this.touchMoveX * this.touchMoveX + this.touchMoveY * this.touchMoveY);
        const boost = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight') || touchMag > 0.75;

        if (moving) {
            const inputLen = Math.sqrt(inputLenSq);
            const speed = (boost ? RUN_SPEED : WALK_SPEED) * delta;

            this._fwd.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
            this._right.set(Math.cos(this.yaw), 0, -Math.sin(this.yaw));

            this._move.set(0, 0, 0);
            this._move.addScaledVector(this._fwd, fwd / inputLen);
            this._move.addScaledVector(this._right, strafe / inputLen);

            if (this._move.lengthSq() > 0) {
                this._move.normalize();
                this.playerPos.x += this._move.x * speed;
                this.playerPos.z += this._move.z * speed;
                this.targetFacingYaw = Math.atan2(this._move.x, this._move.z);
            }

            const halfW = ((this.terrain.width - 1) * this.terrain.cellSize) / 2;
            const halfD = ((this.terrain.depth - 1) * this.terrain.cellSize) / 2;
            this.playerPos.x = Math.max(-halfW, Math.min(halfW, this.playerPos.x));
            this.playerPos.z = Math.max(-halfD, Math.min(halfD, this.playerPos.z));

            if (!this.jumping) this.character.setState(boost ? 'run' : 'walk');
        } else {
            if (!this.jumping) this.character.setState('idle');
        }

        this.prevVerticalVel = this.verticalVel;
        this.verticalVel += GRAVITY * delta;
        this.playerPos.y += this.verticalVel * delta;

        if (this.jumping && this.prevVerticalVel > 0 && this.verticalVel <= 0) {
            this.character.reverseJump();
        }

        this.facingYaw += shortestAngleDelta(this.facingYaw, this.targetFacingYaw) * Math.min(1, TURN_SPEED * delta);

        const terrainY = getTerrainY(this.terrain, this.playerPos.x, this.playerPos.z);
        this.resolveCollisions(terrainY);

        // Smooth visual Y to avoid camera snaps on step-up and terrain changes
        const yDiff = this.playerPos.y - this.smoothedY;
        const smoothK = yDiff > 0 ? 10 : 18;
        this.smoothedY += yDiff * (1 - Math.exp(-smoothK * delta));

        this.character.update(delta);
        this.updateCamera();
        this.saveTimer += delta;
        if (this.saveTimer >= 5) {
            this.saveToStorage();
            this.saveTimer = 0;
        }
    }

    private resolveCollisions(terrainGroundY: number): void {
        const px = this.playerPos.x;
        const pz = this.playerPos.z;
        const r2 = COLLISION_CHECK_RADIUS * COLLISION_CHECK_RADIUS;

        let overrideGroundY = terrainGroundY;
        const feetY = () => this.playerPos.y - PLAYER_HEIGHT;
        const headY = () => this.playerPos.y;

        for (let iter = 0; iter < MAX_RESOLVE_ITER; iter++) {
            // Accumulate all XZ pushes before applying so opposing boxes cancel instead of oscillating
            let pushX = 0;
            let pushZ = 0;

            for (const box of this.collisionBoxes) {
                const broadX = px - box.cx;
                const broadZ = pz - box.cz;
                const broadLimit = COLLISION_CHECK_RADIUS + box.broadR;
                if (broadX * broadX + broadZ * broadZ > Math.max(r2, broadLimit * broadLimit)) continue;

                // Project player offset onto the true box local X and Z axes
                const relX = this.playerPos.x - box.cx;
                const relZ = this.playerPos.z - box.cz;
                const localX = box.axX * relX + box.axZ * relZ;
                const localZ = box.azX * relX + box.azZ * relZ;

                const overlapX = PLAYER_RADIUS + box.hx - Math.abs(localX);
                const overlapZ = PLAYER_RADIUS + box.hz - Math.abs(localZ);
                if (overlapX <= 0 || overlapZ <= 0) continue;

                const boxTop = box.cy + box.hy;
                const boxBottom = box.cy - box.hy;

                // Case A: player feet on or above box top - treat as ground
                if (feetY() >= boxTop - SKIN_WIDTH) {
                    overrideGroundY = Math.max(overrideGroundY, boxTop);
                    continue;
                }

                // No vertical overlap: player is entirely below this box - skip Y interaction
                if (headY() <= boxBottom) continue;

                // Player is vertically overlapping the box (feetY < boxTop, headY > boxBottom)

                // Case C: step-up - box top is within step-up range above feet
                if (boxTop <= feetY() + STEP_UP_MAX && this.verticalVel >= -2) {
                    this.playerPos.y = boxTop + PLAYER_HEIGHT + SKIN_WIDTH;
                    if (this.verticalVel < 0) this.verticalVel = 0;
                    this.grounded = true;
                    continue;
                }

                // Case B: head poked into box bottom while jumping - kill upward velocity only
                if (feetY() < boxBottom && this.verticalVel > 0) {
                    this.verticalVel = 0;
                    this.playerPos.y = boxBottom - SKIN_WIDTH;
                    continue;
                }

                // Case D: player deeply inside box - push along the axis of least overlap
                const signX = localX >= 0 ? 1 : -1;
                const signZ = localZ >= 0 ? 1 : -1;
                if (overlapX < overlapZ) {
                    pushX += box.axX * (overlapX * signX);
                    pushZ += box.axZ * (overlapX * signX);
                } else {
                    pushX += box.azX * (overlapZ * signZ);
                    pushZ += box.azZ * (overlapZ * signZ);
                }
            }

            for (const sph of this.collisionSpheres) {
                const broadX = px - sph.cx;
                const broadZ = pz - sph.cz;
                const broadLimit = COLLISION_CHECK_RADIUS + sph.broadR;
                if (broadX * broadX + broadZ * broadZ > Math.max(r2, broadLimit * broadLimit)) continue;

                const dx = this.playerPos.x - sph.cx;
                const dz = this.playerPos.z - sph.cz;
                const dist2D = Math.sqrt(dx * dx + dz * dz);
                const needed = sph.r + PLAYER_RADIUS;
                if (dist2D >= needed) continue;
                const dy = this.playerPos.y - sph.cy;
                if (Math.abs(dy) > sph.r + PLAYER_HEIGHT) continue;
                if (dist2D > 0.001) {
                    const norm = 1 / dist2D;
                    pushX += dx * norm * (needed - dist2D);
                    pushZ += dz * norm * (needed - dist2D);
                }
            }

            if (pushX === 0 && pushZ === 0) break;
            this.playerPos.x += pushX;
            this.playerPos.z += pushZ;
        }

        // Final ground constraint using max of terrain and any box surface we stand on
        const groundLevel = overrideGroundY + PLAYER_HEIGHT;
        if (this.playerPos.y <= groundLevel) {
            this.playerPos.y = groundLevel;
            if (this.verticalVel < 0) this.verticalVel = 0;
            this.grounded = true;
        } else if (this.grounded && this.playerPos.y > groundLevel + SKIN_WIDTH) {
            this.grounded = false;
        }
    }
}
