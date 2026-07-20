/*
 * Copyright (c) 2026 Bastiaan van der Plaat
 *
 * SPDX-License-Identifier: MIT
 */

import * as THREE from 'three';
import { fbxLoader } from './fbx.ts';
import type {
    CollisionBoxComponent,
    CollisionCapsuleComponent,
    CollisionSphereComponent,
    Component,
    FbxModelComponent,
    NpcComponent,
    GameMap,
    Light,
    ObjectDef,
    ObjectInstance,
    Region,
    Sky,
    Terrain,
} from './types.ts';
import {
    BUILTIN_DEF_SPAWN_ID,
    BUILTIN_DEF_POINT_ID,
    BUILTIN_DEF_CIRCLE_ID,
    BUILTIN_DEF_SPLINE_ID,
    BUILTIN_DEF_POLYGON_ID,
} from './builtins.ts';

const BUILTIN_IDS = new Set([
    BUILTIN_DEF_SPAWN_ID,
    BUILTIN_DEF_POINT_ID,
    BUILTIN_DEF_CIRCLE_ID,
    BUILTIN_DEF_SPLINE_ID,
    BUILTIN_DEF_POLYGON_ID,
]);

// --- Terrain splatmap ---

export function createSplatMap(terrain: Terrain): THREE.DataTexture {
    const { width, depth, layerWeights } = terrain;
    const data = new Uint8Array(width * depth * 4);
    for (let i = 0; i < width * depth; i++) {
        data[i * 4 + 0] = Math.round((layerWeights[0]?.[i] ?? 0) * 255);
        data[i * 4 + 1] = Math.round((layerWeights[1]?.[i] ?? 0) * 255);
        data[i * 4 + 2] = Math.round((layerWeights[2]?.[i] ?? 0) * 255);
        data[i * 4 + 3] = Math.round((layerWeights[3]?.[i] ?? 0) * 255);
    }
    const tex = new THREE.DataTexture(data, width, depth, THREE.RGBAFormat);
    tex.magFilter = THREE.LinearFilter;
    tex.minFilter = THREE.LinearFilter;
    tex.flipY = false;
    tex.needsUpdate = true;
    return tex;
}

export function updateTerrainSplatMap(splatMap: THREE.DataTexture, terrain: Terrain): void {
    const { width, depth, layerWeights } = terrain;
    const data = splatMap.image.data as Uint8Array;
    for (let i = 0; i < width * depth; i++) {
        data[i * 4 + 0] = Math.round((layerWeights[0]?.[i] ?? 0) * 255);
        data[i * 4 + 1] = Math.round((layerWeights[1]?.[i] ?? 0) * 255);
        data[i * 4 + 2] = Math.round((layerWeights[2]?.[i] ?? 0) * 255);
        data[i * 4 + 3] = Math.round((layerWeights[3]?.[i] ?? 0) * 255);
    }
    splatMap.needsUpdate = true;
}

// --- Region overlay ---

const REGION_COLORS = [
    [220, 80, 80],
    [80, 200, 80],
    [80, 130, 220],
    [220, 200, 60],
    [200, 80, 200],
    [60, 200, 200],
    [220, 140, 60],
    [150, 80, 220],
];

export function createRegionOverlayTex(terrain: Terrain): THREE.DataTexture {
    const { width, depth } = terrain;
    const data = new Uint8Array(width * depth * 4);
    const tex = new THREE.DataTexture(data, width, depth, THREE.RGBAFormat);
    tex.magFilter = THREE.NearestFilter;
    tex.minFilter = THREE.NearestFilter;
    tex.flipY = false;
    tex.needsUpdate = true;
    return tex;
}

export function updateRegionOverlay(tex: THREE.DataTexture, terrain: Terrain, regions: Region[]): void {
    const { width, depth, regionMap } = terrain;
    const data = tex.image.data as Uint8Array;
    for (let i = 0; i < width * depth; i++) {
        const ri = regionMap[i] ?? -1;
        if (ri < 0 || ri >= regions.length) {
            data[i * 4 + 0] = 0;
            data[i * 4 + 1] = 0;
            data[i * 4 + 2] = 0;
            data[i * 4 + 3] = 0;
        } else {
            const c = REGION_COLORS[ri % REGION_COLORS.length]!;
            data[i * 4 + 0] = c[0]!;
            data[i * 4 + 1] = c[1]!;
            data[i * 4 + 2] = c[2]!;
            data[i * 4 + 3] = 160;
        }
    }
    tex.needsUpdate = true;
}

// --- Texture cache ---

const textureCache = new Map<string, THREE.Texture>();
const textureLoader = new THREE.TextureLoader();

function loadTexture(path: string, repeatX = 1, repeatY = 1): THREE.Texture {
    const key = repeatX !== 1 || repeatY !== 1 ? `${path}@${repeatX}x${repeatY}` : path;
    let tex = textureCache.get(key);
    if (!tex) {
        tex = textureLoader.load(path);
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.magFilter = THREE.NearestFilter;
        tex.minFilter = THREE.NearestMipmapLinearFilter;
        if (repeatX !== 1 || repeatY !== 1) {
            tex.repeat.set(repeatX, repeatY);
            tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
        }
        textureCache.set(key, tex);
    }
    return tex;
}

export function invalidateTexture(path: string): void {
    for (const key of textureCache.keys()) {
        if (key === path || key.startsWith(`${path}@`)) textureCache.delete(key);
    }
}

// --- FBX model cache ---

const fbxCache = new Map<string, THREE.Group>();
const fbxPending = new Map<string, Promise<THREE.Group>>();

function loadFbxModel(path: string): Promise<THREE.Group> {
    const cached = fbxCache.get(path);
    if (cached) return Promise.resolve(cached.clone(true));
    const pending = fbxPending.get(path);
    if (pending) return pending.then((g) => g.clone(true));
    const p = new Promise<THREE.Group>((resolve, reject) => {
        fbxLoader.load(
            path,
            (obj) => {
                fbxCache.set(path, obj);
                fbxPending.delete(path);
                resolve(obj.clone(true));
            },
            undefined,
            reject,
        );
    });
    fbxPending.set(path, p);
    return p;
}

export function hasFbxComponent(def: ObjectDef): boolean {
    return def.components.some((c) => c.type === 'fbx' || c.type === 'npc');
}

export function waitForGroupLoads(group: THREE.Group): Promise<void> {
    const promises: Promise<void>[] = [];
    group.traverse((obj) => {
        const p = obj.userData['fbxLoadPromise'] as Promise<void> | undefined;
        if (p) promises.push(p);
        const npc = obj.userData['npcLoadPromise'] as Promise<void> | undefined;
        if (npc) promises.push(npc);
    });
    return Promise.all(promises).then(() => undefined);
}

// --- Sky ---

export function applySky(scene: THREE.Scene, sky: Sky): void {
    const color = new THREE.Color(sky.color);
    if (sky.texture) {
        const tex = textureLoader.load(sky.texture);
        tex.mapping = THREE.EquirectangularReflectionMapping;
        tex.colorSpace = THREE.SRGBColorSpace;
        scene.background = tex;
    } else {
        scene.background = color;
    }
    scene.fog = new THREE.FogExp2(color.getHex(), 0.001);
}

