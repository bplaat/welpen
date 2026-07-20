/*
 * Copyright (c) 2026 Bastiaan van der Plaat
 *
 * SPDX-License-Identifier: MIT
 */

import { readFile, writeFile } from 'node:fs/promises';
import { ObjectDefs, HoldableItem_Type, type ObjectDef } from '../src-gen/objdefs.ts';
import { World, type ObjectInstance, type Terrain } from '../src-gen/map.ts';

const SPAWN_ID = '019768f0000070008000000000000000';
const POLYGON_ID = '019768f0000070008000000000000004';

const PATH_RENAMES: Record<string, string> = {
    'data/models/Revolver.fbx': 'data/models/items/Revolver.fbx',
    'data/models/npcs/Cowboy1.fbx': 'data/models/characters/Cowboy1.fbx',
    'data/textures/Revolver128Colors.png': 'data/textures/items/Revolver128Colors.png',
    'data/textures/Cowboy1.png': 'data/textures/characters/Cowboy1.png',
    'data/animations/npcs/Cowboy1_Idle.fbx': 'data/animations/characters/Cowboy1_Idle.fbx',
    'data/animations/npcs/Cowboy1_Walk.fbx': 'data/animations/characters/Cowboy1_Walk.fbx',
    'data/animations/npcs/Cowboy1_Run.fbx': 'data/animations/characters/Cowboy1_Run.fbx',
    'data/textures/placeholder.png': 'data/textures/system/placeholder.png',
    'data/textures/sky.jpg': 'data/textures/world/sky.jpg',
};

for (const name of ['Bank', 'Barn', 'DocOffice', 'Saloon', 'SheriffWestern_house_', 'Simple_house2', 'Toilet', 'Western_house_1']) {
    PATH_RENAMES[`data/models/${name}.fbx`] = `data/models/buildings/${name}.fbx`;
}
for (const name of ['Desert_cactus_01', 'Desert_cactus_02', 'Desert_rock_01', 'Desert_rock_02']) {
    PATH_RENAMES[`data/models/${name}.fbx`] = `data/models/nature/${name}.fbx`;
}
for (const name of ['Bench', 'WildSkull']) PATH_RENAMES[`data/models/${name}.fbx`] = `data/models/props/${name}.fbx`;
for (const name of ['BankTextures.png', 'BarnTexture.png', 'DantistOfficeTextures.png', 'Saloon1024PSX.png', 'SheriffHouseTexture.png', 'SimpleGouse2Texture.jpg', 'Toilet.png', 'WesternHouseTextures1.png']) {
    PATH_RENAMES[`data/textures/${name}`] = `data/textures/buildings/${name}`;
}
for (const name of ['Desert_cactus_01_texture.png', 'Desert_cactus_02_texture.png', 'Desert_rock_texture_1.png', 'Desert_rock_texture_2.png', 'bushes.png', 'rose.png', 'sunflower.png', 'tree1.png', 'tree2.png', 'tree3.png', 'tumbleweed.png']) {
    PATH_RENAMES[`data/textures/${name}`] = `data/textures/nature/${name}`;
}
for (const name of ['Bench.png', 'Skull_texture128.png', 'barrel.jpg', 'crate.jpg', 'fench.png', 'wood.jpg']) {
    PATH_RENAMES[`data/textures/${name}`] = `data/textures/props/${name}`;
}
for (const name of ['grass.jpg', 'road.jpg', 'sand.jpg', 'stone1.jpg', 'water.jpg']) {
    PATH_RENAMES[`data/textures/${name}`] = `data/textures/terrain/${name}`;
}

function renamed(path: string): string {
    return PATH_RENAMES[path] ?? path;
}

function newId(): Uint8Array {
    const bytes = new Uint8Array(16);
    const milliseconds = Date.now();
    const high = Math.floor(milliseconds / 0x100000000);
    const low = milliseconds >>> 0;
    bytes[0] = (high >> 8) & 0xff;
    bytes[1] = high & 0xff;
    bytes[2] = (low >> 24) & 0xff;
    bytes[3] = (low >> 16) & 0xff;
    bytes[4] = (low >> 8) & 0xff;
    bytes[5] = low & 0xff;
    bytes[6] = 0x70;
    crypto.getRandomValues(bytes.subarray(8));
    bytes[8] = 0x80 | (bytes[8]! & 0x3f);
    return bytes;
}

