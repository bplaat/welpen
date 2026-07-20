/*
 * Copyright (c) 2026 Bastiaan van der Plaat
 *
 * SPDX-License-Identifier: MIT
 */

export type Vec3Tuple = [number, number, number];

export type ScriptState = Record<string, unknown>;
export type PersistedScriptStates = Record<string, Record<string, ScriptState>>;

export interface ScriptSourceSnapshot {
    path: string;
    url: string;
    state: ScriptState;
}

export interface ScriptInstanceSnapshot {
    id: string;
    defId: string;
    position: Vec3Tuple;
    scripts: ScriptSourceSnapshot[];
}

export interface ScriptPlayerSnapshot {
    position: Vec3Tuple;
    heldDefId: string | null;
}

export interface ScriptPolygonSnapshot {
    id: string;
    name: string;
    points: Vec3Tuple[];
}

export type ScriptCommand =
    | { type: 'giveHoldable'; instanceId: string; defId: string }
    | { type: 'destroySelf'; instanceId: string }
    | { type: 'moveNpc'; instanceId: string; position: Vec3Tuple; mode: 'walk' | 'run' };

export type ScriptWorkerRequest =
    | { type: 'init'; instances: ScriptInstanceSnapshot[]; polygons: ScriptPolygonSnapshot[] }
    | { type: 'snapshot'; delta: number; player: ScriptPlayerSnapshot; instancePositions: Record<string, Vec3Tuple> }
    | { type: 'remove'; instanceId: string };

export type ScriptWorkerResponse =
    | { type: 'ready' }
    | { type: 'commands'; commands: ScriptCommand[]; states: PersistedScriptStates }
    | { type: 'scriptError'; instanceId: string; script: string; message: string };
