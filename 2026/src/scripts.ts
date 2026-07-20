/*
 * Copyright (c) 2026 Bastiaan van der Plaat
 *
 * SPDX-License-Identifier: MIT
 */

import type { ObjectDef, ObjectInstance } from './types.ts';
import type {
    ScriptCommand,
    ScriptInstanceSnapshot,
    PersistedScriptStates,
    ScriptWorkerRequest,
    ScriptWorkerResponse,
} from './script-protocol.ts';
import { BUILTIN_DEF_POLYGON_ID } from './builtins.ts';

const SCRIPT_INTERVAL = 1 / 20;

export class ScriptRuntime {
    private readonly worker = new Worker(new URL('./script-worker.ts', import.meta.url), { type: 'module' });
    private ready = false;
    private busy = false;
    private accumulatedDelta = 0;
    private lastStatesJson = '';
    private readonly scriptedInstanceIds = new Set<string>();

    constructor(
        instances: ObjectInstance[],
        defs: ObjectDef[],
        private readonly onCommand: (command: ScriptCommand) => void,
        private readonly onStates: (states: PersistedScriptStates) => void,
        persistedStates: PersistedScriptStates = {},
    ) {
        const defMap = new Map(defs.map((def) => [def.id, def]));
        const scripted: ScriptInstanceSnapshot[] = [];
        for (const instance of instances) {
            const scripts = defMap.get(instance.defId)?.scripts ?? [];
            if (scripts.length === 0) continue;
            this.scriptedInstanceIds.add(instance.id);
            scripted.push({
                id: instance.id,
                defId: instance.defId,
                position: [...instance.position],
                scripts: scripts.map((path) => ({
                    path,
                    url: new URL(path, document.baseURI).href,
                    state: persistedStates[instance.id]?.[path] ?? {},
                })),
            });
        }
        const polygons = instances
            .filter((instance) => instance.defId === BUILTIN_DEF_POLYGON_ID && (instance.points?.length ?? 0) >= 3)
            .map((instance) => ({
                id: instance.id,
                name: instance.name ?? '',
                points: instance.points!.map((point) => [
                    point[0] + instance.position[0],
                    point[1] + instance.position[1],
                    point[2] + instance.position[2],
                ] as [number, number, number]),
            }));
        this.worker.addEventListener('message', (event: MessageEvent<ScriptWorkerResponse>) => {
            const message = event.data;
            if (message.type === 'ready') {
                this.ready = true;
            } else if (message.type === 'commands') {
                this.busy = false;
                for (const command of message.commands) this.onCommand(command);
                const statesJson = JSON.stringify(message.states);
                if (statesJson !== this.lastStatesJson) {
                    this.lastStatesJson = statesJson;
                    this.onStates(message.states);
                }
            } else {
                console.error(`Script ${message.script} on ${message.instanceId}: ${message.message}`);
            }
        });
        this.post({ type: 'init', instances: scripted, polygons });
    }

    update(
        delta: number,
        position: [number, number, number],
        heldDefId: string | null,
        instances: ObjectInstance[],
    ): void {
        this.accumulatedDelta += delta;
        if (!this.ready || this.busy || this.accumulatedDelta < SCRIPT_INTERVAL) return;
        const tickDelta = this.accumulatedDelta;
        this.accumulatedDelta = 0;
        this.busy = true;
        const instancePositions = Object.fromEntries(
            instances
                .filter((instance) => this.scriptedInstanceIds.has(instance.id))
                .map((instance) => [instance.id, [...instance.position] as [number, number, number]]),
        );
        this.post({ type: 'snapshot', delta: tickDelta, player: { position, heldDefId }, instancePositions });
    }

    removeInstance(instanceId: string): void {
        this.scriptedInstanceIds.delete(instanceId);
        this.post({ type: 'remove', instanceId });
    }

    dispose(): void {
        this.worker.terminate();
    }

    private post(message: ScriptWorkerRequest): void {
        this.worker.postMessage(message);
    }
}