// --- Light ---

export function applyLight(
    ambientLight: THREE.AmbientLight,
    sunLight: THREE.DirectionalLight,
    renderer: THREE.WebGLRenderer,
    light: Light,
): void {
    ambientLight.color.set(light.ambientColor);
    ambientLight.intensity = light.ambientIntensity;
    sunLight.color.set(light.sunColor);
    sunLight.intensity = light.sunIntensity;
    sunLight.shadow.intensity = 1;
    sunLight.position.set(light.sunPosition[0], light.sunPosition[1], light.sunPosition[2]);
    // Store sun offset so renderFrame can translate it with the camera while keeping the same direction
    sunLight.userData['sunOffsetX'] = light.sunPosition[0];
    sunLight.userData['sunOffsetY'] = light.sunPosition[1];
    sunLight.userData['sunOffsetZ'] = light.sunPosition[2];
    sunLight.castShadow = light.shadows;
    renderer.shadowMap.enabled = light.shadows;
}

// --- Terrain ---

export function buildTerrainMesh(terrain: Terrain, splatMap: THREE.DataTexture): THREE.Mesh {
    const { width, depth, cellSize, heights } = terrain;
    const geo = new THREE.PlaneGeometry(width * cellSize, depth * cellSize, width - 1, depth - 1);
    geo.rotateX(-Math.PI / 2);

    const pos = geo.attributes['position'] as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
        pos.setY(i, heights[i] ?? 0);
    }
    pos.needsUpdate = true;
    geo.computeVertexNormals();

    const tex = loadTexture(terrain.texture);
    tex.repeat.set((width / 4) * terrain.repeatX, (depth / 4) * terrain.repeatY);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;

    const dummyData = new Uint8Array([0, 0, 0, 255]);
    const dummyTex = new THREE.DataTexture(dummyData, 1, 1);
    dummyTex.needsUpdate = true;

    const layerTextures = [0, 1, 2, 3].map((i) => {
        const layer = terrain.layers[i];
        if (!layer) return dummyTex;
        const t = loadTexture(layer.texture);
        t.wrapS = t.wrapT = THREE.RepeatWrapping;
        return t;
    });

    // Scale to convert world XZ position to 0..1 splatmap UV
    const splatScale = new THREE.Vector2(1 / ((width - 1) * cellSize), 1 / ((depth - 1) * cellSize));

    const mat = new THREE.MeshLambertMaterial({ map: tex });
    mat.onBeforeCompile = (shader) => {
        shader.uniforms['splatMap'] = { value: splatMap };
        shader.uniforms['splatScale'] = { value: splatScale };
        for (let i = 0; i < 4; i++) {
            shader.uniforms[`layerMap${i}`] = { value: layerTextures[i] };
            const rx = terrain.layers[i]?.repeatX ?? 1;
            const ry = terrain.layers[i]?.repeatY ?? 1;
            shader.uniforms[`layerRepeat${i}`] = { value: new THREE.Vector2((width / 4) * rx, (depth / 4) * ry) };
        }

        // Derive splatmap UV from world XZ position (avoids PlaneGeometry UV flip issues)
        shader.vertexShader = `varying vec2 vSplatUv;\nuniform vec2 splatScale;\n` + shader.vertexShader;
        shader.vertexShader = shader.vertexShader.replace(
            `#include <begin_vertex>`,
            `#include <begin_vertex>\nvSplatUv = transformed.xz * splatScale + 0.5;`,
        );

        shader.fragmentShader =
            `varying vec2 vSplatUv;
uniform sampler2D splatMap;
uniform sampler2D layerMap0;
uniform sampler2D layerMap1;
uniform sampler2D layerMap2;
uniform sampler2D layerMap3;
uniform vec2 layerRepeat0;
uniform vec2 layerRepeat1;
uniform vec2 layerRepeat2;
uniform vec2 layerRepeat3;
` + shader.fragmentShader;

        shader.fragmentShader = shader.fragmentShader.replace(
            `#include <map_fragment>`,
            `#include <map_fragment>
{
    vec4 splat = texture2D(splatMap, vSplatUv);
    diffuseColor = mix(diffuseColor, texture2D(layerMap0, vSplatUv * layerRepeat0), splat.r);
    diffuseColor = mix(diffuseColor, texture2D(layerMap1, vSplatUv * layerRepeat1), splat.g);
    diffuseColor = mix(diffuseColor, texture2D(layerMap2, vSplatUv * layerRepeat2), splat.b);
    diffuseColor = mix(diffuseColor, texture2D(layerMap3, vSplatUv * layerRepeat3), splat.a);
}`,
        );
    };

    const mesh = new THREE.Mesh(geo, mat);
    mesh.receiveShadow = true;
    mesh.name = 'terrain';
    return mesh;
}

export function updateTerrainGeometry(mesh: THREE.Mesh, terrain: Terrain): void {
    const pos = (mesh.geometry as THREE.PlaneGeometry).attributes['position'] as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
        pos.setY(i, terrain.heights[i] ?? 0);
    }
    pos.needsUpdate = true;
    mesh.geometry.computeVertexNormals();
}

// Bilinear-interpolated terrain height at world XZ position
export function getTerrainY(terrain: Terrain, wx: number, wz: number): number {
    const { width, depth, cellSize, heights } = terrain;
    const halfW = ((width - 1) * cellSize) / 2;
    const halfD = ((depth - 1) * cellSize) / 2;
    const lx = (wx + halfW) / cellSize;
    const lz = (wz + halfD) / cellSize;
    const x0 = Math.max(0, Math.min(width - 2, Math.floor(lx)));
    const z0 = Math.max(0, Math.min(depth - 2, Math.floor(lz)));
    const fx = lx - x0;
    const fz = lz - z0;
    const h00 = heights[z0 * width + x0] ?? 0;
    const h10 = heights[z0 * width + x0 + 1] ?? 0;
    const h01 = heights[(z0 + 1) * width + x0] ?? 0;
    const h11 = heights[(z0 + 1) * width + x0 + 1] ?? 0;
    return h00 * (1 - fx) * (1 - fz) + h10 * fx * (1 - fz) + h01 * (1 - fx) * fz + h11 * fx * fz;
}

export function rebuildTerrain(ctx: RendererContext, terrain: Terrain): void {
    ctx.scene.remove(ctx.terrainMesh);
    ctx.terrainMesh.geometry.dispose();
    ctx.terrainSplatMap.dispose();
    ctx.terrainSplatMap = createSplatMap(terrain);
    ctx.terrainMesh = buildTerrainMesh(terrain, ctx.terrainSplatMap);
    ctx.scene.add(ctx.terrainMesh);
    ctx.regionOverlayTex.dispose();
    ctx.regionOverlayTex = createRegionOverlayTex(terrain);
}

// --- Object instances ---

