/*
 * Copyright (c) 2026 Bastiaan van der Plaat
 *
 * SPDX-License-Identifier: MIT
 */

import { access, readFile } from 'node:fs/promises';
import { describe, expect, it, vi } from 'vitest';
import { ObjectDefs, HoldableItem_Type } from '../src-gen/objdefs.ts';
import { World } from '../src-gen/map.ts';

describe('revolver content', () => {
    it('round-trips its holdable metadata, script, and pickup instance', async () => {
        const defs = ObjectDefs.decode(await readFile('data/objdefs.bin'));
        const revolver = defs.objectDefs.find((def) => def.name === 'Revolver');
        expect(revolver?.holdable?.type).toBe(HoldableItem_Type.GUN);
        expect(revolver?.holdable?.bone).toBe('mixamorigRightHand');
        expect(revolver?.scripts).toEqual(['data/scripts/pickup-holdable.js']);
        const roundTrip = ObjectDefs.decode(ObjectDefs.encode(defs).finish());
        expect(roundTrip.objectDefs.find((def) => def.name === 'Revolver')?.holdable?.gun?.projectileSpeed).toBe(45);

        const world = World.decode(await readFile('data/map.bin'));
        expect(world.objects.some((object) => object.name === 'Revolver Pickup')).toBe(true);
    });

    it('contains animated NPC and farm-animal definitions inside a wander polygon', async () => {
        const defs = ObjectDefs.decode(await readFile('data/objdefs.bin'));
        for (const name of ['NPC Cowboy', 'Chicken', 'Cow', 'Pig', 'Sheep']) {
            const def = defs.objectDefs.find((candidate) => candidate.name === name);
            expect(def?.components[0]?.npc?.model).toBeTruthy();
            expect(def?.components[0]?.npc?.walkAnimation).toMatch(/\.fbx$/);
            expect(def?.components[0]?.npc?.walkAnimationSpeed).toBeGreaterThan(1);
            expect(def?.components[1]?.collisionBox?.size?.y).toBeGreaterThan(0);
            expect(def?.scripts).toContain('data/scripts/wander-in-polygon.js');
        }
        const world = World.decode(await readFile('data/map.bin'));
        expect(world.objects.find((object) => object.name === 'NPC Wander Area')?.points).toHaveLength(4);
        expect(world.objects.filter((object) => object.name.endsWith(' Wanderer'))).toHaveLength(5);
    });

    it('defines the player through a single NPC object definition', async () => {
        const defs = ObjectDefs.decode(await readFile('data/objdefs.bin'));
        const players = defs.objectDefs.filter((def) => def.player);
        expect(players).toHaveLength(1);
        expect(players[0]?.name).toBe('Player Cowboy');
        expect(players[0]?.components[0]?.npc?.model).toBe('data/models/characters/PlayerCowboy.fbx');
        expect(players[0]?.components[0]?.npc?.jumpAnimation).toBe('data/animations/characters/Player_Jump.fbx');
    });

    it('keeps all binary asset references in categorized, existing data directories', async () => {
        const defs = ObjectDefs.decode(await readFile('data/objdefs.bin'));
        const world = World.decode(await readFile('data/map.bin'));
        const paths = new Set<string>();
        for (const def of defs.objectDefs) {
            for (const script of def.scripts) paths.add(script);
            for (const component of def.components) {
                for (const visual of [component.cube, component.billboard, component.plane, component.cylinder, component.sphere, component.sprite, component.fbxModel]) {
                    if (visual?.texture) paths.add(visual.texture);
                }
                if (component.fbxModel?.model) paths.add(component.fbxModel.model);
                if (component.npc) {
                    for (const path of [component.npc.model, component.npc.texture, component.npc.idleAnimation, component.npc.walkAnimation, component.npc.runAnimation, component.npc.jumpAnimation]) {
                        if (path) paths.add(path);
                    }
                }
            }
        }
        if (world.sky?.texture) paths.add(world.sky.texture);
        if (world.terrain?.texture) paths.add(world.terrain.texture);
        for (const layer of world.terrain?.layers ?? []) if (layer.texture) paths.add(layer.texture);

        for (const path of paths) {
            expect(path).not.toMatch(/^data\/(?:models|textures|animations)\/[^/]+$/);
            await expect(access(path)).resolves.toBeUndefined();
        }
        await expect(access('data/characters')).rejects.toThrow();
    });

    it('pickup script equips once inside its trigger radius', async () => {
        const module = await import('../data/scripts/pickup-holdable.js');
        const giveHoldable = vi.fn();
        const destroySelf = vi.fn();
        const context = {
            state: {} as Record<string, unknown>,
            self: { defId: 'revolver' },
            distanceToPlayer: () => 1,
            giveHoldable,
            destroySelf,
        };
        module.update(context);
        module.update(context);
        expect(giveHoldable).toHaveBeenCalledOnce();
        expect(giveHoldable).toHaveBeenCalledWith('revolver');
        expect(destroySelf).toHaveBeenCalledOnce();
    });

    it('wander script chooses a polygon target and requests walking', async () => {
        const module = await import('../data/scripts/wander-in-polygon.js');
        const moveTo = vi.fn();
        const context = {
            state: {} as Record<string, unknown>,
            self: { position: [0, 0, 0] },
            randomPointInPolygon: vi.fn(() => [2, 0, 3]),
            moveTo,
        };
        module.update(context);
        expect(context.randomPointInPolygon).toHaveBeenCalledWith('NPC Wander Area');
        expect(moveTo).toHaveBeenCalledWith([2, 0, 3], 'walk');
        expect(context.state.target).toEqual([2, 0, 3]);
    });
});
