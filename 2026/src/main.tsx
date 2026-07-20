/*
 * Copyright (c) 2026 Bastiaan van der Plaat
 *
 * SPDX-License-Identifier: MIT
 */

import './game.css';
import { render } from 'preact';
import { createRenderer, renderFrame, applyDebugFlags, removeObjectInstance } from './renderer.ts';
import type { DebugFlags } from './renderer.ts';
import { ThirdPersonControls } from './controls.ts';
import { loadMap } from './map.ts';
import { BUILTIN_DEF_SPAWN_ID } from './builtins.ts';
import { loadCharacter } from './character.ts';
import { CollisionWorld } from './collision.ts';
import { HoldableManager, ProjectileManager } from './gameplay.ts';
import { ScriptRuntime } from './scripts.ts';
import { WorldPersistence } from './persistence.ts';
import { NpcManager } from './npc.ts';

interface GameUIRefs {
    stats: (el: HTMLElement | null) => void;
    instructions: (el: HTMLElement | null) => void;
    region: (el: HTMLElement | null) => void;
    joystickZone: (el: HTMLElement | null) => void;
    joystickBase: (el: HTMLElement | null) => void;
    joystickThumb: (el: HTMLElement | null) => void;
    lookZone: (el: HTMLElement | null) => void;
    btnJump: (el: HTMLElement | null) => void;
    btnFire: (el: HTMLElement | null) => void;
    reticle: (el: HTMLElement | null) => void;
}

function GameUI({ refs }: { refs: GameUIRefs }) {
    return (
        <>
            <div id="stats" ref={refs.stats}></div>
            <div id="instructions" ref={refs.instructions}>
                Click to capture mouse &bull; WASD move &bull; Mouse look &bull; Shift sprint &bull; Space jump &bull;
                Left click fire when armed &bull; Esc release
            </div>
            <div id="region-name" ref={refs.region}></div>
            <div id="reticle" ref={refs.reticle}></div>
            <div id="touch-controls">
                <div id="joystick-zone" ref={refs.joystickZone}>
                    <div id="joystick-base" ref={refs.joystickBase}>
                        <div id="joystick-thumb" ref={refs.joystickThumb}></div>
                    </div>
                </div>
                <div id="look-zone" ref={refs.lookZone}></div>
                <button id="btn-jump" ref={refs.btnJump}>
                    Jump
                </button>
                <button id="btn-fire" ref={refs.btnFire}>
                    Fire
                </button>
            </div>
            <div id="landscape-prompt">
                <span id="landscape-icon">&#8635;</span>
                <span>Rotate your device to landscape</span>
            </div>
        </>
    );
}

