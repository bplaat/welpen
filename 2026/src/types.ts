/*
 * Copyright (c) 2026 Bastiaan van der Plaat
 *
 * SPDX-License-Identifier: MIT
 */

export interface CubeComponent {
    type: 'cube';
    position: [number, number, number];
    rotation: [number, number, number];
    scale: [number, number, number];
    texture: string;
    transparent: boolean;
    repeatX: number;
    repeatY: number;
}

export interface BillboardComponent {
    type: 'billboard';
    position: [number, number, number];
    scale: [number, number];
    texture: string;
    transparent: boolean;
    repeatX: number;
    repeatY: number;
}

export interface PlaneComponent {
    type: 'plane';
    position: [number, number, number];
    rotation: [number, number, number];
    scale: [number, number];
    texture: string;
    transparent: boolean;
    repeatX: number;
    repeatY: number;
}

export interface CylinderComponent {
    type: 'cylinder';
    position: [number, number, number];
    rotation: [number, number, number];
    scale: [number, number, number];
    texture: string;
    transparent: boolean;
    repeatX: number;
    repeatY: number;
}

export interface SphereComponent {
    type: 'sphere';
    position: [number, number, number];
    rotation: [number, number, number];
    scale: [number, number, number];
    texture: string;
    transparent: boolean;
    repeatX: number;
    repeatY: number;
}

export interface SpriteComponent {
    type: 'sprite';
    position: [number, number, number];
    scale: [number, number];
    texture: string;
    transparent: boolean;
    repeatX: number;
    repeatY: number;
}

export interface FbxModelComponent {
    type: 'fbx';
    position: [number, number, number];
    rotation: [number, number, number];
    scale: [number, number, number];
    model: string; // path to .fbx file, e.g. data/models/props/tree.fbx
    texture: string; // optional texture override (empty = use model's own textures)
    repeatX: number;
    repeatY: number;
}

export interface NpcComponent {
    type: 'npc';
    position: [number, number, number];
    rotation: [number, number, number];
    scale: [number, number, number];
    model: string;
    texture: string;
    idleAnimation: string;
    walkAnimation: string;
    runAnimation: string;
    jumpAnimation: string;
    walkSpeed: number;
    runSpeed: number;
    turnSpeed: number;
    walkAnimationSpeed: number;
    runAnimationSpeed: number;
}

export interface CollisionBoxComponent {
    type: 'collision-box';
    position: [number, number, number];
    rotation: [number, number, number];
    size: [number, number, number]; // full extents in local space
}

export interface CollisionSphereComponent {
    type: 'collision-sphere';
    position: [number, number, number];
    radius: number;
}

export interface CollisionCapsuleComponent {
    type: 'collision-capsule';
    position: [number, number, number];
    radius: number;
    height: number; // distance between the two sphere centers
}

export type Component =
    | CubeComponent
    | BillboardComponent
    | PlaneComponent
    | CylinderComponent
    | SphereComponent
    | SpriteComponent
    | FbxModelComponent
    | NpcComponent
    | CollisionBoxComponent
    | CollisionSphereComponent
    | CollisionCapsuleComponent;

export interface GunConfig {
    cooldown: number;
    projectileSpeed: number;
    projectileLifetime: number;
    projectileRadius: number;
    projectileLength: number;
}

export interface HoldableItem {
    type: 'gun';
    bone: string;
    position: [number, number, number];
    rotation: [number, number, number];
    scale: [number, number, number];
    muzzlePosition: [number, number, number];
    gun: GunConfig;
}

export interface ObjectDef {
    id: string; // UUIDv7 string
    name?: string;
    components: Component[];
    scripts: string[];
    holdable?: HoldableItem;
    player?: boolean;
}

export interface ObjectInstance {
    id: string; // UUIDv7 string
    name?: string;
    defId: string;
    position: [number, number, number];
    rotation: [number, number, number]; // used by regular object defs
    scale: [number, number, number]; // used by regular object defs
    radius?: number; // used by BUILTIN_DEF_CIRCLE
    points?: [number, number, number][]; // used by BUILTIN_DEF_SPLINE / BUILTIN_DEF_POLYGON
}

export interface TerrainLayer {
    id: string; // UUIDv7 string
    name?: string;
    texture: string;
    repeatX: number;
    repeatY: number;
}

export interface Region {
    id: string; // UUIDv7 string
    name?: string;
}

export interface Terrain {
    width: number;
    depth: number;
    cellSize: number;
    heights: number[];
    texture: string;
    repeatX: number;
    repeatY: number;
    layers: TerrainLayer[];
    layerWeights: number[][];
    regionMap: number[];
}

export interface Sky {
    color: string;
    texture: string | null;
}

export interface Light {
    ambientColor: string;
    ambientIntensity: number;
    sunColor: string;
    sunIntensity: number;
    sunPosition: [number, number, number];
    shadows: boolean;
}

export interface GameMap {
    id: string; // UUIDv7 string (world ID)
    name?: string;
    sky: Sky;
    light: Light;
    terrain: Terrain;
    objectDefs: ObjectDef[];
    regions: Region[];
    objects: ObjectInstance[];
}
