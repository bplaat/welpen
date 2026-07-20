/*
 * Copyright (c) 2026 Bastiaan van der Plaat
 *
 * SPDX-License-Identifier: MIT
 */

import * as THREE from 'three';
import type { CharacterController } from './character.ts';
import { CollisionWorld } from './collision.ts';
import { buildObjectGroup } from './renderer.ts';
import type { GunConfig, ObjectDef, ObjectInstance } from './types.ts';

const _dummyInstance: ObjectInstance = {
    id: '__held__',
    defId: '',
    position: [0, 0, 0],
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
};

export class HoldableManager {
    private readonly defs: Map<string, ObjectDef>;
    private heldDef: ObjectDef | null = null;
    private heldGroup: THREE.Group | null = null;
    private handBone: THREE.Object3D | null = null;
    private cooldownRemaining = 0;
    private readonly _bonePosition = new THREE.Vector3();
    private readonly _offset = new THREE.Vector3();
    private readonly _rotation = new THREE.Quaternion();
    private readonly _euler = new THREE.Euler();
    private readonly _aimDirection = new THREE.Vector3();
    private readonly _aimUp = new THREE.Vector3();
    private readonly _aimSide = new THREE.Vector3();
    private readonly _aimBasis = new THREE.Matrix4();

    constructor(
        private readonly scene: THREE.Scene,
        private readonly character: CharacterController,
        private readonly camera: THREE.PerspectiveCamera,
        objectDefs: ObjectDef[],
    ) {
        this.defs = new Map(objectDefs.map((def) => [def.id, def]));
    }

    get heldDefId(): string | null {
        return this.heldDef?.id ?? null;
    }

    get isHoldingGun(): boolean {
        return this.heldDef?.holdable?.type === 'gun';
    }

    equip(defId: string): boolean {
        const def = this.defs.get(defId);
        if (!def?.holdable) return false;
        this.clear();
        _dummyInstance.defId = def.id;
        const group = buildObjectGroup(def, _dummyInstance);
        group.name = `held:${def.id}`;
        group.position.set(0, 0, 0);
        group.rotation.set(0, 0, 0);
        group.scale.set(1, 1, 1);
        this.scene.add(group);
        this.heldDef = def;
        this.heldGroup = group;
        this.handBone = this.character.group.getObjectByName(def.holdable.bone) ?? null;
        if (!this.handBone) console.warn(`Holdable bone not found: ${def.holdable.bone}`);
        this.update(0);
        return true;
    }

    clear(): void {
        if (this.heldGroup) this.scene.remove(this.heldGroup);
        this.heldGroup = null;
        this.heldDef = null;
        this.handBone = null;
        this.cooldownRemaining = 0;
    }

    update(delta: number): void {
        this.cooldownRemaining = Math.max(0, this.cooldownRemaining - delta);
        const item = this.heldDef?.holdable;
        if (!item || !this.heldGroup || !this.handBone) return;
        this.handBone.getWorldPosition(this._bonePosition);
        this.camera.getWorldDirection(this._aimDirection).normalize();
        this._aimSide.crossVectors(this._aimDirection, THREE.Object3D.DEFAULT_UP);
        if (this._aimSide.lengthSq() < 1e-6) this._aimSide.set(1, 0, 0);
        else this._aimSide.normalize();
        this._aimUp.crossVectors(this._aimSide, this._aimDirection).normalize();
        this._aimBasis.makeBasis(this._aimDirection, this._aimUp, this._aimSide);
        this.heldGroup.quaternion.setFromRotationMatrix(this._aimBasis);
        this._euler.set(item.rotation[0], item.rotation[1], item.rotation[2]);
        this._rotation.setFromEuler(this._euler);
        this.heldGroup.quaternion.multiply(this._rotation);
        this._offset.fromArray(item.position).applyQuaternion(this.heldGroup.quaternion);
        this.heldGroup.position.copy(this._bonePosition).add(this._offset);
        this.heldGroup.scale.fromArray(item.scale);
        this.heldGroup.updateWorldMatrix(true, true);
    }

    tryFire(camera: THREE.PerspectiveCamera, projectiles: ProjectileManager): boolean {
        const item = this.heldDef?.holdable;
        if (!item || !this.heldGroup || this.cooldownRemaining > 0) return false;
        const origin = new THREE.Vector3().fromArray(item.muzzlePosition);
        this.heldGroup.localToWorld(origin);
        const direction = new THREE.Vector3();
        camera.getWorldDirection(direction).normalize();
        projectiles.spawn(origin, direction, item.gun);
        this.cooldownRemaining = item.gun.cooldown;
        return true;
    }
}

interface Projectile {
    mesh: THREE.Mesh;
    velocity: THREE.Vector3;
    previousPosition: THREE.Vector3;
    age: number;
    config: GunConfig;
}

export class ProjectileManager {
    private readonly projectiles: Projectile[] = [];
    private readonly material = new THREE.MeshLambertMaterial({ color: 0x050505 });
    private readonly _up = new THREE.Vector3(0, 1, 0);

    constructor(
        private readonly scene: THREE.Scene,
        private readonly collisionWorld: CollisionWorld,
    ) {}

    spawn(origin: THREE.Vector3, direction: THREE.Vector3, config: GunConfig): void {
        const geometry = new THREE.CapsuleGeometry(
            config.projectileRadius,
            config.projectileLength,
            4,
            8,
        );
        const mesh = new THREE.Mesh(geometry, this.material);
        mesh.position.copy(origin);
        mesh.quaternion.setFromUnitVectors(this._up, direction);
        mesh.castShadow = true;
        this.scene.add(mesh);
        this.projectiles.push({
            mesh,
            velocity: direction.clone().multiplyScalar(config.projectileSpeed),
            previousPosition: origin.clone(),
            age: 0,
            config,
        });
    }

    update(delta: number): void {
        for (let i = this.projectiles.length - 1; i >= 0; i--) {
            const projectile = this.projectiles[i]!;
            projectile.age += delta;
            projectile.previousPosition.copy(projectile.mesh.position);
            projectile.mesh.position.addScaledVector(projectile.velocity, delta);
            const hit = this.collisionWorld.sweepSphere(
                projectile.previousPosition,
                projectile.mesh.position,
                projectile.config.projectileRadius,
            );
            if (hit || projectile.age >= projectile.config.projectileLifetime) {
                this.scene.remove(projectile.mesh);
                projectile.mesh.geometry.dispose();
                this.projectiles.splice(i, 1);
            }
        }
    }
}
