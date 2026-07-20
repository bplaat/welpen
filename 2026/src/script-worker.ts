/*
 * Copyright (c) 2026 Bastiaan van der Plaat
 *
 * SPDX-License-Identifier: MIT
 */

/// <reference lib="webworker" />

import type {
    ScriptCommand,
    ScriptInstanceSnapshot,
    ScriptPlayerSnapshot,
    ScriptPolygonSnapshot,
    PersistedScriptStates,
    ScriptWorkerRequest,
    ScriptWorkerResponse,
} from './script-protocol.ts';

interface ScriptContext {
    delta: number;
    self: Readonly<{ id: string; defId: string; position: [number, number, number] }>;
    player: Readonly<ScriptPlayerSnapshot>;
    state: Record<string, unknown>;
    distanceToPlayer(): number;
    giveHoldable(defId: string): void;
    destroySelf(): void;
    randomPointInPolygon(nameOrId: string): [number, number, number] | null;
    moveTo(position: [number, number, number], mode?: 'walk' | 'run'): void;
}

interface ScriptModule {
    start?: (ctx: ScriptContext) => void | Promise<void>;
    update?: (ctx: ScriptContext) => void | Promise<void>;
}

interface LoadedScript {
    path: string;
    module: ScriptModule;
    state: Record<string, unknown>;
    started: boolean;
    disabled: boolean;
}

interface RuntimeInstance {
    snapshot: ScriptInstanceSnapshot;
    scripts: LoadedScript[];
}

const scope = self as unknown as DedicatedWorkerGlobalScope;
const instances = new Map<string, RuntimeInstance>();
let polygons: ScriptPolygonSnapshot[] = [];

function send(message: ScriptWorkerResponse): void {
    scope.postMessage(message);
}

async function loadInstance(snapshot: ScriptInstanceSnapshot): Promise<void> {
    const loaded: LoadedScript[] = [];
    for (const source of snapshot.scripts) {
        try {
            const module = (await import(/* @vite-ignore */ source.url)) as ScriptModule;
            loaded.push({ path: source.path, module, state: source.state, started: false, disabled: false });
        } catch (error) {
            send({ type: 'scriptError', instanceId: snapshot.id, script: source.path, message: String(error) });
        }
    }
    instances.set(snapshot.id, { snapshot, scripts: loaded });
}

function makeContext(
    runtime: RuntimeInstance,
    script: LoadedScript,
    player: ScriptPlayerSnapshot,
    delta: number,
    commands: ScriptCommand[],
): ScriptContext {
    const selfSnapshot = Object.freeze({
        id: runtime.snapshot.id,
        defId: runtime.snapshot.defId,
        position: [...runtime.snapshot.position] as [number, number, number],
    });
    const playerSnapshot = Object.freeze({
        position: [...player.position] as [number, number, number],
        heldDefId: player.heldDefId,
    });
    return {
        delta,
        self: selfSnapshot,
        player: playerSnapshot,
        state: script.state,
        distanceToPlayer(): number {
            return Math.hypot(
                selfSnapshot.position[0] - playerSnapshot.position[0],
                selfSnapshot.position[1] - playerSnapshot.position[1],
                selfSnapshot.position[2] - playerSnapshot.position[2],
            );
        },
        giveHoldable(defId: string): void {
            commands.push({ type: 'giveHoldable', instanceId: selfSnapshot.id, defId });
        },
        destroySelf(): void {
            commands.push({ type: 'destroySelf', instanceId: selfSnapshot.id });
        },
        randomPointInPolygon(nameOrId: string): [number, number, number] | null {
            const polygon = polygons.find((candidate) => candidate.id === nameOrId || candidate.name === nameOrId);
            if (!polygon || polygon.points.length < 3) return null;
            const minX = Math.min(...polygon.points.map((point) => point[0]));
            const maxX = Math.max(...polygon.points.map((point) => point[0]));
            const minZ = Math.min(...polygon.points.map((point) => point[2]));
            const maxZ = Math.max(...polygon.points.map((point) => point[2]));
            for (let attempt = 0; attempt < 100; attempt++) {
                const x = minX + Math.random() * (maxX - minX);
                const z = minZ + Math.random() * (maxZ - minZ);
                let inside = false;
                for (let i = 0, j = polygon.points.length - 1; i < polygon.points.length; j = i++) {
                    const a = polygon.points[i]!;
                    const b = polygon.points[j]!;
                    if ((a[2] > z) !== (b[2] > z) && x < ((b[0] - a[0]) * (z - a[2])) / (b[2] - a[2]) + a[0]) {
                        inside = !inside;
                    }
                }
                if (inside) return [x, polygon.points[0]![1], z];
            }
            return null;
        },
        moveTo(position: [number, number, number], mode: 'walk' | 'run' = 'walk'): void {
            commands.push({ type: 'moveNpc', instanceId: selfSnapshot.id, position, mode });
        },
    };
}

async function runSnapshot(delta: number, player: ScriptPlayerSnapshot): Promise<void> {
    const commands: ScriptCommand[] = [];
    for (const runtime of instances.values()) {
        for (const script of runtime.scripts) {
            if (script.disabled) continue;
            const context = makeContext(runtime, script, player, delta, commands);
            try {
                if (!script.started) {
                    script.started = true;
                    await script.module.start?.(context);
                }
                await script.module.update?.(context);
            } catch (error) {
                script.disabled = true;
                send({
                    type: 'scriptError',
                    instanceId: runtime.snapshot.id,
                    script: script.path,
                    message: String(error),
                });
            }
        }
    }
    for (const command of commands) {
        if (command.type === 'destroySelf') instances.delete(command.instanceId);
    }
    const states: PersistedScriptStates = {};
    for (const [instanceId, runtime] of instances) {
        const instanceStates: PersistedScriptStates[string] = {};
        for (const script of runtime.scripts) {
            try {
                instanceStates[script.path] = JSON.parse(JSON.stringify(script.state)) as Record<string, unknown>;
            } catch (error) {
                script.disabled = true;
                send({
                    type: 'scriptError',
                    instanceId,
                    script: script.path,
                    message: `State must be JSON-serializable: ${String(error)}`,
                });
                instanceStates[script.path] = {};
            }
        }
        states[instanceId] = instanceStates;
    }
    send({ type: 'commands', commands, states });
}

scope.addEventListener('message', (event: MessageEvent<ScriptWorkerRequest>) => {
    const message = event.data;
    if (message.type === 'init') {
        polygons = message.polygons;
        Promise.all(message.instances.map(loadInstance)).then(() => send({ type: 'ready' }));
    } else if (message.type === 'remove') {
        instances.delete(message.instanceId);
    } else {
        for (const [instanceId, position] of Object.entries(message.instancePositions)) {
            const runtime = instances.get(instanceId);
            if (runtime) runtime.snapshot.position = position;
        }
        void runSnapshot(message.delta, message.player);
    }
});