function hex(bytes: Uint8Array): string {
    return Array.from(bytes, (value) => value.toString(16).padStart(2, '0')).join('');
}

function bytesFromHex(value: string): Uint8Array {
    return new Uint8Array(value.match(/.{2}/g)!.map((byte) => parseInt(byte, 16)));
}

function terrainY(terrain: Terrain, worldX: number, worldZ: number): number {
    const bytes = terrain.heights;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const heights = (index: number) => view.getInt16(index * 2, true) / 100;
    const halfWidth = ((terrain.width - 1) * terrain.cellSize) / 2;
    const halfDepth = ((terrain.depth - 1) * terrain.cellSize) / 2;
    const localX = (worldX + halfWidth) / terrain.cellSize;
    const localZ = (worldZ + halfDepth) / terrain.cellSize;
    const x0 = Math.max(0, Math.min(terrain.width - 2, Math.floor(localX)));
    const z0 = Math.max(0, Math.min(terrain.depth - 2, Math.floor(localZ)));
    const fx = localX - x0;
    const fz = localZ - z0;
    const h00 = heights(z0 * terrain.width + x0);
    const h10 = heights(z0 * terrain.width + x0 + 1);
    const h01 = heights((z0 + 1) * terrain.width + x0);
    const h11 = heights((z0 + 1) * terrain.width + x0 + 1);
    return h00 * (1 - fx) * (1 - fz) + h10 * fx * (1 - fz) + h01 * (1 - fx) * fz + h11 * fx * fz;
}

const defs = ObjectDefs.decode(await readFile('data/objdefs.bin'));
for (const def of defs.objectDefs) {
    def.player = false;
    for (const component of def.components) {
        for (const visual of [component.cube, component.billboard, component.plane, component.cylinder, component.sphere, component.sprite, component.fbxModel]) {
            if (visual) visual.texture = renamed(visual.texture);
        }
        if (component.fbxModel) component.fbxModel.model = renamed(component.fbxModel.model);
        if (component.npc) {
            component.npc.model = renamed(component.npc.model);
            component.npc.texture = renamed(component.npc.texture);
            component.npc.idleAnimation = renamed(component.npc.idleAnimation);
            component.npc.walkAnimation = renamed(component.npc.walkAnimation);
            component.npc.runAnimation = renamed(component.npc.runAnimation);
            component.npc.jumpAnimation = renamed(component.npc.jumpAnimation);
        }
    }
}
let revolver = defs.objectDefs.find((def) => def.name === 'Revolver');
const revolverId = revolver?.id ?? newId();
revolver = {
    id: revolverId,
    name: 'Revolver',
    components: [
        {
            fbxModel: {
                position: { x: 0, y: 0, z: 0 },
                rotation: { x: 0, y: 0, z: 0 },
                scale: { x: 0.00055, y: 0.00055, z: 0.00055 },
                model: 'data/models/items/Revolver.fbx',
                texture: 'data/textures/items/Revolver128Colors.png',
                repeatX: 1,
                repeatY: 1,
            },
        },
    ],
    scripts: ['data/scripts/pickup-holdable.js'],
    holdable: {
        type: HoldableItem_Type.GUN,
        bone: 'mixamorigRightHand',
        // The FBX origin is near the frame center. This offset puts the measured
        // grip center (-185, -45, 15 model units) into the hand.
        position: { x: 0.102, y: 0.025, z: -0.008 },
        rotation: { x: 0, y: 0, z: 0 },
        scale: { x: 1, y: 1, z: 1 },
        muzzlePosition: { x: 0.138, y: 0.043, z: 0.008 },
        gun: {
            cooldown: 0.4,
            projectileSpeed: 45,
            projectileLifetime: 3,
            projectileRadius: 0.045,
            projectileLength: 0.22,
        },
    },
    player: false,
} satisfies ObjectDef;
defs.objectDefs = [...defs.objectDefs.filter((def) => def.name !== 'Revolver'), revolver];