export interface NpcVisualRuntime {
    mixer: THREE.AnimationMixer;
    actions: Map<'idle' | 'walk' | 'run', THREE.AnimationAction>;
    current: 'idle' | 'walk' | 'run';
}

function animationForModel(clip: THREE.AnimationClip, model: THREE.Object3D): THREE.AnimationClip {
    const result = clip.clone();
    const nodeNames = new Set<string>();
    model.traverse((object) => nodeNames.add(object.name));
    result.tracks = result.tracks.filter((track) => {
        const nodeName = track.name.slice(0, track.name.indexOf('.'));
        return nodeNames.has(nodeName) && !track.name.endsWith('.position') && !track.name.endsWith('.scale');
    });
    return result;
}

function buildNpcMesh(comp: NpcComponent): THREE.Group {
    const container = new THREE.Group();
    container.position.fromArray(comp.position);
    container.rotation.fromArray(comp.rotation);
    container.scale.fromArray(comp.scale);
    if (!comp.model) return container;
    const animationPaths = [comp.idleAnimation, comp.walkAnimation, comp.runAnimation] as const;
    const promise = Promise.all([
        fbxLoader.loadAsync(comp.model),
        ...animationPaths.map((path) => (path ? fbxLoader.loadAsync(path) : Promise.resolve(null))),
    ])
        .then(([model, idleSource, walkSource, runSource]) => {
            if (comp.texture) {
                const texture = loadTexture(comp.texture);
                model.traverse((child) => {
                    if (child instanceof THREE.Mesh || child instanceof THREE.SkinnedMesh) {
                        child.material = new THREE.MeshLambertMaterial({ map: texture });
                        child.castShadow = true;
                        child.frustumCulled = false;
                    }
                });
            } else {
                model.traverse((child) => {
                    if (child instanceof THREE.Mesh || child instanceof THREE.SkinnedMesh) {
                        child.castShadow = true;
                        child.frustumCulled = false;
                    }
                });
            }
            container.add(model);
            const mixer = new THREE.AnimationMixer(model);
            const actions = new Map<'idle' | 'walk' | 'run', THREE.AnimationAction>();
            const sources = { idle: idleSource, walk: walkSource, run: runSource } as const;
            for (const state of ['idle', 'walk', 'run'] as const) {
                const clip = sources[state]?.animations[0] ?? (state === 'idle' ? model.animations[0] : undefined);
                if (clip) actions.set(state, mixer.clipAction(animationForModel(clip, model)));
            }
            const idle = actions.get('idle') ?? actions.get('walk') ?? actions.get('run');
            actions.get('walk')?.setEffectiveTimeScale(comp.walkAnimationSpeed);
            actions.get('run')?.setEffectiveTimeScale(comp.runAnimationSpeed);
            idle?.play();
            container.userData['npcRuntime'] = {
                mixer,
                actions,
                current: actions.get('idle') ? 'idle' : actions.get('walk') ? 'walk' : 'run',
            } satisfies NpcVisualRuntime;
        })
        .catch((error: unknown) => console.error(`Failed to load NPC ${comp.model}:`, error));
    container.userData['npcLoadPromise'] = promise;
    return container;
}

