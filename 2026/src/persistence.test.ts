/*
 * Copyright (c) 2026 Bastiaan van der Plaat
 *
 * SPDX-License-Identifier: MIT
 */

import { describe, expect, it } from 'vitest';
import { WorldPersistence } from './persistence.ts';
import type { GameMap, ObjectDef, ObjectInstance } from './types.ts';

class MemoryStorage {
    readonly values = new Map<string, string>();
    getItem(key: string): string | null {
        return this.values.get(key) ?? null;
    }
    setItem(key: string, value: string): void {
        this.values.set(key, value);
    }
    removeItem(key: string): void {
        this.values.delete(key);
    }
}

function makeMap(): GameMap {
    const holdable: ObjectDef = {
        id: 'gun',
        components: [],
        scripts: [],
        holdable: {
            type: 'gun',
            bone: 'hand',
            position: [0, 0, 0],
            rotation: [0, 0, 0],
            scale: [1, 1, 1],
            muzzlePosition: [0, 0, 0],
            gun: {
                cooldown: 1,
                projectileSpeed: 1,
                projectileLifetime: 1,
                projectileRadius: 1,
                projectileLength: 1,
            },
        },
    };
    const objects: ObjectInstance[] = [
        { id: 'pickup', defId: 'gun', position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
        { id: 'scripted', defId: 'scripted-def', position: [1, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
    ];
    return {
        id: 'world',
        sky: { color: '#000', texture: null },
        light: {
            ambientColor: '#fff',
            ambientIntensity: 1,
            sunColor: '#fff',
            sunIntensity: 1,
            sunPosition: [0, 1, 0],
            shadows: false,
        },
        terrain: {
            width: 2,
            depth: 2,
            cellSize: 1,
            heights: [0, 0, 0, 0],
            texture: '',
            repeatX: 1,
            repeatY: 1,
            layers: [],
            layerWeights: [],
            regionMap: [-1, -1, -1, -1],
        },
        objectDefs: [holdable, { id: 'scripted-def', components: [], scripts: ['state.js'] }],
        regions: [],
        objects,
    };
}

describe('WorldPersistence', () => {
    it('restores held items, destroyed instances, and script state', () => {
        const storage = new MemoryStorage();
        const first = new WorldPersistence('world', storage);
        first.setHeldDefId('gun');
        first.markInstanceDestroyed('pickup');
        first.setScriptStates({ scripted: { 'state.js': { visits: 3 } } });
        first.setInstanceTransform('scripted', [4, 0, 5], [0, 1, 0]);
        first.flush();

        const restored = new WorldPersistence('world', storage);
        const map = makeMap();
        restored.applyToMap(map);
        expect(restored.heldDefId).toBe('gun');
        expect(map.objects.map((object) => object.id)).toEqual(['scripted']);
        expect(restored.scriptStates.scripted?.['state.js']).toEqual({ visits: 3 });
        expect(map.objects[0]?.position).toEqual([4, 0, 5]);
    });

    it('reset restores original map instances on the next load', () => {
        const storage = new MemoryStorage();
        const persistence = new WorldPersistence('world', storage);
        persistence.markInstanceDestroyed('pickup');
        persistence.flush();
        persistence.reset();
        const restored = new WorldPersistence('world', storage);
        const map = makeMap();
        restored.applyToMap(map);
        expect(map.objects).toHaveLength(2);
        expect(restored.heldDefId).toBeNull();
    });
});
