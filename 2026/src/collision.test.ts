/*
 * Copyright (c) 2026 Bastiaan van der Plaat
 *
 * SPDX-License-Identifier: MIT
 */

import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { CollisionWorld } from './collision.ts';
import type { ObjectDef, ObjectInstance, Terrain } from './types.ts';

function flatTerrain(): Terrain {
    return {
        width: 8,
        depth: 8,
        cellSize: 4,
        heights: new Array(64).fill(0) as number[],
        texture: '',
        repeatX: 1,
        repeatY: 1,
        layers: [],
        layerWeights: [],
        regionMap: new Array(64).fill(-1) as number[],
    };
}

function instance(id: string, defId: string, position: [number, number, number]): ObjectInstance {
    return { id, defId, position, rotation: [0, 0, 0], scale: [1, 1, 1] };
}

describe('CollisionWorld projectile sweep', () => {
    const defs: ObjectDef[] = [
        {
            id: 'box',
            components: [{ type: 'collision-box', position: [0, 0, 0], rotation: [0, Math.PI / 4, 0], size: [2, 2, 2] }],
            scripts: [],
        },
        {
            id: 'sphere',
            components: [{ type: 'collision-sphere', position: [0, 0, 0], radius: 1 }],
            scripts: [],
        },
        {
            id: 'capsule',
            components: [{ type: 'collision-capsule', position: [0, 0, 0], radius: 0.5, height: 2 }],
            scripts: [],
        },
    ];
    const world = new CollisionWorld(
        flatTerrain(),
        [instance('b', 'box', [0, 1, 0]), instance('s', 'sphere', [5, 1, 0]), instance('c', 'capsule', [-5, 1, 0])],
        defs,
    );

    it('hits rotated boxes, spheres, capsules, and terrain without tunnelling', () => {
        expect(world.sweepSphere(new THREE.Vector3(-3, 1, 0), new THREE.Vector3(3, 1, 0), 0.05)).toBe(true);
        expect(world.sweepSphere(new THREE.Vector3(3, 1, 0), new THREE.Vector3(7, 1, 0), 0.05)).toBe(true);
        expect(world.sweepSphere(new THREE.Vector3(-7, 3, 0), new THREE.Vector3(-3, 3, 0), 0.05)).toBe(true);
        expect(world.sweepSphere(new THREE.Vector3(8, 2, 8), new THREE.Vector3(8, -1, 8), 0.05)).toBe(true);
    });

    it('removes all shapes belonging to a runtime instance', () => {
        world.removeInstance('s');
        expect(world.sweepSphere(new THREE.Vector3(3, 1, 0), new THREE.Vector3(7, 1, 0), 0.05)).toBe(false);
    });

    it('moves runtime collision shapes with their object instance', () => {
        const moving = instance('moving', 'box', [0, 1, 5]);
        const movingWorld = new CollisionWorld(flatTerrain(), [moving], defs);
        expect(movingWorld.sweepSphere(new THREE.Vector3(-3, 1, 5), new THREE.Vector3(3, 1, 5), 0.05)).toBe(true);
        moving.position = [0, 1, 9];
        movingWorld.updateInstance(moving);
        expect(movingWorld.sweepSphere(new THREE.Vector3(-3, 1, 5), new THREE.Vector3(3, 1, 5), 0.05)).toBe(false);
        expect(movingWorld.sweepSphere(new THREE.Vector3(-3, 1, 9), new THREE.Vector3(3, 1, 9), 0.05)).toBe(true);
    });
});