function buildComponentMesh(comp: Component): THREE.Object3D | null {
    if (comp.type === 'collision-box' || comp.type === 'collision-sphere' || comp.type === 'collision-capsule') {
        return null;
    }
    if (comp.type === 'cube') {
        const tex = loadTexture(comp.texture, comp.repeatX, comp.repeatY);
        const geo = new THREE.BoxGeometry(1, 1, 1);
        // alphaMap intentionally omitted: the PNG's own alpha channel handles transparency via alphaTest
        const mat = new THREE.MeshLambertMaterial({
            map: tex,
            transparent: comp.transparent,
            alphaTest: comp.transparent ? 0.5 : 0,
        });
        const mesh = new THREE.Mesh(geo, mat);
        mesh.position.set(comp.position[0], comp.position[1], comp.position[2]);
        mesh.rotation.set(comp.rotation[0], comp.rotation[1], comp.rotation[2]);
        mesh.scale.set(comp.scale[0], comp.scale[1], comp.scale[2]);
        mesh.castShadow = true;
        if (comp.transparent) {
            mesh.customDepthMaterial = new THREE.MeshDepthMaterial({
                depthPacking: THREE.RGBADepthPacking,
                alphaMap: tex,
                alphaTest: 0.5,
            });
        }
        return mesh;
    } else if (comp.type === 'plane') {
        const tex = loadTexture(comp.texture, comp.repeatX, comp.repeatY);
        const geo = new THREE.PlaneGeometry(1, 1);
        const mat = new THREE.MeshLambertMaterial({
            map: tex,
            transparent: comp.transparent,
            alphaTest: comp.transparent ? 0.5 : 0,
            side: THREE.DoubleSide,
        });
        const mesh = new THREE.Mesh(geo, mat);
        mesh.position.set(comp.position[0], comp.position[1], comp.position[2]);
        mesh.rotation.set(comp.rotation[0], comp.rotation[1], comp.rotation[2]);
        mesh.scale.set(comp.scale[0], comp.scale[1], 1);
        mesh.castShadow = true;
        if (comp.transparent) {
            mesh.customDepthMaterial = new THREE.MeshDepthMaterial({
                depthPacking: THREE.RGBADepthPacking,
                alphaMap: tex,
                alphaTest: 0.5,
            });
        }
        return mesh;
    } else if (comp.type === 'cylinder') {
        const tex = loadTexture(comp.texture, comp.repeatX, comp.repeatY);
        const geo = new THREE.CylinderGeometry(0.5, 0.5, 1, 16);
        const mat = new THREE.MeshLambertMaterial({
            map: tex,
            transparent: comp.transparent,
            alphaTest: comp.transparent ? 0.5 : 0,
        });
        const mesh = new THREE.Mesh(geo, mat);
        mesh.position.set(comp.position[0], comp.position[1], comp.position[2]);
        mesh.rotation.set(comp.rotation[0], comp.rotation[1], comp.rotation[2]);
        mesh.scale.set(comp.scale[0], comp.scale[1], comp.scale[2]);
        mesh.castShadow = true;
        return mesh;
    } else if (comp.type === 'sphere') {
        const tex = loadTexture(comp.texture, comp.repeatX, comp.repeatY);
        const geo = new THREE.SphereGeometry(0.5, 16, 12);
        const mat = new THREE.MeshLambertMaterial({
            map: tex,
            transparent: comp.transparent,
            alphaTest: comp.transparent ? 0.5 : 0,
        });
        const mesh = new THREE.Mesh(geo, mat);
        mesh.position.set(comp.position[0], comp.position[1], comp.position[2]);
        mesh.rotation.set(comp.rotation[0], comp.rotation[1], comp.rotation[2]);
        mesh.scale.set(comp.scale[0], comp.scale[1], comp.scale[2]);
        mesh.castShadow = true;
        return mesh;
    } else if (comp.type === 'sprite') {
        // Sprite: fully spherical camera facing (all axes)
        const tex = loadTexture(comp.texture, comp.repeatX, comp.repeatY);
        const geo = new THREE.PlaneGeometry(1, 1);
        const mat = new THREE.MeshLambertMaterial({
            map: tex,
            transparent: comp.transparent,
            alphaTest: comp.transparent ? 0.5 : 0,
        });
        const mesh = new THREE.Mesh(geo, mat);
        mesh.position.set(comp.position[0], comp.position[1], comp.position[2]);
        mesh.scale.set(comp.scale[0], comp.scale[1], 1);
        mesh.castShadow = true;
        mesh.customDepthMaterial = new THREE.MeshDepthMaterial({
            depthPacking: THREE.RGBADepthPacking,
            alphaMap: tex,
            alphaTest: comp.transparent ? 0.5 : 0,
            side: THREE.DoubleSide,
        });
        mesh.onBeforeRender = (_r, _s, camera) => {
            // Skip shadow pass (OrthographicCamera) - keep the orientation from the last main pass
            if (!(camera instanceof THREE.PerspectiveCamera)) return;
            mesh.lookAt(camera.position);
        };
        return mesh;
    } else if (comp.type === 'npc') {
        return buildNpcMesh(comp);
    } else if (comp.type === 'fbx') {
        const container = new THREE.Group();
        container.position.set(comp.position[0], comp.position[1], comp.position[2]);
        container.rotation.set(comp.rotation[0], comp.rotation[1], comp.rotation[2]);
        container.scale.set(comp.scale[0], comp.scale[1], comp.scale[2]);
        if (comp.model) {
            const loadPromise = loadFbxModel(comp.model)
                .then((fbxGroup) => {
                    if (comp.texture) {
                        const tex = loadTexture(comp.texture, comp.repeatX, comp.repeatY);
                        fbxGroup.traverse((child) => {
                            if (child instanceof THREE.Mesh) {
                                child.material = new THREE.MeshLambertMaterial({ map: tex });
                                child.castShadow = true;
                            }
                        });
                    } else {
                        fbxGroup.traverse((child) => {
                            if (child instanceof THREE.Mesh) child.castShadow = true;
                        });
                    }
                    container.add(fbxGroup);
                    // Compute and cache world-space bbox on the instance group for fast ray pre-filtering
                    const instGroup = container.parent;
                    if (instGroup) {
                        instGroup.updateWorldMatrix(true, true);
                        const bbox = instGroup.userData['bbox'] as THREE.Box3 | undefined;
                        if (bbox) bbox.setFromObject(instGroup);
                        else instGroup.userData['bbox'] = new THREE.Box3().setFromObject(instGroup);
                    }
                })
                .catch(() => {
                    /* model not found, leave container empty */
                });
            container.userData['fbxLoadPromise'] = loadPromise;
        }
        return container;
    } else {
        // Billboard: cylindrical Y-axis facing (stays upright, only yaws toward camera)
        const tex = loadTexture(comp.texture, comp.repeatX, comp.repeatY);
        const geo = new THREE.PlaneGeometry(1, 1);
        const mat = new THREE.MeshLambertMaterial({
            map: tex,
            transparent: comp.transparent,
            alphaTest: comp.transparent ? 0.5 : 0,
        });
        const mesh = new THREE.Mesh(geo, mat);
        mesh.position.set(comp.position[0], comp.position[1], comp.position[2]);
        mesh.scale.set(comp.scale[0], comp.scale[1], 1);
        mesh.castShadow = true;
        mesh.customDepthMaterial = new THREE.MeshDepthMaterial({
            depthPacking: THREE.RGBADepthPacking,
            alphaMap: tex,
            alphaTest: comp.transparent ? 0.5 : 0,
            side: THREE.DoubleSide,
        });
        mesh.onBeforeRender = (_r, _s, camera) => {
            // Skip shadow pass (OrthographicCamera) - keep the orientation from the last main pass
            if (!(camera instanceof THREE.PerspectiveCamera)) return;
            mesh.getWorldPosition(_bbWorldPos);
            mesh.rotation.y = Math.atan2(camera.position.x - _bbWorldPos.x, camera.position.z - _bbWorldPos.z);
        };
        return mesh;
    }
}

const _collisionMat = new THREE.LineBasicMaterial({ color: 0x00ffff });

export function buildCollisionWireframe(
    comp: CollisionBoxComponent | CollisionSphereComponent | CollisionCapsuleComponent,
): THREE.Object3D {
    let geo: THREE.BufferGeometry;
    if (comp.type === 'collision-box') {
        // Use unit box so mesh.scale === comp.size and the scale tool persists correctly.
        geo = new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1));
    } else if (comp.type === 'collision-sphere') {
        geo = new THREE.EdgesGeometry(new THREE.SphereGeometry(1, 12, 8));
    } else {
        geo = new THREE.EdgesGeometry(new THREE.CapsuleGeometry(1, comp.height / Math.max(comp.radius, 0.001), 4, 8));
    }
    const wf = new THREE.LineSegments(geo, _collisionMat);
    wf.position.set(comp.position[0], comp.position[1], comp.position[2]);
    if (comp.type === 'collision-box') {
        wf.rotation.set(comp.rotation[0], comp.rotation[1], comp.rotation[2]);
        wf.scale.set(comp.size[0], comp.size[1], comp.size[2]);
    } else if (comp.type === 'collision-sphere') {
        wf.scale.setScalar(comp.radius);
    } else {
        wf.scale.setScalar(comp.radius);
    }
    return wf;
}

export function isAutoRotatedDef(def: ObjectDef): boolean {
    return def.components.length > 0 && def.components.every((c) => c.type === 'billboard' || c.type === 'sprite');
}

// --- Instanced rendering ---

export interface InstancedDefData {
    meshes: THREE.InstancedMesh[];
    compAutoRotate: Array<'none' | 'billboard' | 'sprite'>;
    slots: Map<string, number>;
    reverseSlots: Map<number, string>;
    freeSlots: number[];
    capacity: number;
}

const _iPos = new THREE.Vector3();
const _iQuat = new THREE.Quaternion();
const _iScl = new THREE.Vector3();
const _iMat = new THREE.Matrix4();
const _iLookAt = new THREE.Matrix4();
const _iEuler = new THREE.Euler();
const _iUp = new THREE.Vector3(0, 1, 0);
const _zeroScale = new THREE.Matrix4().makeScale(0, 0, 0);
const _bbWorldPos = new THREE.Vector3();

type VisualComponent = Exclude<Component, CollisionBoxComponent | CollisionSphereComponent | CollisionCapsuleComponent>;