const npcSpecs = [
    {
        name: 'NPC Cowboy',
        model: 'data/models/characters/Cowboy1.fbx',
        texture: 'data/textures/characters/Cowboy1.png',
        idle: 'data/animations/characters/Cowboy1_Idle.fbx',
        walk: 'data/animations/characters/Cowboy1_Walk.fbx',
        run: 'data/animations/characters/Cowboy1_Run.fbx',
        scale: 0.0009,
        rotationY: 0,
        walkSpeed: 1.5,
        runSpeed: 3.5,
        turnSpeed: 5,
        walkAnimationSpeed: 1.15,
        runAnimationSpeed: 1.1,
        collisionPositionY: 0.9,
        collisionSize: [0.75, 1.8, 0.65],
    },
    {
        name: 'Chicken', model: 'data/models/animals/Chicken.fbx', texture: 'data/textures/animals/Chicken.png',
        idle: 'data/animations/animals/Chicken_Idle.fbx', walk: 'data/animations/animals/Chicken_Walk.fbx',
        run: 'data/animations/animals/Chicken_Walk.fbx', scale: 0.45, rotationY: 0, walkSpeed: 0.8, runSpeed: 1.5,
        turnSpeed: 6, walkAnimationSpeed: 1.7, runAnimationSpeed: 2.2,
        collisionPositionY: 0.4, collisionSize: [0.5, 0.8, 0.55],
    },
    {
        name: 'Cow', model: 'data/models/animals/Cow.fbx', texture: 'data/textures/animals/Cow.png',
        idle: 'data/animations/animals/Cow_Idle.fbx', walk: 'data/animations/animals/Cow_Walk.fbx',
        run: 'data/animations/animals/Cow_Walk.fbx', scale: 0.65, rotationY: 0, walkSpeed: 1.0, runSpeed: 2.0,
        turnSpeed: 3.5, walkAnimationSpeed: 1.65, runAnimationSpeed: 2.1,
        collisionPositionY: 0.75, collisionSize: [0.85, 1.5, 2.0],
    },
    {
        name: 'Pig', model: 'data/models/animals/Pig.fbx', texture: 'data/textures/animals/Pig.png',
        idle: 'data/animations/animals/Pig_Idle.fbx', walk: 'data/animations/animals/Pig_Walk.fbx',
        run: 'data/animations/animals/Pig_Walk.fbx', scale: 0.55, rotationY: 0, walkSpeed: 0.9, runSpeed: 1.8,
        turnSpeed: 5, walkAnimationSpeed: 1.8, runAnimationSpeed: 2.3,
        collisionPositionY: 0.5, collisionSize: [0.75, 1.0, 1.25],
    },
    {
        name: 'Sheep', model: 'data/models/animals/Sheep.fbx', texture: 'data/textures/animals/Sheep.png',
        idle: 'data/animations/animals/Sheep_Idle.fbx', walk: 'data/animations/animals/Sheep_Walk.fbx',
        run: 'data/animations/animals/Sheep_Walk.fbx', scale: 0.55, rotationY: 0, walkSpeed: 0.9, runSpeed: 1.8,
        turnSpeed: 4.5, walkAnimationSpeed: 1.75, runAnimationSpeed: 2.2,
        collisionPositionY: 0.6, collisionSize: [0.8, 1.2, 1.4],
    },
] as const;

const npcDefs: ObjectDef[] = npcSpecs.map((spec) => {
    const existing = defs.objectDefs.find((def) => def.name === spec.name);
    return {
        id: existing?.id ?? newId(),
        name: spec.name,
        components: [
            {
                npc: {
                position: { x: 0, y: 0, z: 0 },
                rotation: { x: 0, y: spec.rotationY, z: 0 },
                scale: { x: spec.scale, y: spec.scale, z: spec.scale },
                model: spec.model,
                texture: spec.texture,
                idleAnimation: spec.idle,
                walkAnimation: spec.walk,
                runAnimation: spec.run,
                jumpAnimation: '',
                walkSpeed: spec.walkSpeed,
                runSpeed: spec.runSpeed,
                turnSpeed: spec.turnSpeed,
                walkAnimationSpeed: spec.walkAnimationSpeed,
                runAnimationSpeed: spec.runAnimationSpeed,
                },
            },
            {
                collisionBox: {
                    position: { x: 0, y: spec.collisionPositionY, z: 0 },
                    rotation: { x: 0, y: 0, z: 0 },
                    size: { x: spec.collisionSize[0], y: spec.collisionSize[1], z: spec.collisionSize[2] },
                },
            },
        ],
        scripts: ['data/scripts/wander-in-polygon.js'],
        holdable: undefined,
        player: false,
    };
});
const npcNames = new Set(npcSpecs.map((spec) => spec.name));
defs.objectDefs = [...defs.objectDefs.filter((def) => !npcNames.has(def.name as typeof npcSpecs[number]['name'])), ...npcDefs];