async function main(): Promise<void> {
    let joystickZone!: HTMLElement;
    let joystickBase!: HTMLElement;
    let joystickThumb!: HTMLElement;
    let lookZone!: HTMLElement;
    let btnJump!: HTMLElement;
    let btnFire!: HTMLElement;
    let reticle!: HTMLElement;
    let instructions: HTMLElement | null = null;
    let regionEl!: HTMLElement;
    let statsEl!: HTMLElement;

    render(
        <GameUI
            refs={{
                stats: (el) => {
                    if (el) statsEl = el;
                },
                instructions: (el) => {
                    instructions = el;
                },
                region: (el) => {
                    if (el) regionEl = el;
                },
                joystickZone: (el) => {
                    if (el) joystickZone = el;
                },
                joystickBase: (el) => {
                    if (el) joystickBase = el;
                },
                joystickThumb: (el) => {
                    if (el) joystickThumb = el;
                },
                lookZone: (el) => {
                    if (el) lookZone = el;
                },
                btnJump: (el) => {
                    if (el) btnJump = el;
                },
                btnFire: (el) => {
                    if (el) btnFire = el;
                },
                reticle: (el) => {
                    if (el) reticle = el;
                },
            }}
        />,
        document.getElementById('game-ui')!
    );

    const map = await loadMap();
    const playerDef = map.objectDefs.find((def) => def.player);
    const playerComponent = playerDef?.components.find((component) => component.type === 'npc');
    if (!playerComponent || playerComponent.type !== 'npc') {
        throw new Error('Map must contain one player object definition with an NPC component');
    }
    const character = await loadCharacter(playerComponent);
    map.terrain.layers ??= [];
    map.terrain.layerWeights ??= [];
    map.regions ??= [];
    map.terrain.regionMap ??= new Array(map.terrain.width * map.terrain.depth).fill(-1) as number[];
    const persistence = new WorldPersistence(map.id);
    persistence.applyToMap(map);
    const ctx = createRenderer(document.body, map);
    ctx.scene.add(character.group);

    if (import.meta.env.DEV) {
        const panel = document.createElement('div');
        panel.id = 'debug-toggles';
        const LS_DEBUG_KEY = 'wildwest_debug';
        const savedFlags = JSON.parse(localStorage.getItem(LS_DEBUG_KEY) ?? '{}') as Partial<DebugFlags>;
        const entries: [keyof DebugFlags, string][] = [
            ['showCollision', 'Collision'],
            ['showHidden', 'Hidden objects'],
        ];
        for (const [key, label] of entries) {
            const lbl = document.createElement('label');
            const cb = document.createElement('input');
            cb.type = 'checkbox';
            cb.checked = savedFlags[key] ?? false;
            ctx.debugFlags[key] = cb.checked;
            cb.addEventListener('change', () => {
                ctx.debugFlags[key] = cb.checked;
                applyDebugFlags(ctx);
                const current = JSON.parse(localStorage.getItem(LS_DEBUG_KEY) ?? '{}') as Partial<DebugFlags>;
                current[key] = cb.checked;
                localStorage.setItem(LS_DEBUG_KEY, JSON.stringify(current));
            });
            lbl.append(cb, ' ' + label);
            panel.append(lbl);
        }
        const resetSave = document.createElement('button');
        resetSave.textContent = 'Reset saved world';
        resetSave.addEventListener('click', () => {
            persistence.reset();
            localStorage.removeItem('wildwest_tps');
            location.reload();
        });
        panel.append(resetSave);
        applyDebugFlags(ctx);
        document.body.appendChild(panel);
    }

    const spawnPoint = map.objects.find((o) => o.defId === BUILTIN_DEF_SPAWN_ID);
    const collisionWorld = new CollisionWorld(map.terrain, map.objects, map.objectDefs);
    const controls = new ThirdPersonControls(
        ctx.camera,
        ctx.renderer.domElement,
        map.terrain,
        character,
        collisionWorld,
        playerComponent,
        spawnPoint?.position
    );
    const holdables = new HoldableManager(ctx.scene, character, ctx.camera, map.objectDefs);
    const projectiles = new ProjectileManager(ctx.scene, collisionWorld);
    const npcs = new NpcManager(map, ctx, (instance) => {
        collisionWorld.updateInstance(instance);
        persistence.setInstanceTransform(instance.id, instance.position, instance.rotation);
    });
    if (persistence.heldDefId) holdables.equip(persistence.heldDefId);
    let scriptRuntime!: ScriptRuntime;
    scriptRuntime = new ScriptRuntime(
        map.objects,
        map.objectDefs,
        (command) => {
            const source = map.objects.find((object) => object.id === command.instanceId);
            if (!source) return;
            if (command.type === 'giveHoldable') {
                const def = map.objectDefs.find((candidate) => candidate.id === command.defId);
                if (def?.holdable && holdables.equip(def.id)) persistence.setHeldDefId(def.id);
                return;
            }
            if (command.type === 'moveNpc') {
                npcs.setTarget(command.instanceId, command.position, command.mode);
                return;
            }
            persistence.markInstanceDestroyed(source.id);
            removeObjectInstance(ctx, source.id);
            collisionWorld.removeInstance(source.id);
            map.objects = map.objects.filter((object) => object.id !== source.id);
            scriptRuntime.removeInstance(source.id);
        },
        (states) => persistence.setScriptStates(states),
        persistence.scriptStates,
    );
    window.addEventListener('beforeunload', () => {
        persistence.flush();
        scriptRuntime.dispose();
    });

    ctx.renderer.domElement.addEventListener('mousedown', (event) => {
        if (event.button === 0 && document.pointerLockElement === ctx.renderer.domElement) {
            holdables.tryFire(ctx.camera, projectiles);
        }
    });

    // --- Touch controls ---

    const JOYSTICK_MAX = 44;
    let joystickId = -1;
    let joystickCx = 0,
        joystickCy = 0;
    let lookId = -1;
    let lookPx = 0,
        lookPy = 0;

    function resetJoystick(): void {
        joystickBase.style.left = '';
        joystickBase.style.top = '';
        joystickThumb.style.transform = 'translate(-50%, -50%)';
        controls.setTouchMove(0, 0);
    }

    joystickZone.addEventListener(
        'touchstart',
        (e) => {
            e.preventDefault();
            for (let i = 0; i < e.changedTouches.length; i++) {
                const t = e.changedTouches[i]!;
                if (joystickId !== -1) continue;
                joystickId = t.identifier;
                joystickCx = t.clientX;
                joystickCy = t.clientY;
                joystickBase.style.left = t.clientX + 'px';
                joystickBase.style.top = t.clientY + 'px';
                joystickBase.style.display = 'block';
                controls.activateTouch();
            }
        },
        { passive: false }
    );

    joystickZone.addEventListener(
        'touchmove',
        (e) => {
            e.preventDefault();
            for (let i = 0; i < e.changedTouches.length; i++) {
                const t = e.changedTouches[i]!;
                if (t.identifier !== joystickId) continue;
                const dx = t.clientX - joystickCx;
                const dy = t.clientY - joystickCy;
                const len = Math.sqrt(dx * dx + dy * dy);
                const clamped = Math.min(len, JOYSTICK_MAX);
                const nx = len > 0 ? dx / len : 0;
                const ny = len > 0 ? dy / len : 0;
                joystickThumb.style.transform = `translate(calc(-50% + ${nx * clamped}px), calc(-50% + ${
                    ny * clamped
                }px))`;
                const mag = Math.min(len / JOYSTICK_MAX, 1);
                controls.setTouchMove(nx * mag, -ny * mag);
            }
        },
        { passive: false }
    );

    function onJoystickEnd(e: TouchEvent): void {
        for (let i = 0; i < e.changedTouches.length; i++) {
            if (e.changedTouches[i]!.identifier !== joystickId) continue;
            joystickId = -1;
            resetJoystick();
        }
    }
    joystickZone.addEventListener('touchend', onJoystickEnd, { passive: false });
    joystickZone.addEventListener('touchcancel', onJoystickEnd, { passive: false });

    lookZone.addEventListener(
        'touchstart',
        (e) => {
            e.preventDefault();
            for (let i = 0; i < e.changedTouches.length; i++) {
                const t = e.changedTouches[i]!;
                if (lookId !== -1) continue;
                lookId = t.identifier;
                lookPx = t.clientX;
                lookPy = t.clientY;
                controls.activateTouch();
            }
        },
        { passive: false }
    );

    lookZone.addEventListener(
        'touchmove',
        (e) => {
            e.preventDefault();
            for (let i = 0; i < e.changedTouches.length; i++) {
                const t = e.changedTouches[i]!;
                if (t.identifier !== lookId) continue;
                controls.addLookDelta(t.clientX - lookPx, t.clientY - lookPy);
                lookPx = t.clientX;
                lookPy = t.clientY;
            }
        },
        { passive: false }
    );

    function onLookEnd(e: TouchEvent): void {
        for (let i = 0; i < e.changedTouches.length; i++) {
            if (e.changedTouches[i]!.identifier === lookId) lookId = -1;
        }
    }
    lookZone.addEventListener('touchend', onLookEnd, { passive: false });
    lookZone.addEventListener('touchcancel', onLookEnd, { passive: false });

    btnJump.addEventListener(
        'touchstart',
        (e) => {
            e.preventDefault();
            controls.triggerJump();
            controls.activateTouch();
        },
        { passive: false }
    );

    btnFire.addEventListener(
        'touchstart',
        (e) => {
            e.preventDefault();
            holdables.tryFire(ctx.camera, projectiles);
            controls.activateTouch();
        },
        { passive: false }
    );

    // --- HUD: instructions ---
    let instructionsHidden = false;

    // --- HUD: region name ---
    let currentRegionIdx = -1;
    let regionHideTimeoutId = 0;

    // --- HUD: stats ---
    let smoothFps = 60;

    // --- Render loop ---
    let lastTime = performance.now();
    function frame(): void {
        requestAnimationFrame(frame);
        const now = performance.now();
        const delta = Math.min((now - lastTime) / 1000, 0.1);
        lastTime = now;

        controls.update(delta);
        npcs.update(delta);
        holdables.update(delta);
        projectiles.update(delta);
        scriptRuntime.update(delta, controls.getPosition(), holdables.heldDefId, map.objects);
        reticle.classList.toggle('visible', holdables.isHoldingGun);

        if (!instructionsHidden && controls.isLocked()) {
            instructionsHidden = true;
            instructions?.classList.add('hidden');
        }

        const pos = character.group.position;
        const { width, depth, cellSize, regionMap } = map.terrain;
        const halfW = ((width - 1) * cellSize) / 2;
        const halfD = ((depth - 1) * cellSize) / 2;
        const gx = Math.max(0, Math.min(width - 1, Math.round((pos.x + halfW) / cellSize)));
        const gz = Math.max(0, Math.min(depth - 1, Math.round((pos.z + halfD) / cellSize)));
        const newRegionIdx = regionMap[gz * width + gx] ?? -1;
        if (newRegionIdx !== currentRegionIdx) {
            currentRegionIdx = newRegionIdx;
            clearTimeout(regionHideTimeoutId);
            if (newRegionIdx >= 0 && newRegionIdx < map.regions.length) {
                regionEl.textContent = map.regions[newRegionIdx]!.name ?? '';
                regionEl.style.opacity = '1';
                regionHideTimeoutId = window.setTimeout(() => {
                    regionEl.style.opacity = '0';
                }, 3000);
            } else {
                regionEl.style.opacity = '0';
            }
        }

        renderFrame(ctx);

        if (delta > 0) smoothFps += (1 / delta - smoothFps) * (1 - Math.exp(-delta * 4));
        const calls = ctx.renderer.info.render.calls;
        const tris = ctx.renderer.info.render.triangles;
        statsEl.textContent = `${Math.round(smoothFps)} fps | ${calls} draw | ${
            tris >= 1000 ? (tris / 1000).toFixed(0) + 'k' : tris
        } tris`;
    }
    requestAnimationFrame(() => {
        const loading = document.getElementById('loading');
        if (loading) {
            loading.style.opacity = '0';
            loading.addEventListener('transitionend', () => loading.remove(), { once: true });
        }
    });
    frame();
}

main().catch(console.error);