function compLocalMatrix(comp: VisualComponent): THREE.Matrix4 {
    const pos = new THREE.Vector3(comp.position[0], comp.position[1], comp.position[2]);
    let rot: THREE.Quaternion;
    let scl: THREE.Vector3;
    if (comp.type === 'billboard' || comp.type === 'sprite') {
        rot = new THREE.Quaternion();
        scl = new THREE.Vector3(comp.scale[0], comp.scale[1], 1);
    } else if (comp.type === 'sphere') {
        rot = new THREE.Quaternion().setFromEuler(
            new THREE.Euler(comp.rotation[0], comp.rotation[1], comp.rotation[2]),
        );
        scl = new THREE.Vector3(comp.scale[0], comp.scale[0], comp.scale[0]);
    } else if (comp.type === 'plane') {
        rot = new THREE.Quaternion().setFromEuler(
            new THREE.Euler(comp.rotation[0], comp.rotation[1], comp.rotation[2]),
        );
        scl = new THREE.Vector3(comp.scale[0], comp.scale[1], 1);
    } else {
        // cube, cylinder, fbx
        rot = new THREE.Quaternion().setFromEuler(
            new THREE.Euler(comp.rotation[0], comp.rotation[1], comp.rotation[2]),
        );
        scl = new THREE.Vector3(comp.scale[0], comp.scale[1], comp.scale[2]);
    }
    return new THREE.Matrix4().compose(pos, rot, scl);
}

function buildInstancedMeshForComp(
    comp: Exclude<VisualComponent, FbxModelComponent | NpcComponent>,
    capacity: number,
    defId: string,
): THREE.InstancedMesh {
    let geo: THREE.BufferGeometry;
    let mat: THREE.Material;
    if (comp.type === 'cube') {
        geo = new THREE.BoxGeometry(1, 1, 1);
        mat = new THREE.MeshLambertMaterial({
            map: loadTexture(comp.texture, comp.repeatX, comp.repeatY),
            transparent: comp.transparent,
            alphaTest: comp.transparent ? 0.5 : 0,
        });
    } else if (comp.type === 'plane') {
        geo = new THREE.PlaneGeometry(1, 1);
        mat = new THREE.MeshLambertMaterial({
            map: loadTexture(comp.texture, comp.repeatX, comp.repeatY),
            transparent: comp.transparent,
            alphaTest: comp.transparent ? 0.5 : 0,
            side: THREE.DoubleSide,
        });
    } else if (comp.type === 'cylinder') {
        geo = new THREE.CylinderGeometry(0.5, 0.5, 1, 16);
        mat = new THREE.MeshLambertMaterial({
            map: loadTexture(comp.texture, comp.repeatX, comp.repeatY),
            transparent: comp.transparent,
            alphaTest: comp.transparent ? 0.5 : 0,
        });
    } else if (comp.type === 'sphere') {
        geo = new THREE.SphereGeometry(0.5, 16, 12);
        mat = new THREE.MeshLambertMaterial({
            map: loadTexture(comp.texture, comp.repeatX, comp.repeatY),
            transparent: comp.transparent,
            alphaTest: comp.transparent ? 0.5 : 0,
        });
    } else {
        geo = new THREE.PlaneGeometry(1, 1);
        mat = new THREE.MeshLambertMaterial({
            map: loadTexture(comp.texture, comp.repeatX, comp.repeatY),
            transparent: comp.transparent,
            alphaTest: comp.transparent ? 0.5 : 0,
            side: THREE.DoubleSide,
        });
    }
    geo.applyMatrix4(compLocalMatrix(comp));
    const imesh = new THREE.InstancedMesh(geo, mat, capacity);
    imesh.castShadow = true;
    imesh.receiveShadow = !comp.transparent;
    imesh.userData['defId'] = defId;
    imesh.count = 0;
    for (let i = 0; i < capacity; i++) imesh.setMatrixAt(i, _zeroScale);
    imesh.instanceMatrix.needsUpdate = true;
    return imesh;
}

function makeInstanceMatrix(instance: ObjectInstance): THREE.Matrix4 {
    return new THREE.Matrix4().compose(
        new THREE.Vector3(instance.position[0], instance.position[1], instance.position[2]),
        new THREE.Quaternion().setFromEuler(
            new THREE.Euler(instance.rotation?.[0] ?? 0, instance.rotation?.[1] ?? 0, instance.rotation?.[2] ?? 0),
        ),
        new THREE.Vector3(instance.scale?.[0] ?? 1, instance.scale?.[1] ?? 1, instance.scale?.[2] ?? 1),
    );
}

function isVisualComp(c: Component): c is Exclude<VisualComponent, FbxModelComponent | NpcComponent> {
    return (
        c.type !== 'fbx' &&
        c.type !== 'npc' &&
        c.type !== 'collision-box' &&
        c.type !== 'collision-sphere' &&
        c.type !== 'collision-capsule'
    );
}

function createInstancedDef(scene: THREE.Scene, def: ObjectDef, capacity: number): InstancedDefData {
    const nonFbxComps = def.components.filter(isVisualComp);
    const meshes = nonFbxComps.map((comp) => {
        const m = buildInstancedMeshForComp(comp, capacity, def.id);
        scene.add(m);
        return m;
    });
    return {
        meshes,
        compAutoRotate: nonFbxComps.map((c) =>
            c.type === 'billboard' ? 'billboard' : c.type === 'sprite' ? 'sprite' : 'none',
        ),
        slots: new Map(),
        reverseSlots: new Map(),
        freeSlots: [],
        capacity,
    };
}

function growInstancedDef(scene: THREE.Scene, data: InstancedDefData, def: ObjectDef): void {
    const newCap = data.capacity * 2 + 16;
    const nonFbxComps = def.components.filter(isVisualComp);
    for (let ci = 0; ci < data.meshes.length; ci++) {
        const old = data.meshes[ci]!;
        const n = buildInstancedMeshForComp(nonFbxComps[ci]!, newCap, def.id);
        const tmp = new THREE.Matrix4();
        for (let s = 0; s < data.capacity; s++) {
            old.getMatrixAt(s, tmp);
            n.setMatrixAt(s, tmp);
        }
        n.count = old.count;
        n.instanceMatrix.needsUpdate = true;
        scene.remove(old);
        old.geometry.dispose();
        scene.add(n);
        data.meshes[ci] = n;
    }
    data.capacity = newCap;
}

export function addObjectInstance(ctx: RendererContext, def: ObjectDef, instance: ObjectInstance): void {
    const isFbx = hasFbxComponent(def);
    if (!isFbx) {
        let data = ctx.instancedDefs.get(def.id);
        if (!data) {
            data = createInstancedDef(ctx.scene, def, 16);
            ctx.instancedDefs.set(def.id, data);
        }
        let slot: number;
        if (data.freeSlots.length > 0) {
            slot = data.freeSlots.pop()!;
        } else {
            if (data.slots.size >= data.capacity) growInstancedDef(ctx.scene, data, def);
            slot = data.slots.size;
            for (const m of data.meshes) m.count = Math.max(m.count, slot + 1);
        }
        data.slots.set(instance.id, slot);
        data.reverseSlots.set(slot, instance.id);
        const mat = makeInstanceMatrix(instance);
        for (const m of data.meshes) {
            m.setMatrixAt(slot, mat);
            m.instanceMatrix.needsUpdate = true;
        }
    }
    const group = buildObjectGroup(def, instance);
    group.visible = isFbx;
    ctx.scene.add(group);
    ctx.objectGroups.set(instance.id, group);
}

