/*
 * Copyright (c) 2026 Bastiaan van der Plaat
 *
 * SPDX-License-Identifier: MIT
 */

import type { GameMap } from './types.ts';
import type { PersistedScriptStates } from './script-protocol.ts';

const SAVE_VERSION = 1;
const SAVE_PREFIX = 'wildwest_world_';

interface WorldSaveData {
    version: number;
    heldDefId: string | null;
    destroyedInstanceIds: string[];
    scriptStates: PersistedScriptStates;
    instanceTransforms: Record<string, { position: [number, number, number]; rotation: [number, number, number] }>;
}

type SaveStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

function emptySave(): WorldSaveData {
    return { version: SAVE_VERSION, heldDefId: null, destroyedInstanceIds: [], scriptStates: {}, instanceTransforms: {} };
}

export class WorldPersistence {
    private readonly key: string;
    private data: WorldSaveData;
    private saveTimer: ReturnType<typeof setTimeout> | null = null;

    constructor(
        worldId: string,
        private readonly storage: SaveStorage = localStorage,
    ) {
        this.key = `${SAVE_PREFIX}${worldId}`;
        this.data = this.load();
    }

    get heldDefId(): string | null {
        return this.data.heldDefId;
    }

    get scriptStates(): PersistedScriptStates {
        return this.data.scriptStates;
    }

    applyToMap(map: GameMap): void {
        const validIds = new Set(map.objects.map((object) => object.id));
        this.data.destroyedInstanceIds = this.data.destroyedInstanceIds.filter((id) => validIds.has(id));
        const destroyed = new Set(this.data.destroyedInstanceIds);
        map.objects = map.objects.filter((object) => !destroyed.has(object.id));
        for (const object of map.objects) {
            const transform = this.data.instanceTransforms[object.id];
            if (transform) {
                object.position = [...transform.position];
                object.rotation = [...transform.rotation];
            }
        }
        for (const instanceId of Object.keys(this.data.scriptStates)) {
            if (!validIds.has(instanceId) || destroyed.has(instanceId)) delete this.data.scriptStates[instanceId];
        }
        if (this.data.heldDefId && !map.objectDefs.some((def) => def.id === this.data.heldDefId && def.holdable)) {
            this.data.heldDefId = null;
        }
    }

    setHeldDefId(defId: string | null): void {
        if (this.data.heldDefId === defId) return;
        this.data.heldDefId = defId;
        this.scheduleSave();
    }

    markInstanceDestroyed(instanceId: string): void {
        if (!this.data.destroyedInstanceIds.includes(instanceId)) this.data.destroyedInstanceIds.push(instanceId);
        delete this.data.scriptStates[instanceId];
        this.scheduleSave();
    }

    setScriptStates(states: PersistedScriptStates): void {
        this.data.scriptStates = states;
        this.scheduleSave();
    }

    setInstanceTransform(
        instanceId: string,
        position: [number, number, number],
        rotation: [number, number, number],
    ): void {
        this.data.instanceTransforms[instanceId] = { position: [...position], rotation: [...rotation] };
        this.scheduleSave();
    }

    reset(): void {
        this.data = emptySave();
        if (this.saveTimer !== null) clearTimeout(this.saveTimer);
        this.saveTimer = null;
        this.storage.removeItem(this.key);
    }

    flush(): void {
        if (this.saveTimer !== null) clearTimeout(this.saveTimer);
        this.saveTimer = null;
        this.storage.setItem(this.key, JSON.stringify(this.data));
    }

    private scheduleSave(): void {
        if (this.saveTimer !== null) return;
        this.saveTimer = setTimeout(() => this.flush(), 500);
    }

    private load(): WorldSaveData {
        try {
            const parsed = JSON.parse(this.storage.getItem(this.key) ?? 'null') as Partial<WorldSaveData> | null;
            if (!parsed || parsed.version !== SAVE_VERSION) return emptySave();
            return {
                version: SAVE_VERSION,
                heldDefId: typeof parsed.heldDefId === 'string' ? parsed.heldDefId : null,
                destroyedInstanceIds: Array.isArray(parsed.destroyedInstanceIds)
                    ? parsed.destroyedInstanceIds.filter((id): id is string => typeof id === 'string')
                    : [],
                scriptStates:
                    parsed.scriptStates && typeof parsed.scriptStates === 'object'
                        ? parsed.scriptStates
                        : {},
                instanceTransforms:
                    parsed.instanceTransforms && typeof parsed.instanceTransforms === 'object'
                        ? parsed.instanceTransforms
                        : {},
            };
        } catch {
            return emptySave();
        }
    }
}
