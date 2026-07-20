/*
 * Copyright (c) 2026 Bastiaan van der Plaat
 *
 * SPDX-License-Identifier: MIT
 */

import * as THREE from 'three';
import { getTerrainY, type NpcVisualRuntime, type RendererContext } from './renderer.ts';
import type { GameMap, NpcComponent, ObjectInstance } from './types.ts';

type MovementMode = 'walk' | 'run';

export function turnToward(current: number, target: number, maxStep: number): number {
    const delta = Math.atan2(Math.sin(target - current), Math.cos(target - current));
    return current + THREE.MathUtils.clamp(delta, -maxStep, maxStep);
}

interface NpcEntry {
    instance: ObjectInstance;
    component: NpcComponent;
    group: THREE.Group;
    visual: THREE.Object3D | null;
    target: THREE.Vector3 | null;
    mode: MovementMode;
}

export class NpcManager {
    private readonly entries = new Map<string, NpcEntry>();

    constructor(
        private readonly map: GameMap,
        ctx: RendererContext,
        private readonly onTransform: (instance: ObjectInstance) => void,
    ) {
        const defs = new Map(map.objectDefs.map((def) => [def.id, def]));
        for (const instance of map.objects) {
            const component = defs.get(instance.defId)?.components.find((comp): comp is NpcComponent => comp.type === 'npc');
            const group = ctx.objectGroups.get(instance.id);
            if (!component || !group) continue;
            let visual: THREE.Object3D | null = null;
            group.traverse((object) => {
                if (!visual && object.userData['npcLoadPromise']) visual = object;
            });
            this.entries.set(instance.id, { instance, component, group, visual, target: null, mode: 'walk' });
        }
    }

    setTarget(instanceId: string, position: [number, number, number], mode: MovementMode): boolean {
        const entry = this.entries.get(instanceId);
        if (!entry) return false;
        entry.target = new THREE.Vector3(position[0], position[1], position[2]);
        entry.mode = mode;
        return true;
    }

    update(delta: number): void {
        for (const entry of this.entries.values()) {
            const runtime = entry.visual?.userData['npcRuntime'] as NpcVisualRuntime | undefined;
            runtime?.mixer.update(delta);
            if (!entry.target) {
                this.setAnimation(runtime, 'idle');
                continue;
            }
            const dx = entry.target.x - entry.instance.position[0];
            const dz = entry.target.z - entry.instance.position[2];
            const distance = Math.hypot(dx, dz);
            if (distance < 0.08) {
                entry.target = null;
                this.setAnimation(runtime, 'idle');
                continue;
            }
            const speed = entry.mode === 'run' ? entry.component.runSpeed : entry.component.walkSpeed;
            const step = Math.min(distance, speed * delta);
            entry.instance.position[0] += (dx / distance) * step;
            entry.instance.position[2] += (dz / distance) * step;
            entry.instance.position[1] = getTerrainY(this.map.terrain, entry.instance.position[0], entry.instance.position[2]);
            const targetYaw = Math.atan2(dx, dz);
            entry.instance.rotation[1] = turnToward(
                entry.instance.rotation[1],
                targetYaw,
                entry.component.turnSpeed * delta,
            );
            entry.group.position.fromArray(entry.instance.position);
            entry.group.rotation.set(
                entry.instance.rotation[0],
                entry.instance.rotation[1],
                entry.instance.rotation[2],
            );
            this.setAnimation(runtime, entry.mode);
            this.onTransform(entry.instance);
        }
    }

    private setAnimation(runtime: NpcVisualRuntime | undefined, state: 'idle' | 'walk' | 'run'): void {
        if (!runtime || runtime.current === state) return;
        const next = runtime.actions.get(state) ?? (state === 'run' ? runtime.actions.get('walk') : undefined);
        if (!next) return;
        const current = runtime.actions.get(runtime.current);
        next.reset().fadeIn(0.2).play();
        current?.fadeOut(0.2);
        runtime.current = state;
    }
}