export function removeObjectInstance(ctx: RendererContext, instanceId: string): void {
    const group = ctx.objectGroups.get(instanceId);
    if (group) {
        ctx.scene.remove(group);
        ctx.objectGroups.delete(instanceId);
    }
    const collisionOverlay = ctx.collisionGroup.children.find(
        (child) => child.userData['instanceId'] === instanceId,
    );
    if (collisionOverlay) ctx.collisionGroup.remove(collisionOverlay);
    for (const [, data] of ctx.instancedDefs) {
        const slot = data.slots.get(instanceId);
        if (slot !== undefined) {
            for (const m of data.meshes) {
                m.setMatrixAt(slot, _zeroScale);
                m.instanceMatrix.needsUpdate = true;
            }
            data.slots.delete(instanceId);
            data.reverseSlots.delete(slot);
            data.freeSlots.push(slot);
            break;
        }
    }
}

export function syncObjectToInstanced(ctx: RendererContext, instanceId: string): void {
    const group = ctx.objectGroups.get(instanceId);
    if (!group) return;
    _iMat.compose(group.position, group.quaternion, group.scale);
    for (const [, data] of ctx.instancedDefs) {
        const slot = data.slots.get(instanceId);
        if (slot !== undefined) {
            for (const m of data.meshes) {
                m.setMatrixAt(slot, _iMat);
                m.instanceMatrix.needsUpdate = true;
            }
            return;
        }
    }
}

export function setObjectSelected(ctx: RendererContext, instanceId: string, selected: boolean): void {
    const group = ctx.objectGroups.get(instanceId);
    if (!group) return;
    // Built-in and FBX groups are always visible - they have no instanced counterpart
    if (group.userData['isBuiltin'] || group.userData['isFbx']) return;
    if (selected) {
        group.visible = true;
        for (const [, data] of ctx.instancedDefs) {
            const slot = data.slots.get(instanceId);
            if (slot !== undefined) {
                for (const m of data.meshes) {
                    m.setMatrixAt(slot, _zeroScale);
                    m.instanceMatrix.needsUpdate = true;
                }
                return;
            }
        }
    } else {
        group.visible = false;
        _iMat.compose(group.position, group.quaternion, group.scale);
        for (const [, data] of ctx.instancedDefs) {
            const slot = data.slots.get(instanceId);
            if (slot !== undefined) {
                for (const m of data.meshes) {
                    m.setMatrixAt(slot, _iMat);
                    m.instanceMatrix.needsUpdate = true;
                }
                return;
            }
        }
    }
}

// ---- Built-in placeholder objects ----

const _builtinMatSpawn = new THREE.MeshBasicMaterial({ color: 0xffdd00, depthTest: false, depthWrite: false });
const _builtinMatShape = new THREE.MeshBasicMaterial({ color: 0xff6600, depthTest: false, depthWrite: false });
const _builtinLineMatShape = new THREE.LineBasicMaterial({ color: 0xff6600, depthTest: false, depthWrite: false });
const _builtinFillMatPolygon = new THREE.MeshBasicMaterial({
    color: 0xff6600,
    transparent: true,
    opacity: 0.18,
    side: THREE.DoubleSide,
    depthWrite: false,
    depthTest: false,
});

export function buildBuiltinGroup(instance: ObjectInstance): THREE.Group {
    const group = new THREE.Group();
    group.position.set(instance.position[0], instance.position[1], instance.position[2]);
    group.userData['instanceId'] = instance.id;
    group.userData['isBuiltin'] = true;
    group.userData['defId'] = instance.defId;

    switch (instance.defId) {
        case BUILTIN_DEF_SPAWN_ID: {
            const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 1.0, 8), _builtinMatSpawn);
            shaft.position.y = 0.5;
            const cone = new THREE.Mesh(new THREE.ConeGeometry(0.25, 0.5, 8), _builtinMatSpawn);
            cone.position.y = 1.25;
            group.add(shaft, cone);
            break;
        }
        case BUILTIN_DEF_POINT_ID: {
            const sphere = new THREE.Mesh(new THREE.SphereGeometry(0.3, 8, 8), _builtinMatShape);
            sphere.position.y = 0.3;
            group.add(sphere);
            break;
        }
        case BUILTIN_DEF_CIRCLE_ID: {
            const radius = instance.radius ?? 5;
            const torus = new THREE.Mesh(new THREE.TorusGeometry(radius, 0.1, 6, 48), _builtinMatShape);
            torus.rotation.x = Math.PI / 2;
            group.add(torus);
            break;
        }
        case BUILTIN_DEF_SPLINE_ID: {
            const pts = instance.points ?? [];
            if (pts.length === 0) {
                const sphere = new THREE.Mesh(new THREE.SphereGeometry(0.3, 8, 8), _builtinMatShape);
                sphere.position.y = 0.3;
                group.add(sphere);
            } else {
                for (const pt of pts) {
                    const sphere = new THREE.Mesh(new THREE.SphereGeometry(0.2, 8, 8), _builtinMatShape);
                    sphere.position.set(pt[0], pt[1], pt[2]);
                    group.add(sphere);
                }
                if (pts.length >= 2) {
                    const curve = new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(p[0], p[1], p[2])));
                    const curveGeo = new THREE.BufferGeometry().setFromPoints(
                        curve.getPoints(Math.max(pts.length * 8, 32)),
                    );
                    group.add(new THREE.Line(curveGeo, _builtinLineMatShape));
                }
            }
            break;
        }
        case BUILTIN_DEF_POLYGON_ID: {
            const pts = instance.points ?? [];
            if (pts.length === 0) {
                const sphere = new THREE.Mesh(new THREE.SphereGeometry(0.3, 8, 8), _builtinMatShape);
                sphere.position.y = 0.3;
                group.add(sphere);
            } else {
                for (const pt of pts) {
                    const sphere = new THREE.Mesh(new THREE.SphereGeometry(0.2, 8, 8), _builtinMatShape);
                    sphere.position.set(pt[0], pt[1], pt[2]);
                    group.add(sphere);
                }
                const closedPts = [...pts, pts[0]!];
                const outlineGeo = new THREE.BufferGeometry().setFromPoints(
                    closedPts.map((p) => new THREE.Vector3(p[0], p[1], p[2])),
                );
                group.add(new THREE.Line(outlineGeo, _builtinLineMatShape));
                if (pts.length >= 3) {
                    const verts = new Float32Array(pts.length * 3);
                    for (let i = 0; i < pts.length; i++) {
                        verts[i * 3] = pts[i]![0];
                        verts[i * 3 + 1] = pts[i]![1];
                        verts[i * 3 + 2] = pts[i]![2];
                    }
                    const idx: number[] = [];
                    for (let i = 1; i < pts.length - 1; i++) idx.push(0, i, i + 1);
                    const fillGeo = new THREE.BufferGeometry();
                    fillGeo.setAttribute('position', new THREE.BufferAttribute(verts, 3));
                    fillGeo.setIndex(idx);
                    group.add(new THREE.Mesh(fillGeo, _builtinFillMatPolygon));
                }
            }
            break;
        }
    }
    group.traverse((child) => {
        child.renderOrder = 1;
    });
    return group;
}