const existingPlayer = defs.objectDefs.find((def) => def.name === 'Player Cowboy');
const playerDef: ObjectDef = {
    id: existingPlayer?.id ?? newId(),
    name: 'Player Cowboy',
    components: [{
        npc: {
            position: { x: 0, y: 0, z: 0 },
            rotation: { x: 0, y: 0, z: 0 },
            scale: { x: 0.00095, y: 0.00095, z: 0.00095 },
            model: 'data/models/characters/PlayerCowboy.fbx',
            texture: 'data/textures/characters/PlayerCowboy.png',
            idleAnimation: 'data/animations/characters/Player_Idle.fbx',
            walkAnimation: 'data/animations/characters/Player_Walk.fbx',
            runAnimation: 'data/animations/characters/Player_Run.fbx',
            jumpAnimation: 'data/animations/characters/Player_Jump.fbx',
            walkSpeed: 6,
            runSpeed: 10,
            turnSpeed: 12,
            walkAnimationSpeed: 1,
            runAnimationSpeed: 1,
        },
    }],
    scripts: [],
    holdable: undefined,
    player: true,
};
defs.objectDefs = [...defs.objectDefs.filter((def) => def.name !== playerDef.name), playerDef];

const world = World.decode(await readFile('data/map.bin'));
if (world.sky) world.sky.texture = renamed(world.sky.texture);
if (world.terrain) {
    world.terrain.texture = renamed(world.terrain.texture);
    for (const layer of world.terrain.layers) layer.texture = renamed(layer.texture);
}
const spawn = world.objects.find((object) => hex(object.defId) === SPAWN_ID);
if (!spawn || !world.terrain) throw new Error('Map must contain a spawn point and terrain');
const x = spawn.position?.x ?? 0;
const z = (spawn.position?.z ?? 0) - 4;
const existingRevolverInstance = world.objects.find((object) => hex(object.defId) === hex(revolverId));
const instance: ObjectInstance = {
    id: existingRevolverInstance?.id ?? newId(),
    name: 'Revolver Pickup',
    defId: revolverId,
    position: { x, y: terrainY(world.terrain, x, z) + 0.04, z },
    rotation: { x: Math.PI / 2, y: 0, z: 0 },
    // Slightly oversized only while on the ground so the pickup reads clearly.
    scale: { x: 1.35, y: 1.35, z: 1.35 },
    radius: 0,
    points: [],
};
world.objects = [...world.objects.filter((object) => hex(object.defId) !== hex(revolverId)), instance];

const polygonCenterX = x + 14;
const polygonCenterZ = z;
const polygonName = 'NPC Wander Area';
const existingWorldObjects = new Map(world.objects.map((object) => [object.name, object]));
const npcDefIds = new Set(npcDefs.map((def) => hex(def.id)));
world.objects = world.objects.filter((object) => !npcDefIds.has(hex(object.defId)) && object.name !== polygonName);
world.objects.push({
    id: existingWorldObjects.get(polygonName)?.id ?? newId(),
    name: polygonName,
    defId: bytesFromHex(POLYGON_ID),
    position: { x: polygonCenterX, y: terrainY(world.terrain, polygonCenterX, polygonCenterZ), z: polygonCenterZ },
    rotation: undefined,
    scale: undefined,
    radius: 0,
    points: [
        { x: -7, y: 0, z: -7 }, { x: 7, y: 0, z: -7 },
        { x: 7, y: 0, z: 7 }, { x: -7, y: 0, z: 7 },
    ],
});
const starts = [[-4, -3], [0, -4], [3, -1], [-2, 3], [4, 4]] as const;
npcDefs.forEach((def, index) => {
    const px = polygonCenterX + starts[index]![0];
    const pz = polygonCenterZ + starts[index]![1];
    const instanceName = `${def.name} Wanderer`;
    world.objects.push({
        id: existingWorldObjects.get(instanceName)?.id ?? newId(), name: instanceName, defId: def.id,
        position: { x: px, y: terrainY(world.terrain!, px, pz), z: pz },
        rotation: undefined, scale: undefined, radius: 0, points: [],
    });
});

await Promise.all([
    writeFile('data/objdefs.bin', ObjectDefs.encode(defs).finish()),
    writeFile('data/map.bin', World.encode(world).finish()),
]);

console.log(`Revolver ${hex(revolverId)} placed at (${x.toFixed(2)}, ${instance.position!.y.toFixed(2)}, ${z.toFixed(2)})`);