export function addBuiltinInstance(ctx: RendererContext, instance: ObjectInstance): void {
    const group = buildBuiltinGroup(instance);
    ctx.scene.add(group);
    ctx.objectGroups.set(instance.id, group);
}

export function rebuildDefInstanced(ctx: RendererContext, def: ObjectDef, instances: ObjectInstance[]): void {
    const old = ctx.instancedDefs.get(def.id);
    if (old) {
        for (const m of old.meshes) {
            ctx.scene.remove(m);
            m.geometry.dispose();
        }
        ctx.instancedDefs.delete(def.id);
    }
    if (hasFbxComponent(def) || instances.length === 0) return;
    const data = createInstancedDef(ctx.scene, def, Math.max(instances.length * 2 + 16, 16));
    ctx.instancedDefs.set(def.id, data);
    for (const inst of instances) {
        const slot = data.slots.size;
        data.slots.set(inst.id, slot);
        data.reverseSlots.set(slot, inst.id);
        const group = ctx.objectGroups.get(inst.id);
        const mat = group?.visible ? _zeroScale : makeInstanceMatrix(inst);
        for (const m of data.meshes) {
            m.setMatrixAt(slot, mat);
            m.count = Math.max(m.count, slot + 1);
        }
    }
    for (const m of data.meshes) m.instanceMatrix.needsUpdate = true;
}

// For the editor defs preview: builds a group where children[i] === def.components[i]'s object,
// using collision wireframes for collision types so every component has a transform-controllable entry.
export function buildPreviewGroup(def: ObjectDef): THREE.Group {
    const group = new THREE.Group();
    for (const comp of def.components) {
        if (comp.type === 'collision-box' || comp.type === 'collision-sphere' || comp.type === 'collision-capsule') {
            group.add(buildCollisionWireframe(comp));
        } else {
            const mesh = buildComponentMesh(comp);
            group.add(mesh ?? new THREE.Object3D());
        }
    }
    return group;
}

export function buildObjectGroup(def: ObjectDef, instance: ObjectInstance): THREE.Group {
    const group = new THREE.Group();
    group.name = instance.id;
    group.userData = { instanceId: instance.id, isFbx: hasFbxComponent(def) };
    group.position.set(instance.position[0], instance.position[1], instance.position[2]);
    if (!isAutoRotatedDef(def)) {
        group.rotation.set(instance.rotation?.[0] ?? 0, instance.rotation?.[1] ?? 0, instance.rotation?.[2] ?? 0);
    }
    group.scale.set(instance.scale?.[0] ?? 1, instance.scale?.[1] ?? 1, instance.scale?.[2] ?? 1);
    for (const comp of def.components) {
        const mesh = buildComponentMesh(comp);
        if (mesh) group.add(mesh);
    }
    return group;
}

export function rebuildObjectGroup(group: THREE.Group, def: ObjectDef, instance: ObjectInstance): void {
    while (group.children.length > 0) group.remove(group.children[0]!);
    group.userData['bbox'] = undefined; // will be recomputed when FBX loads
    const isFbx = hasFbxComponent(def);
    group.userData['isFbx'] = isFbx;
    group.visible = isFbx;
    group.position.set(instance.position[0], instance.position[1], instance.position[2]);
    if (!isAutoRotatedDef(def)) {
        group.rotation.set(instance.rotation?.[0] ?? 0, instance.rotation?.[1] ?? 0, instance.rotation?.[2] ?? 0);
    }
    group.scale.set(instance.scale?.[0] ?? 1, instance.scale?.[1] ?? 1, instance.scale?.[2] ?? 1);
    for (const comp of def.components) {
        const mesh = buildComponentMesh(comp);
        if (mesh) group.add(mesh);
    }
}

// --- Renderer context ---

export interface DebugFlags {
    showCollision: boolean;
    showHidden: boolean;
}

export interface RendererContext {
    scene: THREE.Scene;
    camera: THREE.PerspectiveCamera;
    renderer: THREE.WebGLRenderer;
    terrainMesh: THREE.Mesh;
    terrainSplatMap: THREE.DataTexture;
    regionOverlayTex: THREE.DataTexture;
    objectGroups: Map<string, THREE.Group>;
    instancedDefs: Map<string, InstancedDefData>;
    ambientLight: THREE.AmbientLight;
    sunLight: THREE.DirectionalLight;
    collisionGroup: THREE.Group;
    debugFlags: DebugFlags;
    // When set, shadow frustum tracks this point instead of camera.position.
    // Use orbitControls.target in the editor so camera rotation doesn't pop shadows.
    shadowOrigin?: THREE.Vector3;
}

export function createRenderer(container: HTMLElement, gameMap: GameMap): RendererContext {
    const scene = new THREE.Scene();

    const ambientLight = new THREE.AmbientLight();
    scene.add(ambientLight);

    const sunLight = new THREE.DirectionalLight();
    sunLight.shadow.mapSize.set(2048, 2048);
    sunLight.shadow.bias = -0.001;
    sunLight.shadow.normalBias = 0.02;
    // Cap at 80 so the 2048^2 shadow map stays at ~0.08 units/texel near the player.
    // At a full terrain extent the character (~2 units) would only occupy ~8 shadow pixels.
    const shadowExtent = Math.min(
        80,
        Math.max(gameMap.terrain.width, gameMap.terrain.depth) * gameMap.terrain.cellSize * 0.6,
    );
    sunLight.shadow.camera.near = 0.5;
    sunLight.shadow.camera.far = shadowExtent * 4;
    sunLight.shadow.camera.left = -shadowExtent;
    sunLight.shadow.camera.right = shadowExtent;
    sunLight.shadow.camera.top = shadowExtent;
    sunLight.shadow.camera.bottom = -shadowExtent;
    sunLight.shadow.camera.updateProjectionMatrix();
    scene.add(sunLight);
    scene.add(sunLight.target); // target must be in scene for position tracking to work

    const camera = new THREE.PerspectiveCamera(75, container.clientWidth / container.clientHeight, 0.1, 3200);
    camera.position.set(0, 10, 20);

    // Create renderer first so applyLight/applySky can reference it
    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(window.devicePixelRatio);
    renderer.setSize(container.clientWidth, container.clientHeight);
    renderer.shadowMap.type = THREE.PCFShadowMap;
    container.appendChild(renderer.domElement);

    applySky(scene, gameMap.sky);
    applyLight(ambientLight, sunLight, renderer, gameMap.light);

    const terrainSplatMap = createSplatMap(gameMap.terrain);
    const terrainMesh = buildTerrainMesh(gameMap.terrain, terrainSplatMap);
    scene.add(terrainMesh);

    const regionOverlayTex = createRegionOverlayTex(gameMap.terrain);
    updateRegionOverlay(regionOverlayTex, gameMap.terrain, gameMap.regions ?? []);

    const objectGroups = new Map<string, THREE.Group>();
    const instancedDefs = new Map<string, InstancedDefData>();

    // First pass: create InstancedDefData for non-FBX defs with correct capacity
    for (const def of gameMap.objectDefs) {
        if (hasFbxComponent(def)) continue;
        const count = gameMap.objects.filter((o) => o.defId === def.id).length;
        if (count === 0) continue;
        instancedDefs.set(def.id, createInstancedDef(scene, def, count * 2 + 16));
    }

    // Second pass: fill instance matrices and create proxy groups
    for (const instance of gameMap.objects) {
        const def = gameMap.objectDefs.find((d) => d.id === instance.defId);
        if (!def) continue;
        const isFbx = hasFbxComponent(def);
        const group = buildObjectGroup(def, instance);
        group.visible = isFbx;
        scene.add(group);
        objectGroups.set(instance.id, group);

        if (!isFbx) {
            const data = instancedDefs.get(def.id)!;
            const slot = data.slots.size;
            data.slots.set(instance.id, slot);
            data.reverseSlots.set(slot, instance.id);
            const mat = makeInstanceMatrix(instance);
            for (const m of data.meshes) {
                m.setMatrixAt(slot, mat);
                m.count = Math.max(m.count, slot + 1);
            }
        }
    }
    for (const [, data] of instancedDefs) {
        for (const m of data.meshes) m.instanceMatrix.needsUpdate = true;
    }

    // Third pass: builtin instances (spawn, point, spline, etc.) - hidden by default
    for (const instance of gameMap.objects) {
        if (!BUILTIN_IDS.has(instance.defId)) continue;
        const group = buildBuiltinGroup(instance);
        group.visible = false;
        scene.add(group);
        objectGroups.set(instance.id, group);
    }

    // Build collision wireframe overlay (hidden by default)
    const collisionGroup = new THREE.Group();
    collisionGroup.visible = false;
    scene.add(collisionGroup);
    for (const instance of gameMap.objects) {
        const def = gameMap.objectDefs.find((d) => d.id === instance.defId);
        if (!def) continue;
        const collComps = def.components.filter(
            (c): c is CollisionBoxComponent | CollisionSphereComponent | CollisionCapsuleComponent =>
                c.type === 'collision-box' || c.type === 'collision-sphere' || c.type === 'collision-capsule',
        );
        if (collComps.length === 0) continue;
        const wfGroup = new THREE.Group();
        wfGroup.userData['instanceId'] = instance.id;
        wfGroup.position.set(instance.position[0], instance.position[1], instance.position[2]);
        if (!isAutoRotatedDef(def)) {
            wfGroup.rotation.set(instance.rotation?.[0] ?? 0, instance.rotation?.[1] ?? 0, instance.rotation?.[2] ?? 0);
        }
        wfGroup.scale.set(instance.scale?.[0] ?? 1, instance.scale?.[1] ?? 1, instance.scale?.[2] ?? 1);
        for (const comp of collComps) {
            wfGroup.add(buildCollisionWireframe(comp));
        }
        collisionGroup.add(wfGroup);
    }

    return {
        scene,
        camera,
        renderer,
        terrainMesh,
        terrainSplatMap,
        regionOverlayTex,
        objectGroups,
        instancedDefs,
        ambientLight,
        sunLight,
        collisionGroup,
        debugFlags: {
            showCollision: false,
            showHidden: false,
        },
    };
}

export function renderFrame(ctx: RendererContext): void {
    // Resize inside the RAF callback so the buffer clear and render happen in the same frame
    const canvas = ctx.renderer.domElement;
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (w > 0 && h > 0) {
        const pr = ctx.renderer.getPixelRatio();
        if (canvas.width !== Math.floor(w * pr) || canvas.height !== Math.floor(h * pr)) {
            ctx.camera.aspect = w / h;
            ctx.camera.updateProjectionMatrix();
            ctx.renderer.setSize(w, h, false);
        }
    }
    const camPos = ctx.camera.position;
    const shadowPos = ctx.shadowOrigin ?? camPos;

    // Reposition the shadow frustum to follow the camera, but only when the tracked point has
    // moved more than half the shadow extent away from the current center. Between repositions
    // the frustum is completely static (same as the previous system), so no per-frame pop.
    // The first frame always repositions so the frustum starts centered on the actual position.
    // In the editor shadowOrigin is set to orbitControls.target so camera rotation (which moves
    // the camera position heavily) does not trigger repositions.
    if (ctx.sunLight.castShadow) {
        const shadowCam = ctx.sunLight.shadow.camera as THREE.OrthographicCamera;
        const halfExtent = shadowCam.right;
        const firstFrame = !('shadowCX' in ctx.sunLight.userData);
        const cx = (ctx.sunLight.userData['shadowCX'] as number) ?? shadowPos.x;
        const cz = (ctx.sunLight.userData['shadowCZ'] as number) ?? shadowPos.z;
        const dx = shadowPos.x - cx;
        const dz = shadowPos.z - cz;
        if (firstFrame || dx * dx + dz * dz > halfExtent * halfExtent * 0.25) {
            ctx.sunLight.userData['shadowCX'] = shadowPos.x;
            ctx.sunLight.userData['shadowCZ'] = shadowPos.z;
            const ox = (ctx.sunLight.userData['sunOffsetX'] as number) ?? 0;
            const oy = (ctx.sunLight.userData['sunOffsetY'] as number) ?? 100;
            const oz = (ctx.sunLight.userData['sunOffsetZ'] as number) ?? 0;
            ctx.sunLight.position.set(shadowPos.x + ox, oy, shadowPos.z + oz);
            ctx.sunLight.target.position.set(shadowPos.x, 0, shadowPos.z);
            ctx.sunLight.target.updateMatrixWorld();
        }
    }

    for (const [, data] of ctx.instancedDefs) {
        for (let ci = 0; ci < data.meshes.length; ci++) {
            const autoRot = data.compAutoRotate[ci];
            if (autoRot === 'none') continue;
            const mesh = data.meshes[ci]!;
            for (const [, slot] of data.slots) {
                mesh.getMatrixAt(slot, _iMat);
                _iMat.decompose(_iPos, _iQuat, _iScl);
                if (_iScl.lengthSq() < 1e-6) continue;
                if (autoRot === 'billboard') {
                    _iEuler.set(0, Math.atan2(camPos.x - _iPos.x, camPos.z - _iPos.z), 0);
                    _iQuat.setFromEuler(_iEuler);
                } else {
                    _iLookAt.lookAt(_iPos, camPos, _iUp);
                    _iQuat.setFromRotationMatrix(_iLookAt);
                }
                _iMat.compose(_iPos, _iQuat, _iScl);
                mesh.setMatrixAt(slot, _iMat);
            }
            mesh.instanceMatrix.needsUpdate = true;
        }
    }
    ctx.renderer.render(ctx.scene, ctx.camera);
}

export function applyDebugFlags(ctx: RendererContext): void {
    ctx.collisionGroup.visible = ctx.debugFlags.showCollision;
    for (const [, group] of ctx.objectGroups) {
        if (!group.userData['isBuiltin']) continue;
        group.visible = ctx.debugFlags.showHidden;
    }
}
