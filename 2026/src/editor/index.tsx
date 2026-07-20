/*
 * Copyright (c) 2026 Bastiaan van der Plaat
 *
 * SPDX-License-Identifier: MIT
 */

import './editor.css';
import { render } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import {
    applySky,
    applyLight,
    buildObjectGroup,
    buildPreviewGroup,
    rebuildObjectGroup,
    rebuildTerrain,
    getTerrainY,
    isAutoRotatedDef,
    addObjectInstance,
    addBuiltinInstance,
    buildBuiltinGroup,
    removeObjectInstance,
    syncObjectToInstanced,
    setObjectSelected,
    rebuildDefInstanced,
    createRenderer,
    renderFrame,
    updateRegionOverlay,
    waitForGroupLoads,
} from '../renderer.ts';
import { loadMap, saveMap, uploadTexture, uploadModel, uploadScript } from '../map.ts';
import { generateId } from '../utils.ts';
import {
    BUILTIN_DEF_SPAWN_ID,
    BUILTIN_DEF_POINT_ID,
    BUILTIN_DEF_CIRCLE_ID,
    BUILTIN_DEF_SPLINE_ID,
    BUILTIN_DEF_POLYGON_ID,
} from '../builtins.ts';
import type {
    BillboardComponent,
    CollisionBoxComponent,
    CollisionCapsuleComponent,
    CollisionSphereComponent,
    CubeComponent,
    CylinderComponent,
    FbxModelComponent,
    NpcComponent,
    GameMap,
    ObjectDef,
    ObjectInstance,
    PlaneComponent,
    Region,
    SphereComponent,
    SpriteComponent,
} from '../types.ts';
import { TerrainEditor } from './terrain.ts';

// ---- State ----

let map: GameMap;
let ctx: ReturnType<typeof createRenderer>;

// World editor controls
let orbitControls: OrbitControls;
let transformControls: TransformControls;
let transformHelper: THREE.Object3D;
let selectionBox: THREE.BoxHelper;
let terrainEditor: TerrainEditor;
let contourMesh: THREE.Mesh;

// Defs editor scene (isolated preview)
let defsScene: THREE.Scene;
let defsCamera: THREE.PerspectiveCamera;
let defsOrbit: OrbitControls;
let defsTransformControls: TransformControls;
let defsTransformHelper: THREE.Object3D;
let defsGroup: THREE.Group;

type Tab = 'world' | 'defs';
type MapTool = 'select' | 'place' | 'raise' | 'lower' | 'level' | 'paint' | 'region' | 'scatter' | 'erase';
type TransformMode = 'translate' | 'rotate' | 'scale';

// ---- Built-in helpers ----

const BUILTIN_IDS = [
    BUILTIN_DEF_SPAWN_ID,
    BUILTIN_DEF_POINT_ID,
    BUILTIN_DEF_CIRCLE_ID,
    BUILTIN_DEF_SPLINE_ID,
    BUILTIN_DEF_POLYGON_ID,
] as const;

const BUILTIN_LABELS: Record<string, string> = {
    [BUILTIN_DEF_SPAWN_ID]: 'Spawn Point',
    [BUILTIN_DEF_POINT_ID]: 'Point',
    [BUILTIN_DEF_CIRCLE_ID]: 'Circle',
    [BUILTIN_DEF_SPLINE_ID]: 'Spline',
    [BUILTIN_DEF_POLYGON_ID]: 'Polygon',
};

const BUILTIN_ICONS: Record<string, string> = {
    [BUILTIN_DEF_SPAWN_ID]: '🚩',
    [BUILTIN_DEF_POINT_ID]: '📍',
    [BUILTIN_DEF_CIRCLE_ID]: '◯',
    [BUILTIN_DEF_SPLINE_ID]: '〰',
    [BUILTIN_DEF_POLYGON_ID]: '⬡',
};

function isBuiltinId(defId: string): boolean {
    return (BUILTIN_IDS as readonly string[]).includes(defId);
}

function buildBuiltinGhostGroup(defId: string): THREE.Group {
    const dummy: ObjectInstance = {
        id: '__ghost__',
        defId,
        position: [0, 0, 0],
        rotation: [0, 0, 0],
        scale: [1, 1, 1],
    };
    const group = buildBuiltinGroup(dummy);
    group.traverse((child) => {
        if (child instanceof THREE.Mesh) {
            const mat = (child.material as THREE.Material).clone();
            (mat as THREE.MeshBasicMaterial).transparent = true;
            (mat as THREE.MeshBasicMaterial).opacity = 0.45;
            (mat as THREE.MeshBasicMaterial).depthWrite = false;
            child.material = mat;
        }
    });
    group.visible = false;
    return group;
}

let activeTab: Tab = 'world';
let currentTool: MapTool = 'select';
let transformMode: TransformMode = 'translate';
let defsTransformMode: TransformMode = 'translate';

// Map editor selection
let mapSel: 'settings' | string | null = 'settings';
let placeDefId: string | null = null;
let brushSize = 4;
let brushHit: THREE.Vector3 | null = null;
let isMouseDown = false;
let isRightMouseDown = false;
let mouseDownX = 0;
let mouseDownY = 0;
let paintLayerIndex = 0;
let regionSelIndex = 0;
let regionOverlayMesh: THREE.Mesh;
let levelTargetHeight = 0;

// Defs editor selection
let defsSelDefId: string | null = null;
let defsSelCompIdx = -1;

// Placement ghost (follows cursor in place mode)
let ghostGroup: THREE.Group | null = null;

// WASD camera movement
const keysDown = new Set<string>();

// Scatter tool
let scatterAccum = 0;
let scatterIntensity = 5;

// Add-points mode for spline/polygon placement
let addPointsInstanceId: string | null = null;

// Stats counter
let smoothFps = 60;

// Scratch vectors for WASD camera movement (avoid per-frame allocations)
const _wasdForward = new THREE.Vector3();
const _wasdRight = new THREE.Vector3();
const _wasdMove = new THREE.Vector3();

// ---- DOM helper ----

const $ = (id: string) => document.getElementById(id) as HTMLElement;

// ---- JSX field components ----

function TextureField({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
    let inputEl: HTMLInputElement | null = null;
    function handleUpload() {
        const fi = document.createElement('input');
        fi.type = 'file';
        fi.accept = '.png,.jpg,.jpeg';
        fi.addEventListener('change', () => {
            const file = fi.files?.[0];
            if (!file) return;
            uploadTexture(file)
                .then((path) => {
                    if (inputEl) inputEl.value = path;
                    onChange(path);
                })
                .catch((e: unknown) => alert(`Upload failed: ${String(e)}`));
        });
        fi.click();
    }
    return (
        <div class="field">
            <label>{label}</label>
            <div class="texture-row">
                <input
                    type="text"
                    ref={(el) => {
                        inputEl = el as HTMLInputElement | null;
                    }}
                    defaultValue={value}
                    onChange={(e) => onChange((e.target as HTMLInputElement).value)}
                />
                <button class="tex-upload-btn" title="Upload PNG or JPG texture" onClick={handleUpload}>
                    &#128194;
                </button>
            </div>
        </div>
    );
}

function ModelField({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
    let inputEl: HTMLInputElement | null = null;
    function handleUpload() {
        const fi = document.createElement('input');
        fi.type = 'file';
        fi.accept = '.fbx';
        fi.addEventListener('change', () => {
            const file = fi.files?.[0];
            if (!file) return;
            uploadModel(file)
                .then((path) => {
                    if (inputEl) inputEl.value = path;
                    onChange(path);
                })
                .catch((e: unknown) => alert(`Upload failed: ${String(e)}`));
        });
        fi.click();
    }
    return (
        <div class="field">
            <label>{label}</label>
            <div class="texture-row">
                <input
                    type="text"
                    ref={(el) => {
                        inputEl = el as HTMLInputElement | null;
                    }}
                    defaultValue={value}
                    onChange={(e) => onChange((e.target as HTMLInputElement).value)}
                />
                <button class="tex-upload-btn" title="Upload FBX model" onClick={handleUpload}>
                    &#128194;
                </button>
            </div>
        </div>
    );
}

function Vec3Field({
    label,
    vals,
    onChange,
    attr,
}: {
    label: string;
    vals: [number, number, number];
    onChange: (i: number, v: number) => void;
    attr?: [string, string, string];
}) {
    return (
        <div class="field">
            <label>{label}</label>
            <div class="vec3">
                {(['X', 'Y', 'Z'] as const).map((axis, i) => (
                    <div class="vec-row">
                        <span>{axis}</span>
                        <input
                            type="number"
                            step="0.1"
                            defaultValue={vals[i]!.toFixed(3)}
                            data-field={attr?.[i]}
                            onInput={(e) => onChange(i, parseFloat((e.target as HTMLInputElement).value) || 0)}
                        />
                    </div>
                ))}
            </div>
        </div>
    );
}

function Vec2Field({
    label,
    vals,
    onChange,
    attr,
}: {
    label: string;
    vals: [number, number];
    onChange: (i: number, v: number) => void;
    attr?: [string, string];
}) {
    return (
        <div class="field">
            <label>{label}</label>
            <div class="vec2">
                {(['W', 'H'] as const).map((axis, i) => (
                    <div class="vec-row">
                        <span>{axis}</span>
                        <input
                            type="number"
                            step="0.1"
                            defaultValue={vals[i]!.toFixed(3)}
                            data-field={attr?.[i]}
                            onInput={(e) => onChange(i, parseFloat((e.target as HTMLInputElement).value) || 0)}
                        />
                    </div>
                ))}
            </div>
        </div>
    );
}

// ---- Raycasting ----

const raycaster = new THREE.Raycaster();

function getNDC(e: MouseEvent): THREE.Vector2 {
    const rect = ctx.renderer.domElement.getBoundingClientRect();
    return new THREE.Vector2(
        ((e.clientX - rect.left) / rect.width) * 2 - 1,
        -((e.clientY - rect.top) / rect.height) * 2 + 1,
    );
}

function getTerrainHit(e: MouseEvent): THREE.Vector3 | null {
    raycaster.setFromCamera(getNDC(e), ctx.camera);
    const hits = raycaster.intersectObject(ctx.terrainMesh);
    return hits.length > 0 ? hits[0]!.point : null;
}

const _groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
const _groundTarget = new THREE.Vector3();

function getScatterHit(e: MouseEvent): THREE.Vector3 | null {
    raycaster.setFromCamera(getNDC(e), ctx.camera);
    const terrainHits = raycaster.intersectObject(ctx.terrainMesh);
    if (terrainHits.length > 0) {
        const pt = terrainHits[0]!.point;
        terrainEditor.positionBrush(pt, brushSize);
        return pt;
    }
    const hit = raycaster.ray.intersectPlane(_groundPlane, _groundTarget);
    if (hit) {
        terrainEditor.positionBrush(_groundTarget, brushSize);
        return _groundTarget.clone();
    }
    return null;
}

function getObjectHit(e: MouseEvent): THREE.Group | null {
    raycaster.setFromCamera(getNDC(e), ctx.camera);
    const targets: THREE.Object3D[] = [];
    for (const [, data] of ctx.instancedDefs) targets.push(...data.meshes);
    for (const [, group] of ctx.objectGroups) {
        if (group.userData['isBuiltin']) {
            targets.push(group);
        } else if (group.userData['isFbx']) {
            const bbox = group.userData['bbox'] as THREE.Box3 | undefined;
            if (bbox && raycaster.ray.intersectsBox(bbox)) targets.push(group);
        }
    }
    if (mapSel && mapSel !== 'settings') {
        const sel = ctx.objectGroups.get(mapSel);
        if (sel && !sel.userData['isBuiltin'] && sel.visible) targets.push(sel);
    }
    const hits = raycaster.intersectObjects(targets, true);
    if (hits.length === 0) return null;
    const hit = hits[0]!;
    if (hit.object instanceof THREE.InstancedMesh) {
        const defId = hit.object.userData['defId'] as string;
        const slot = hit.instanceId ?? -1;
        if (slot < 0) return null;
        const instanceId = ctx.instancedDefs.get(defId)?.reverseSlots.get(slot);
        if (!instanceId) return null;
        return ctx.objectGroups.get(instanceId) ?? null;
    }
    let obj: THREE.Object3D | null = hit.object;
    while (obj && !obj.userData['instanceId']) obj = obj.parent;
    return obj instanceof THREE.Group ? obj : null;
}

// ---- Placement ghost ----

function buildGhostGroup(def: ObjectDef): THREE.Group {
    const dummy: ObjectInstance = {
        id: '__ghost__',
        defId: def.id,
        position: [0, 0, 0],
        rotation: [0, 0, 0],
        scale: [1, 1, 1],
    };
    const group = buildObjectGroup(def, dummy);
    group.traverse((child) => {
        if (child instanceof THREE.Mesh) {
            const mat = (child.material as THREE.Material).clone();
            (mat as THREE.MeshLambertMaterial).transparent = true;
            (mat as THREE.MeshLambertMaterial).opacity = 0.45;
            (mat as THREE.MeshLambertMaterial).alphaTest = 0;
            (mat as THREE.MeshLambertMaterial).depthWrite = false;
            child.material = mat;
            child.castShadow = false;
        }
    });
    return group;
}

function updateGhost(e: MouseEvent): void {
    if (!placeDefId || !ghostGroup) return;
    const hit = getTerrainHit(e);
    if (hit) {
        ghostGroup.position.set(Math.round(hit.x * 10) / 10, hit.y, Math.round(hit.z * 10) / 10);
        ghostGroup.visible = true;
    } else {
        ghostGroup.visible = false;
    }
}

function setGhostDef(defId: string | null): void {
    if (ghostGroup) {
        ctx.scene.remove(ghostGroup);
        ghostGroup = null;
    }
    if (!defId) return;
    if (isBuiltinId(defId)) {
        ghostGroup = buildBuiltinGhostGroup(defId);
        ctx.scene.add(ghostGroup);
        return;
    }
    const def = map.objectDefs.find((d) => d.id === defId);
    if (!def) return;
    ghostGroup = buildGhostGroup(def);
    ghostGroup.visible = false;
    ctx.scene.add(ghostGroup);
}

// ---- World editor selection ----

function finishAddPoints(): void {
    addPointsInstanceId = null;
    setGhostDef(null);
    renderLeftPanel();
    renderRightPanel();
}

function selectMapItem(sel: 'settings' | string | null): void {
    if (addPointsInstanceId && sel !== addPointsInstanceId) {
        addPointsInstanceId = null;
        setGhostDef(null);
    }
    if (mapSel && mapSel !== 'settings') setObjectSelected(ctx, mapSel, false);
    mapSel = sel;
    if (sel && sel !== 'settings') {
        setObjectSelected(ctx, sel, true);
        const group = ctx.objectGroups.get(sel);
        if (group) {
            transformControls.attach(group);
            transformControls.setMode(transformMode);
            selectionBox.setFromObject(group);
            selectionBox.visible = true;
        }
    } else {
        transformControls.detach();
        selectionBox.visible = false;
    }
    renderLeftPanel();
    renderRightPanel();
}

function clearSelection(): void {
    if (mapSel && mapSel !== 'settings') setObjectSelected(ctx, mapSel, false);
    mapSel = null;
    transformControls.detach();
    selectionBox.visible = false;
    renderLeftPanel();
    renderRightPanel();
}

function syncInstanceFromGroup(group: THREE.Group): void {
    const instanceId = group.userData['instanceId'] as string;
    const instance = map.objects.find((o) => o.id === instanceId);
    if (!instance) return;
    instance.position[0] = group.position.x;
    instance.position[1] = group.position.y;
    instance.position[2] = group.position.z;
    instance.rotation[0] = group.rotation.x;
    instance.rotation[1] = group.rotation.y;
    instance.rotation[2] = group.rotation.z;
    instance.scale[0] = group.scale.x;
    instance.scale[1] = group.scale.y;
    instance.scale[2] = group.scale.z;
    selectionBox.setFromObject(group);
    syncObjectToInstanced(ctx, instanceId);
    const setVal = (attr: string, v: number) => {
        const inp = document.querySelector(`[data-field="${attr}"]`) as HTMLInputElement | null;
        if (inp && document.activeElement !== inp) inp.value = v.toFixed(3);
    };
    setVal('pos-x', instance.position[0]);
    setVal('pos-y', instance.position[1]);
    setVal('pos-z', instance.position[2]);
    setVal('rot-x', instance.rotation[0]);
    setVal('rot-y', instance.rotation[1]);
    setVal('rot-z', instance.rotation[2]);
    setVal('scl-x', instance.scale[0]);
    setVal('scl-y', instance.scale[1]);
    setVal('scl-z', instance.scale[2]);
}

// ---- Defs editor component mesh helpers ----

function getDefsCompMesh(): THREE.Object3D | null {
    const previewGroup = defsGroup.children[0] as THREE.Group | undefined;
    if (!previewGroup || defsSelCompIdx < 0) return null;
    return previewGroup.children[defsSelCompIdx] ?? null;
}

function syncCompFromMesh(mesh: THREE.Object3D): void {
    const def = map.objectDefs.find((d) => d.id === defsSelDefId);
    if (!def || defsSelCompIdx < 0) return;
    const comp = def.components[defsSelCompIdx];
    if (!comp) return;

    comp.position[0] = mesh.position.x;
    comp.position[1] = mesh.position.y;
    comp.position[2] = mesh.position.z;

    if (comp.type === 'collision-box') {
        comp.rotation[0] = mesh.rotation.x;
        comp.rotation[1] = mesh.rotation.y;
        comp.rotation[2] = mesh.rotation.z;
        comp.size[0] = Math.max(0.01, mesh.scale.x);
        comp.size[1] = Math.max(0.01, mesh.scale.y);
        comp.size[2] = Math.max(0.01, mesh.scale.z);
        const setVal = (attr: string, v: number) => {
            const inp = document.querySelector(`[data-field="${attr}"]`) as HTMLInputElement | null;
            if (inp && document.activeElement !== inp) inp.value = v.toFixed(3);
        };
        setVal('comp-pos-x', comp.position[0]);
        setVal('comp-pos-y', comp.position[1]);
        setVal('comp-pos-z', comp.position[2]);
        setVal('comp-col-sx', comp.size[0]);
        setVal('comp-col-sy', comp.size[1]);
        setVal('comp-col-sz', comp.size[2]);
        return;
    }
    if (comp.type === 'collision-sphere' || comp.type === 'collision-capsule') {
        // Sphere/capsule: only position is controllable via transform gizmo
        const setVal = (attr: string, v: number) => {
            const inp = document.querySelector(`[data-field="${attr}"]`) as HTMLInputElement | null;
            if (inp && document.activeElement !== inp) inp.value = v.toFixed(3);
        };
        setVal('comp-pos-x', comp.position[0]);
        setVal('comp-pos-y', comp.position[1]);
        setVal('comp-pos-z', comp.position[2]);
        return;
    }

    const minScale = comp.type === 'fbx' || comp.type === 'npc' ? 0.0001 : 0.01;
    if (comp.type === 'cube' || comp.type === 'cylinder' || comp.type === 'sphere' || comp.type === 'fbx' || comp.type === 'npc') {
        comp.rotation[0] = mesh.rotation.x;
        comp.rotation[1] = mesh.rotation.y;
        comp.rotation[2] = mesh.rotation.z;
        comp.scale[0] = Math.max(minScale, mesh.scale.x);
        comp.scale[1] = Math.max(minScale, mesh.scale.y);
        comp.scale[2] = Math.max(minScale, mesh.scale.z);
    } else if (comp.type === 'plane') {
        comp.rotation[0] = mesh.rotation.x;
        comp.rotation[1] = mesh.rotation.y;
        comp.rotation[2] = mesh.rotation.z;
        comp.scale[0] = Math.max(minScale, mesh.scale.x);
        comp.scale[1] = Math.max(minScale, mesh.scale.y);
    } else if (comp.type === 'billboard' || comp.type === 'sprite') {
        comp.scale[0] = Math.max(minScale, mesh.scale.x);
        comp.scale[1] = Math.max(minScale, mesh.scale.y);
    }

    const setVal = (attr: string, v: number) => {
        const inp = document.querySelector(`[data-field="${attr}"]`) as HTMLInputElement | null;
        if (inp && document.activeElement !== inp) inp.value = v.toFixed(3);
    };
    setVal('comp-pos-x', comp.position[0]);
    setVal('comp-pos-y', comp.position[1]);
    setVal('comp-pos-z', comp.position[2]);
    if (
        comp.type === 'cube' ||
        comp.type === 'plane' ||
        comp.type === 'cylinder' ||
        comp.type === 'sphere' ||
        comp.type === 'fbx' ||
        comp.type === 'npc'
    ) {
        setVal('comp-rot-x', comp.rotation[0]);
        setVal('comp-rot-y', comp.rotation[1]);
        setVal('comp-rot-z', comp.rotation[2]);
    }
    if (comp.type === 'cube' || comp.type === 'cylinder' || comp.type === 'sphere' || comp.type === 'fbx' || comp.type === 'npc') {
        setVal('comp-sz-x', comp.scale[0]);
        setVal('comp-sz-y', comp.scale[1]);
        setVal('comp-sz-z', comp.scale[2]);
    } else if (comp.type === 'plane' || comp.type === 'billboard' || comp.type === 'sprite') {
        setVal('comp-sz-x', comp.scale[0]);
        setVal('comp-sz-y', comp.scale[1]);
    }
}

function selectDefsComp(idx: number): void {
    defsSelCompIdx = idx;
    if (activeTab === 'defs') {
        const mesh = getDefsCompMesh();
        if (mesh) {
            defsTransformControls.attach(mesh);
            defsTransformControls.setMode(defsTransformMode);
        } else {
            defsTransformControls.detach();
        }
    }
    renderLeftPanel();
    renderRightPanel();
}

// ---- Rebuild def objects in scene ----

function rebuildDefObjects(def: ObjectDef): void {
    const prevSel =
        mapSel && mapSel !== 'settings' && map.objects.find((o) => o.id === mapSel && o.defId === def.id)
            ? mapSel
            : null;
    if (prevSel) setObjectSelected(ctx, prevSel, false);
    for (const instance of map.objects) {
        if (instance.defId !== def.id) continue;
        const group = ctx.objectGroups.get(instance.id);
        if (group) rebuildObjectGroup(group, def, instance);
    }
    rebuildDefInstanced(
        ctx,
        def,
        map.objects.filter((o) => o.defId === def.id),
    );
    if (prevSel) setObjectSelected(ctx, prevSel, true);
    if (defsSelDefId === def.id) rebuildDefsPreview();
}

// ---- Defs preview scene ----

function rebuildDefsPreview(): void {
    while (defsGroup.children.length > 0) defsGroup.remove(defsGroup.children[0]!);
    defsTransformControls.detach();

    const def = map.objectDefs.find((d) => d.id === defsSelDefId);
    if (!def) return;

    const group = buildPreviewGroup(def);
    group.name = '__preview__';
    defsGroup.add(group);

    if (defsSelCompIdx >= 0 && activeTab === 'defs') {
        const mesh = getDefsCompMesh();
        if (mesh) {
            defsTransformControls.attach(mesh);
            defsTransformControls.setMode(defsTransformMode);
        }
    }

    if (defsSelCompIdx < 0) {
        waitForGroupLoads(group).then(() => {
            const box = new THREE.Box3().setFromObject(defsGroup);
            const size = box.getSize(new THREE.Vector3());
            const center = box.getCenter(new THREE.Vector3());
            const maxDim = Math.max(size.x, size.y, size.z, 1);
            defsCamera.position.set(center.x + maxDim * 1.5, center.y + maxDim, center.z + maxDim * 1.5);
            defsOrbit.target.copy(center);
            defsOrbit.update();
        });
    }
}

// ---- Left panel ----

function renderLeftPanel(): void {
    $('left-panel-header').textContent = activeTab === 'world' ? 'Entities' : 'Object Defs';
    render(activeTab === 'world' ? <MapLeftPanel /> : <DefsLeftPanel />, $('left-panel-body'));
}

// Fixed row height for the virtualized objects list — must match .list-item height in CSS.
const VIRTUAL_ITEM_H = 28;
const VIRTUAL_BUFFER = 4;

function MapLeftPanel() {
    const [scroll, setScroll] = useState({ top: 0, h: 400 });
    const listRef = useRef<HTMLDivElement | null>(null);

    useEffect(() => {
        const el = $('left-panel-body');
        const update = () => setScroll({ top: el.scrollTop, h: el.clientHeight });
        update();
        el.addEventListener('scroll', update, { passive: true });
        const ro = new ResizeObserver(update);
        ro.observe(el);
        return () => {
            el.removeEventListener('scroll', update);
            ro.disconnect();
        };
    }, []);

    if ((currentTool === 'place' || currentTool === 'scatter') && !addPointsInstanceId) {
        const sorted = [...map.objectDefs].sort((a, b) => (a.name ?? '').localeCompare(b.name ?? ''));
        return (
            <>
                <div class="list-section">Object Defs</div>
                {sorted.map((def) => (
                    <div
                        key={def.id}
                        class={'list-item' + (placeDefId === def.id ? ' selected' : '')}
                        onClick={() => {
                            placeDefId = def.id;
                            if (currentTool === 'place') setGhostDef(placeDefId);
                            renderLeftPanel();
                        }}
                    >
                        <span class="list-icon">📦</span>
                        <span class="list-label">{def.name ?? ''}</span>
                    </div>
                ))}
                <div class="list-section">Built-in Types</div>
                {BUILTIN_IDS.map((id) => (
                    <div
                        key={id}
                        class={'list-item' + (placeDefId === id ? ' selected' : '')}
                        onClick={() => {
                            placeDefId = id;
                            if (currentTool === 'place') setGhostDef(placeDefId);
                            renderLeftPanel();
                        }}
                    >
                        <span class="list-icon">{BUILTIN_ICONS[id]}</span>
                        <span class="list-label">{BUILTIN_LABELS[id]}</span>
                    </div>
                ))}
            </>
        );
    }

    // Build O(1) def name lookup once per render instead of O(n) find() per row.
    const defNames = new Map(map.objectDefs.map((d) => [d.id, d.name ?? '']));
    const objects = [...map.objects].reverse();

    // Determine the virtual window. listRef.current.offsetTop gives the real pixel offset
    // of the objects container within the scroll parent, so scroll.top is adjusted correctly
    // on every render after the first mount.
    const offsetTop = listRef.current?.offsetTop ?? 0;
    const listScroll = Math.max(0, scroll.top - offsetTop);
    const startIdx = Math.max(0, Math.floor(listScroll / VIRTUAL_ITEM_H) - VIRTUAL_BUFFER);
    const endIdx = Math.min(objects.length, startIdx + Math.ceil(scroll.h / VIRTUAL_ITEM_H) + VIRTUAL_BUFFER * 2);

    return (
        <>
            <div
                class={'list-item' + (mapSel === 'settings' ? ' selected' : '')}
                onClick={() => selectMapItem('settings')}
            >
                <span class="list-icon">🌍</span>
                <span class="list-label">Map Settings</span>
            </div>
            <div class="list-section">Regions</div>
            {map.regions.map((region, idx) => (
                <div
                    key={region.id}
                    class={'list-item' + (currentTool === 'region' && regionSelIndex === idx ? ' selected' : '')}
                    onClick={() => {
                        regionSelIndex = idx;
                        setTool('region');
                    }}
                >
                    <span class="list-icon">🗺</span>
                    <span class="list-label">{region.name ?? ''}</span>
                </div>
            ))}
            <button
                class="list-add-btn"
                onClick={() => {
                    map.regions.push({ id: generateId(), name: 'New Region' });
                    regionSelIndex = map.regions.length - 1;
                    setTool('region');
                }}
            >
                + Add Region
            </button>
            {objects.length > 0 && (
                <>
                    <div class="list-section">Placed Objects ({objects.length})</div>
                    {/* Outer div establishes the full scroll height. Inner div shifts the
                        rendered window to the correct vertical position. */}
                    <div ref={listRef} style={{ position: 'relative', height: objects.length * VIRTUAL_ITEM_H + 'px' }}>
                        <div style={{ position: 'absolute', top: startIdx * VIRTUAL_ITEM_H + 'px', left: 0, right: 0 }}>
                            {objects.slice(startIdx, endIdx).map((inst) => {
                                const icon = BUILTIN_ICONS[inst.defId] ?? '📦';
                                const label = BUILTIN_LABELS[inst.defId] ?? defNames.get(inst.defId) ?? inst.defId;
                                return (
                                    <div
                                        key={inst.id}
                                        class={'list-item' + (mapSel === inst.id ? ' selected' : '')}
                                        onClick={() => selectMapItem(inst.id)}
                                    >
                                        <span class="list-icon">{icon}</span>
                                        <span class="list-label">{label}</span>
                                    </div>
                                );
                            })}
                        </div>
                    </div>
                </>
            )}
        </>
    );
}

function DefsLeftPanel() {
    const sorted = [...map.objectDefs].sort((a, b) => (a.name ?? '').localeCompare(b.name ?? ''));
    const selDef = defsSelDefId ? map.objectDefs.find((d) => d.id === defsSelDefId) : undefined;

    const compIcons: Record<string, string> = {
        cube: '🧠',
        plane: '□',
        cylinder: '⌬',
        sphere: '●',
        billboard: '🖼',
        sprite: '✦',
        fbx: '📦',
        npc: '🤠',
        'collision-box': '[b]',
        'collision-sphere': '[s]',
        'collision-capsule': '[c]',
    };

    function addComp(type: string): void {
        if (!selDef) return;
        if (type === 'cube')
            selDef.components.push({
                type: 'cube',
                position: [0, 0.5, 0],
                rotation: [0, 0, 0],
                scale: [1, 1, 1],
                texture: 'data/textures/system/placeholder.png',
                transparent: false,
                repeatX: 1,
                repeatY: 1,
            });
        else if (type === 'cylinder')
            selDef.components.push({
                type: 'cylinder',
                position: [0, 0.5, 0],
                rotation: [0, 0, 0],
                scale: [1, 1, 1],
                texture: 'data/textures/system/placeholder.png',
                transparent: false,
                repeatX: 1,
                repeatY: 1,
            });
        else if (type === 'sphere')
            selDef.components.push({
                type: 'sphere',
                position: [0, 0.5, 0],
                rotation: [0, 0, 0],
                scale: [1, 1, 1],
                texture: 'data/textures/system/placeholder.png',
                transparent: false,
                repeatX: 1,
                repeatY: 1,
            });
        else if (type === 'billboard')
            selDef.components.push({
                type: 'billboard',
                position: [0, 0.5, 0],
                scale: [1, 1],
                texture: 'data/textures/system/placeholder.png',
                transparent: true,
                repeatX: 1,
                repeatY: 1,
            });
        else if (type === 'sprite')
            selDef.components.push({
                type: 'sprite',
                position: [0, 0.5, 0],
                scale: [1, 1],
                texture: 'data/textures/system/placeholder.png',
                transparent: true,
                repeatX: 1,
                repeatY: 1,
            });
        else if (type === 'plane')
            selDef.components.push({
                type: 'plane',
                position: [0, 0, 0],
                rotation: [-Math.PI / 2, 0, 0],
                scale: [1, 1],
                texture: 'data/textures/system/placeholder.png',
                transparent: false,
                repeatX: 1,
                repeatY: 1,
            });
        else if (type === 'fbx')
            selDef.components.push({
                type: 'fbx',
                position: [0, 0, 0],
                rotation: [0, 0, 0],
                scale: [1, 1, 1],
                model: '',
                texture: '',
                repeatX: 1,
                repeatY: 1,
            });
        else if (type === 'npc')
            selDef.components.push({
                type: 'npc',
                position: [0, 0, 0],
                rotation: [0, 0, 0],
                scale: [0.001, 0.001, 0.001],
                model: '',
                texture: '',
                idleAnimation: '',
                walkAnimation: '',
                runAnimation: '',
                jumpAnimation: '',
                walkSpeed: 1.5,
                runSpeed: 3.5,
                turnSpeed: 4,
                walkAnimationSpeed: 1,
                runAnimationSpeed: 1,
            });
        else if (type === 'collision-box')
            selDef.components.push({
                type: 'collision-box',
                position: [0, 0.5, 0],
                rotation: [0, 0, 0],
                size: [1, 1, 1],
            });
        else if (type === 'collision-sphere')
            selDef.components.push({
                type: 'collision-sphere',
                position: [0, 0.5, 0],
                radius: 0.5,
            });
        else if (type === 'collision-capsule')
            selDef.components.push({
                type: 'collision-capsule',
                position: [0, 0.5, 0],
                radius: 0.4,
                height: 1.0,
            });
        rebuildDefObjects(selDef);
        selectDefsComp(selDef.components.length - 1);
    }

    return (
        <>
            {sorted.map((def) => (
                <div
                    key={def.id}
                    class={'list-item' + (defsSelDefId === def.id ? ' selected' : '')}
                    onClick={() => {
                        defsSelDefId = def.id;
                        defsSelCompIdx = -1;
                        defsTransformControls.detach();
                        renderLeftPanel();
                        renderRightPanel();
                        rebuildDefsPreview();
                    }}
                >
                    <span class="list-icon">📦</span>
                    <span class="list-label">{def.name ?? ''}</span>
                </div>
            ))}
            <button
                class="list-add-btn"
                onClick={() => {
                    const id = generateId();
                    map.objectDefs.push({ id, name: 'New Object', components: [], scripts: [] });
                    defsSelDefId = id;
                    defsSelCompIdx = -1;
                    defsTransformControls.detach();
                    renderLeftPanel();
                    renderRightPanel();
                    rebuildDefsPreview();
                }}
            >
                + Add Definition
            </button>
            {selDef && (
                <>
                    <div class="list-section">{`"${selDef.name ?? ''}" components`}</div>
                    {selDef.components.map((comp, i) => (
                        <div
                            key={i}
                            class={'list-item' + (defsSelCompIdx === i ? ' selected' : '')}
                            onClick={() => selectDefsComp(i)}
                        >
                            <span class="list-icon">{compIcons[comp.type] ?? '?'}</span>
                            <span class="list-label">{`${comp.type} ${i + 1}`}</span>
                        </div>
                    ))}
                    <button class="list-add-btn" onClick={() => addComp('cube')}>
                        + Add Cube
                    </button>
                    <button class="list-add-btn" onClick={() => addComp('cylinder')}>
                        + Add Cylinder
                    </button>
                    <button class="list-add-btn" onClick={() => addComp('sphere')}>
                        + Add Sphere
                    </button>
                    <button class="list-add-btn" onClick={() => addComp('billboard')}>
                        + Add Billboard
                    </button>
                    <button class="list-add-btn" onClick={() => addComp('sprite')}>
                        + Add Sprite
                    </button>
                    <button class="list-add-btn" onClick={() => addComp('plane')}>
                        + Add Plane
                    </button>
                    <button class="list-add-btn" onClick={() => addComp('fbx')}>
                        + Add FBX Model
                    </button>
                    <button class="list-add-btn" onClick={() => addComp('npc')}>
                        + Add NPC
                    </button>
                    <button class="list-add-btn" onClick={() => addComp('collision-box')}>
                        + Add Collision Box
                    </button>
                    <button class="list-add-btn" onClick={() => addComp('collision-sphere')}>
                        + Add Collision Sphere
                    </button>
                    <button class="list-add-btn" onClick={() => addComp('collision-capsule')}>
                        + Add Collision Capsule
                    </button>
                </>
            )}
        </>
    );
}

// ---- Right panel ----

function renderRightPanel(): void {
    $('right-panel-header').textContent = activeTab === 'world' ? 'Properties' : 'Inspector';
    render(activeTab === 'world' ? <MapRightPanel /> : <DefsRightPanel />, $('right-panel-body'));
}

function RegionPanel() {
    const region = map.regions[regionSelIndex] as Region | undefined;
    if (!region) {
        return <div class="empty-msg">Select or add a region</div>;
    }
    return (
        <>
            <div class="entity-id">{region.id}</div>
            <div class="section-title">Region</div>
            <div class="field">
                <label>Name</label>
                <input
                    type="text"
                    defaultValue={region.name ?? ''}
                    onChange={(e) => {
                        region.name = (e.target as HTMLInputElement).value || undefined;
                        renderLeftPanel();
                    }}
                />
            </div>
            <button
                class="action-btn danger"
                onClick={() => {
                    const ri = regionSelIndex;
                    for (let i = 0; i < map.terrain.regionMap.length; i++) {
                        const v = map.terrain.regionMap[i]!;
                        if (v === ri) map.terrain.regionMap[i] = -1;
                        else if (v > ri) map.terrain.regionMap[i] = v - 1;
                    }
                    map.regions.splice(ri, 1);
                    regionSelIndex = Math.max(0, map.regions.length - 1);
                    updateRegionOverlay(ctx.regionOverlayTex, map.terrain, map.regions);
                    if (map.regions.length === 0) setTool('select');
                    else renderLeftPanel();
                    renderRightPanel();
                }}
            >
                Delete Region
            </button>
        </>
    );
}

function MapSettings() {
    let newW = map.terrain.width;
    let newD = map.terrain.depth;
    let newCS = map.terrain.cellSize;

    return (
        <>
            <div class="section-title">Terrain</div>
            <div class="field">
                <label>Width</label>
                <input
                    type="number"
                    step="1"
                    defaultValue={map.terrain.width.toFixed(3)}
                    onInput={(e) => {
                        newW = Math.max(
                            2,
                            Math.min(256, Math.round(parseFloat((e.target as HTMLInputElement).value) || 0)),
                        );
                    }}
                />
            </div>
            <div class="field">
                <label>Depth</label>
                <input
                    type="number"
                    step="1"
                    defaultValue={map.terrain.depth.toFixed(3)}
                    onInput={(e) => {
                        newD = Math.max(
                            2,
                            Math.min(256, Math.round(parseFloat((e.target as HTMLInputElement).value) || 0)),
                        );
                    }}
                />
            </div>
            <div class="field">
                <label>Cell Size</label>
                <input
                    type="number"
                    step="0.5"
                    defaultValue={map.terrain.cellSize.toFixed(3)}
                    onInput={(e) => {
                        newCS = Math.max(0.5, parseFloat((e.target as HTMLInputElement).value) || 0);
                    }}
                />
            </div>
            <TextureField
                label="Ground Texture"
                value={map.terrain.texture}
                onChange={(v) => {
                    map.terrain.texture = v;
                    rebuildTerrain(ctx, map.terrain);
                    terrainEditor.setMesh(ctx.terrainMesh, map.terrain, ctx.terrainSplatMap);
                    contourMesh.geometry = ctx.terrainMesh.geometry;
                    regionOverlayMesh.geometry = ctx.terrainMesh.geometry;
                }}
            />
            <div class="field">
                <label>Ground Repeat X</label>
                <input
                    type="number"
                    step="0.25"
                    defaultValue={map.terrain.repeatX.toFixed(3)}
                    onInput={(e) => {
                        map.terrain.repeatX = Math.max(0.25, parseFloat((e.target as HTMLInputElement).value) || 0);
                        rebuildTerrain(ctx, map.terrain);
                        terrainEditor.setMesh(ctx.terrainMesh, map.terrain, ctx.terrainSplatMap);
                        contourMesh.geometry = ctx.terrainMesh.geometry;
                        regionOverlayMesh.geometry = ctx.terrainMesh.geometry;
                    }}
                />
            </div>
            <div class="field">
                <label>Ground Repeat Y</label>
                <input
                    type="number"
                    step="0.25"
                    defaultValue={map.terrain.repeatY.toFixed(3)}
                    onInput={(e) => {
                        map.terrain.repeatY = Math.max(0.25, parseFloat((e.target as HTMLInputElement).value) || 0);
                        rebuildTerrain(ctx, map.terrain);
                        terrainEditor.setMesh(ctx.terrainMesh, map.terrain, ctx.terrainSplatMap);
                        contourMesh.geometry = ctx.terrainMesh.geometry;
                        regionOverlayMesh.geometry = ctx.terrainMesh.geometry;
                    }}
                />
            </div>
            <div class="section-title">Terrain Layers</div>
            {map.terrain.layers.map((layer, layerIdx) => (
                <div
                    class={'list-item' + (paintLayerIndex === layerIdx ? ' selected' : '')}
                    onClick={() => {
                        paintLayerIndex = layerIdx;
                        setTool('paint');
                        renderRightPanel();
                    }}
                >
                    <span class="list-label">{layer.name ?? ''}</span>
                    <button
                        class="tb-btn"
                        style={{ padding: '2px 7px', fontSize: '11px' }}
                        onClick={(e) => {
                            e.stopPropagation();
                            openLayerDialog(layerIdx);
                        }}
                    >
                        Edit
                    </button>
                    <button
                        class="tb-btn danger"
                        style={{ padding: '2px 7px', fontSize: '11px' }}
                        onClick={(e) => {
                            e.stopPropagation();
                            map.terrain.layers.splice(layerIdx, 1);
                            map.terrain.layerWeights.splice(layerIdx, 1);
                            if (paintLayerIndex >= map.terrain.layers.length) {
                                paintLayerIndex = Math.max(0, map.terrain.layers.length - 1);
                            }
                            rebuildTerrain(ctx, map.terrain);
                            terrainEditor.setMesh(ctx.terrainMesh, map.terrain, ctx.terrainSplatMap);
                            contourMesh.geometry = ctx.terrainMesh.geometry;
                            regionOverlayMesh.geometry = ctx.terrainMesh.geometry;
                            renderRightPanel();
                        }}
                    >
                        &#8722;
                    </button>
                </div>
            ))}
            {map.terrain.layers.length < 4 && (
                <button class="list-add-btn" onClick={() => openLayerDialog(-1)}>
                    + Add Layer
                </button>
            )}
            <button
                class="action-btn primary"
                onClick={() => {
                    const oldH = map.terrain.heights;
                    const oldW = map.terrain.width;
                    const oldD = map.terrain.depth;
                    const newH = new Array(newW * newD).fill(0) as number[];
                    const offsetX = Math.floor((newW - oldW) / 2);
                    const offsetZ = Math.floor((newD - oldD) / 2);
                    for (let z = 0; z < oldD; z++) {
                        for (let x = 0; x < oldW; x++) {
                            const nx = x + offsetX;
                            const nz = z + offsetZ;
                            if (nx >= 0 && nx < newW && nz >= 0 && nz < newD) {
                                newH[nz * newW + nx] = oldH[z * oldW + x] ?? 0;
                            }
                        }
                    }
                    map.terrain.layerWeights = map.terrain.layerWeights.map((weights) => {
                        const newWeights = new Array(newW * newD).fill(0) as number[];
                        for (let z = 0; z < oldD; z++) {
                            for (let x = 0; x < oldW; x++) {
                                const nx = x + offsetX;
                                const nz = z + offsetZ;
                                if (nx >= 0 && nx < newW && nz >= 0 && nz < newD) {
                                    newWeights[nz * newW + nx] = weights[z * oldW + x] ?? 0;
                                }
                            }
                        }
                        return newWeights;
                    });
                    const newRM = new Array(newW * newD).fill(-1) as number[];
                    for (let z = 0; z < oldD; z++) {
                        for (let x = 0; x < oldW; x++) {
                            const nx = x + offsetX;
                            const nz = z + offsetZ;
                            if (nx >= 0 && nx < newW && nz >= 0 && nz < newD)
                                newRM[nz * newW + nx] = map.terrain.regionMap[z * oldW + x] ?? -1;
                        }
                    }
                    map.terrain.regionMap = newRM;
                    map.terrain.width = newW;
                    map.terrain.depth = newD;
                    map.terrain.cellSize = newCS;
                    map.terrain.heights = newH;
                    rebuildTerrain(ctx, map.terrain);
                    terrainEditor.setMesh(ctx.terrainMesh, map.terrain, ctx.terrainSplatMap);
                    contourMesh.geometry = ctx.terrainMesh.geometry;
                    updateRegionOverlay(ctx.regionOverlayTex, map.terrain, map.regions);
                    regionOverlayMesh.geometry = ctx.terrainMesh.geometry;
                }}
            >
                Apply Terrain Size
            </button>
            <div class="section-title">Sky</div>
            <div class="field">
                <label>Color</label>
                <input
                    type="color"
                    defaultValue={map.sky.color}
                    onInput={(e) => {
                        map.sky.color = (e.target as HTMLInputElement).value;
                        applySky(ctx.scene, map.sky);
                    }}
                />
            </div>
            <TextureField
                label="Texture (equirectangular)"
                value={map.sky.texture ?? ''}
                onChange={(v) => {
                    map.sky.texture = v.trim() || null;
                    applySky(ctx.scene, map.sky);
                }}
            />
            <div class="section-title">Light</div>
            <div class="field">
                <label>Ambient Color</label>
                <input
                    type="color"
                    defaultValue={map.light.ambientColor}
                    onInput={(e) => {
                        map.light.ambientColor = (e.target as HTMLInputElement).value;
                        applyLight(ctx.ambientLight, ctx.sunLight, ctx.renderer, map.light);
                    }}
                />
            </div>
            <div class="field">
                <label>Ambient Intensity</label>
                <input
                    type="number"
                    step="0.1"
                    defaultValue={map.light.ambientIntensity.toFixed(3)}
                    onInput={(e) => {
                        map.light.ambientIntensity = Math.max(0, parseFloat((e.target as HTMLInputElement).value) || 0);
                        applyLight(ctx.ambientLight, ctx.sunLight, ctx.renderer, map.light);
                    }}
                />
            </div>
            <div class="field">
                <label>Sun Color</label>
                <input
                    type="color"
                    defaultValue={map.light.sunColor}
                    onInput={(e) => {
                        map.light.sunColor = (e.target as HTMLInputElement).value;
                        applyLight(ctx.ambientLight, ctx.sunLight, ctx.renderer, map.light);
                    }}
                />
            </div>
            <div class="field">
                <label>Sun Intensity</label>
                <input
                    type="number"
                    step="0.1"
                    defaultValue={map.light.sunIntensity.toFixed(3)}
                    onInput={(e) => {
                        map.light.sunIntensity = Math.max(0, parseFloat((e.target as HTMLInputElement).value) || 0);
                        applyLight(ctx.ambientLight, ctx.sunLight, ctx.renderer, map.light);
                    }}
                />
            </div>
            <Vec3Field
                label="Sun Position"
                vals={map.light.sunPosition}
                onChange={(i, v) => {
                    map.light.sunPosition[i] = v;
                    applyLight(ctx.ambientLight, ctx.sunLight, ctx.renderer, map.light);
                }}
            />
            <div class="field">
                <label>
                    <input
                        type="checkbox"
                        defaultChecked={map.light.shadows}
                        onChange={(e) => {
                            map.light.shadows = (e.target as HTMLInputElement).checked;
                            applyLight(ctx.ambientLight, ctx.sunLight, ctx.renderer, map.light);
                        }}
                    />
                    Shadows
                </label>
            </div>
        </>
    );
}

function InstancePanel({ instance }: { instance: ObjectInstance }) {
    if (isBuiltinId(instance.defId)) {
        return <BuiltinInstancePanel instance={instance} />;
    }
    return (
        <>
            <div class="entity-id">{instance.id}</div>
            <div class="section-title">Instance</div>
            <div class="field">
                <label>Type</label>
                <select
                    value={instance.defId}
                    onChange={(e) => {
                        const v = (e.target as HTMLSelectElement).value;
                        instance.defId = v;
                        const newDef = map.objectDefs.find((d) => d.id === v);
                        if (newDef) {
                            const wasSelected = mapSel === instance.id;
                            if (wasSelected) setObjectSelected(ctx, instance.id, false);
                            removeObjectInstance(ctx, instance.id);
                            addObjectInstance(ctx, newDef, instance);
                            if (wasSelected) setObjectSelected(ctx, instance.id, true);
                        }
                        renderLeftPanel();
                        renderRightPanel();
                    }}
                >
                    {map.objectDefs.map((d) => (
                        <option value={d.id}>{d.name ?? ''}</option>
                    ))}
                </select>
            </div>
            <Vec3Field
                label="Position"
                vals={instance.position}
                onChange={(i, v) => {
                    instance.position[i] = v;
                    const g = ctx.objectGroups.get(instance.id);
                    if (g) {
                        g.position.setComponent(i, v);
                        selectionBox.setFromObject(g);
                        syncObjectToInstanced(ctx, instance.id);
                    }
                }}
                attr={['pos-x', 'pos-y', 'pos-z']}
            />
            <Vec3Field
                label="Rotation"
                vals={instance.rotation}
                onChange={(i, v) => {
                    instance.rotation[i] = v;
                    const g = ctx.objectGroups.get(instance.id);
                    if (g) {
                        g.rotation.set(instance.rotation[0], instance.rotation[1], instance.rotation[2]);
                        selectionBox.setFromObject(g);
                        syncObjectToInstanced(ctx, instance.id);
                    }
                }}
                attr={['rot-x', 'rot-y', 'rot-z']}
            />
            <Vec3Field
                label="Scale"
                vals={instance.scale}
                onChange={(i, v) => {
                    instance.scale[i] = Math.max(0.001, v);
                    const g = ctx.objectGroups.get(instance.id);
                    if (g) {
                        g.scale.setComponent(i, Math.max(0.001, v));
                        selectionBox.setFromObject(g);
                        syncObjectToInstanced(ctx, instance.id);
                    }
                }}
                attr={['scl-x', 'scl-y', 'scl-z']}
            />
            <button
                class="action-btn danger"
                onClick={() => {
                    removeObjectInstance(ctx, instance.id);
                    map.objects = map.objects.filter((o) => o.id !== instance.id);
                    clearSelection();
                }}
            >
                Delete Instance
            </button>
        </>
    );
}

function BuiltinInstancePanel({ instance }: { instance: ObjectInstance }) {
    return (
        <>
            <div class="entity-id">{instance.id}</div>
            <div class="section-title">{BUILTIN_LABELS[instance.defId] ?? 'Built-in'}</div>
            {instance.id === addPointsInstanceId ? (
                <>
                    <div class="add-points-note">Click terrain to add points. Right-click or Esc to finish.</div>
                    <button class="action-btn primary" onClick={() => finishAddPoints()}>
                        Finish Shape
                    </button>
                </>
            ) : (
                (instance.defId === BUILTIN_DEF_SPLINE_ID || instance.defId === BUILTIN_DEF_POLYGON_ID) && (
                    <button
                        class="action-btn primary"
                        onClick={() => {
                            addPointsInstanceId = instance.id;
                            setGhostDef(BUILTIN_DEF_POINT_ID);
                            renderLeftPanel();
                            renderRightPanel();
                        }}
                    >
                        Add Point
                    </button>
                )
            )}
            <Vec3Field
                label="Position"
                vals={instance.position}
                onChange={(i, v) => {
                    instance.position[i] = v;
                    const g = ctx.objectGroups.get(instance.id);
                    if (g) {
                        g.position.setComponent(i, v);
                        selectionBox.setFromObject(g);
                    }
                }}
                attr={['bi-pos-x', 'bi-pos-y', 'bi-pos-z']}
            />
            {instance.defId === BUILTIN_DEF_CIRCLE_ID && (
                <div class="field">
                    <label>Radius</label>
                    <input
                        type="number"
                        step="0.5"
                        defaultValue={(instance.radius ?? 5).toFixed(3)}
                        onInput={(e) => {
                            instance.radius = Math.max(0.1, parseFloat((e.target as HTMLInputElement).value) || 0);
                            removeObjectInstance(ctx, instance.id);
                            addBuiltinInstance(ctx, instance);
                            if (mapSel === instance.id) {
                                const g = ctx.objectGroups.get(instance.id);
                                if (g) {
                                    selectionBox.setFromObject(g);
                                    transformControls.attach(g);
                                }
                            }
                        }}
                    />
                </div>
            )}
            <button
                class="action-btn danger"
                onClick={() => {
                    removeObjectInstance(ctx, instance.id);
                    map.objects = map.objects.filter((o) => o.id !== instance.id);
                    clearSelection();
                }}
            >
                Delete
            </button>
        </>
    );
}

function MapRightPanel() {
    if (currentTool === 'region') return <RegionPanel />;
    if (!mapSel) return <div class="empty-msg">Select an entity or Map Settings</div>;
    if (mapSel === 'settings') return <MapSettings />;
    const instance = map.objects.find((o) => o.id === mapSel);
    if (instance) return <InstancePanel key={instance.id} instance={instance} />;
    return null;
}

function DefinitionBehavior({ def }: { def: ObjectDef }) {
    def.scripts ??= [];
    const hasNpcComponent = def.components.some((component) => component.type === 'npc');
    const addScript = () => {
        const fi = document.createElement('input');
        fi.type = 'file';
        fi.accept = '.js,text/javascript';
        fi.addEventListener('change', () => {
            const file = fi.files?.[0];
            if (!file) return;
            uploadScript(file)
                .then((path) => {
                    def.scripts.push(path);
                    renderRightPanel();
                })
                .catch((e: unknown) => alert(`Upload failed: ${String(e)}`));
        });
        fi.click();
    };
    return (
        <>
            <div class="section-title">Behavior</div>
            {def.scripts.map((script, i) => (
                <div class="field" key={`${script}-${i}`}>
                    <label>{`Script ${i + 1}`}</label>
                    <div class="texture-row">
                        <input
                            type="text"
                            defaultValue={script}
                            onChange={(e) => (def.scripts[i] = (e.target as HTMLInputElement).value)}
                        />
                        <button
                            class="tex-upload-btn"
                            title="Remove script"
                            onClick={() => {
                                def.scripts.splice(i, 1);
                                renderRightPanel();
                            }}
                        >
                            &times;
                        </button>
                    </div>
                </div>
            ))}
            <button class="action-btn" onClick={addScript}>
                + Add Script
            </button>
            <div class="field">
                <label>
                    <input
                        type="checkbox"
                        checked={def.player ?? false}
                        disabled={!hasNpcComponent}
                        onChange={(e) => {
                            const checked = (e.target as HTMLInputElement).checked;
                            if (checked) for (const candidate of map.objectDefs) candidate.player = false;
                            def.player = checked;
                            renderRightPanel();
                        }}
                    />
                    Player character
                </label>
            </div>
            <div class="field">
                <label>
                    <input
                        type="checkbox"
                        checked={def.holdable !== undefined}
                        onChange={(e) => {
                            def.holdable = (e.target as HTMLInputElement).checked
                                ? {
                                      type: 'gun',
                                      bone: 'mixamorigRightHand',
                                      position: [0, 0, 0],
                                      rotation: [0, 0, 0],
                                      scale: [1, 1, 1],
                                      muzzlePosition: [0.25, 0, 0],
                                      gun: {
                                          cooldown: 0.4,
                                          projectileSpeed: 45,
                                          projectileLifetime: 3,
                                          projectileRadius: 0.045,
                                          projectileLength: 0.22,
                                      },
                                  }
                                : undefined;
                            renderRightPanel();
                        }}
                    />
                    Holdable gun
                </label>
            </div>
            {def.holdable && (
                <>
                    <div class="field">
                        <label>Hand Bone</label>
                        <input
                            type="text"
                            defaultValue={def.holdable.bone}
                            onChange={(e) => (def.holdable!.bone = (e.target as HTMLInputElement).value)}
                        />
                    </div>
                    <Vec3Field label="Held Position" vals={def.holdable.position} onChange={(i, v) => (def.holdable!.position[i] = v)} />
                    <Vec3Field label="Held Rotation" vals={def.holdable.rotation} onChange={(i, v) => (def.holdable!.rotation[i] = v)} />
                    <Vec3Field label="Held Scale" vals={def.holdable.scale} onChange={(i, v) => (def.holdable!.scale[i] = Math.max(0.0001, v))} />
                    <Vec3Field label="Muzzle Position" vals={def.holdable.muzzlePosition} onChange={(i, v) => (def.holdable!.muzzlePosition[i] = v)} />
                    {([
                        ['Cooldown', 'cooldown', 0.05],
                        ['Projectile Speed', 'projectileSpeed', 0.1],
                        ['Projectile Lifetime', 'projectileLifetime', 0.1],
                        ['Projectile Radius', 'projectileRadius', 0.001],
                        ['Projectile Length', 'projectileLength', 0.001],
                    ] as const).map(([label, key, min]) => (
                        <div class="field" key={key}>
                            <label>{label}</label>
                            <input
                                type="number"
                                step="0.01"
                                defaultValue={def.holdable!.gun[key]}
                                onInput={(e) => (def.holdable!.gun[key] = Math.max(min, parseFloat((e.target as HTMLInputElement).value) || 0))}
                            />
                        </div>
                    ))}
                </>
            )}
        </>
    );
}

function DefsRightPanel() {
    if (!defsSelDefId) return <div class="empty-msg">Select a definition</div>;
    const def = map.objectDefs.find((d) => d.id === defsSelDefId);
    if (!def) return null;

    const hasComp = defsSelCompIdx >= 0 && defsSelCompIdx < def.components.length;
    const comp = hasComp ? def.components[defsSelCompIdx]! : null;

    const has3Size =
        comp && (comp.type === 'cube' || comp.type === 'cylinder' || comp.type === 'sphere' || comp.type === 'fbx' || comp.type === 'npc');
    const has2Size = comp && (comp.type === 'plane' || comp.type === 'billboard' || comp.type === 'sprite');
    const hasRot =
        comp &&
        (comp.type === 'cube' ||
            comp.type === 'cylinder' ||
            comp.type === 'sphere' ||
            comp.type === 'plane' ||
            comp.type === 'fbx' ||
            comp.type === 'npc' ||
            comp.type === 'collision-box');
    const isCollision =
        comp &&
        (comp.type === 'collision-box' ||
            comp.type === 'collision-sphere' ||
            comp.type === 'collision-capsule');

    return (
        <div key={`${def.id}-${defsSelCompIdx}`}>
            <div class="entity-id">{def.id}</div>
            <div class="section-title">Definition</div>
            <div class="field">
                <label>Name</label>
                <input
                    type="text"
                    defaultValue={def.name ?? ''}
                    onChange={(e) => {
                        def.name = (e.target as HTMLInputElement).value || undefined;
                        renderLeftPanel();
                    }}
                />
            </div>
            <DefinitionBehavior def={def} />
            <button
                class="action-btn danger"
                onClick={() => {
                    const defId = def.id;
                    for (const obj of map.objects.filter((o) => o.defId === defId)) {
                        removeObjectInstance(ctx, obj.id);
                    }
                    map.objects = map.objects.filter((o) => o.defId !== defId);
                    map.objectDefs = map.objectDefs.filter((d) => d.id !== defId);
                    defsSelDefId = null;
                    defsSelCompIdx = -1;
                    defsTransformControls.detach();
                    while (defsGroup.children.length > 0) defsGroup.remove(defsGroup.children[0]!);
                    renderLeftPanel();
                    renderRightPanel();
                }}
            >
                Delete Definition
            </button>
            {comp && (
                <>
                    <div class="section-title">Component</div>
                    <div class="field">
                        <label>Type</label>
                        <select
                            defaultValue={comp.type}
                            onChange={(e) => {
                                const v = (e.target as HTMLSelectElement).value;
                                if (v === comp.type) return;
                                const rot3: [number, number, number] =
                                    'rotation' in comp ? (comp as CubeComponent).rotation : [0, 0, 0];
                                const sc3: [number, number, number] =
                                    'scale' in comp && (comp as CubeComponent).scale?.length === 3
                                        ? ((comp as CubeComponent).scale as [number, number, number])
                                        : [1, 1, 1];
                                const sc2: [number, number] =
                                    'scale' in comp
                                        ? [
                                              (comp as BillboardComponent).scale[0] ?? 1,
                                              (comp as BillboardComponent).scale[1] ?? 1,
                                          ]
                                        : [1, 1];
                                const isColSrc =
                                    comp.type === 'collision-box' ||
                                    comp.type === 'collision-sphere' ||
                                    comp.type === 'collision-capsule';
                                const isModelSrc = comp.type === 'fbx' || comp.type === 'npc';
                                const tex = isColSrc ? 'data/textures/system/placeholder.png' : comp.texture;
                                const transp = isColSrc || isModelSrc ? false : comp.transparent;
                                const repX = isColSrc || comp.type === 'npc' ? 1 : comp.repeatX;
                                const repY = isColSrc || comp.type === 'npc' ? 1 : comp.repeatY;
                                if (
                                    v === 'collision-box' ||
                                    v === 'collision-sphere' ||
                                    v === 'collision-capsule'
                                ) {
                                    const colSize: [number, number, number] =
                                        comp.type === 'collision-box'
                                            ? (comp as CollisionBoxComponent).size
                                            : [1, 1, 1];
                                    const colRadius =
                                        comp.type === 'collision-sphere' || comp.type === 'collision-capsule'
                                            ? (comp as CollisionSphereComponent).radius
                                            : 0.5;
                                    if (v === 'collision-box')
                                        def.components[defsSelCompIdx] = {
                                            type: 'collision-box',
                                            position: comp.position,
                                            rotation: rot3,
                                            size: colSize,
                                        };
                                    else if (v === 'collision-sphere')
                                        def.components[defsSelCompIdx] = {
                                            type: 'collision-sphere',
                                            position: comp.position,
                                            radius: colRadius,
                                        };
                                    else
                                        def.components[defsSelCompIdx] = {
                                            type: 'collision-capsule',
                                            position: comp.position,
                                            radius: colRadius,
                                            height: comp.type === 'collision-capsule'
                                                ? (comp as CollisionCapsuleComponent).height
                                                : 1.0,
                                        };
                                    rebuildDefObjects(def);
                                    selectDefsComp(defsSelCompIdx);
                                    return;
                                }
                                if (v === 'cube')
                                    def.components[defsSelCompIdx] = {
                                        type: 'cube',
                                        position: comp.position,
                                        rotation: rot3,
                                        scale: sc3,
                                        texture: tex,
                                        transparent: transp,
                                        repeatX: repX,
                                        repeatY: repY,
                                    };
                                else if (v === 'cylinder')
                                    def.components[defsSelCompIdx] = {
                                        type: 'cylinder',
                                        position: comp.position,
                                        rotation: rot3,
                                        scale: sc3,
                                        texture: tex,
                                        transparent: transp,
                                        repeatX: repX,
                                        repeatY: repY,
                                    };
                                else if (v === 'sphere')
                                    def.components[defsSelCompIdx] = {
                                        type: 'sphere',
                                        position: comp.position,
                                        rotation: rot3,
                                        scale: sc3,
                                        texture: tex,
                                        transparent: transp,
                                        repeatX: repX,
                                        repeatY: repY,
                                    };
                                else if (v === 'plane')
                                    def.components[defsSelCompIdx] = {
                                        type: 'plane',
                                        position: comp.position,
                                        rotation: rot3,
                                        scale: sc2,
                                        texture: tex,
                                        transparent: transp,
                                        repeatX: repX,
                                        repeatY: repY,
                                    };
                                else if (v === 'sprite')
                                    def.components[defsSelCompIdx] = {
                                        type: 'sprite',
                                        position: comp.position,
                                        scale: sc2,
                                        texture: tex,
                                        transparent: transp,
                                        repeatX: repX,
                                        repeatY: repY,
                                    };
                                else if (v === 'fbx')
                                    def.components[defsSelCompIdx] = {
                                        type: 'fbx',
                                        position: comp.position,
                                        rotation: rot3,
                                        scale: sc3,
                                        model: '',
                                        texture: '',
                                        repeatX: repX,
                                        repeatY: repY,
                                    };
                                else if (v === 'npc')
                                    def.components[defsSelCompIdx] = {
                                        type: 'npc',
                                        position: comp.position,
                                        rotation: rot3,
                                        scale: sc3,
                                        model: '',
                                        texture: tex,
                                        idleAnimation: '',
                                        walkAnimation: '',
                                        runAnimation: '',
                                        jumpAnimation: '',
                                        walkSpeed: 1.5,
                                        runSpeed: 3.5,
                                        turnSpeed: 4,
                                        walkAnimationSpeed: 1,
                                        runAnimationSpeed: 1,
                                    };
                                else
                                    def.components[defsSelCompIdx] = {
                                        type: 'billboard',
                                        position: comp.position,
                                        scale: sc2,
                                        texture: tex,
                                        transparent: transp,
                                        repeatX: repX,
                                        repeatY: repY,
                                    };
                                rebuildDefObjects(def);
                                selectDefsComp(defsSelCompIdx);
                            }}
                        >
                            {[
                                'cube',
                                'cylinder',
                                'sphere',
                                'billboard',
                                'sprite',
                                'plane',
                                'fbx',
                                'npc',
                                'collision-box',
                                'collision-sphere',
                                'collision-capsule',
                            ].map((t) => (
                                <option value={t}>{t}</option>
                            ))}
                        </select>
                    </div>
                    <Vec3Field
                        label="Position"
                        vals={comp.position}
                        onChange={(i, v) => {
                            comp.position[i] = v;
                            const mesh = getDefsCompMesh();
                            if (mesh) mesh.position.setComponent(i, v);
                        }}
                        attr={['comp-pos-x', 'comp-pos-y', 'comp-pos-z']}
                    />
                    {has3Size && (
                        <Vec3Field
                            label="Scale"
                            vals={
                                (comp as CubeComponent | CylinderComponent | SphereComponent | FbxModelComponent | NpcComponent).scale
                            }
                            onChange={(i, v) => {
                                const minSc = comp.type === 'fbx' || comp.type === 'npc' ? 0.0001 : 0.01;
                                (comp as CubeComponent).scale[i] = Math.max(minSc, v);
                                const mesh = getDefsCompMesh();
                                if (mesh) mesh.scale.setComponent(i, Math.max(minSc, v));
                            }}
                            attr={['comp-sz-x', 'comp-sz-y', 'comp-sz-z']}
                        />
                    )}
                    {has2Size && (
                        <Vec2Field
                            label="Scale"
                            vals={(comp as PlaneComponent | BillboardComponent | SpriteComponent).scale}
                            onChange={(i, v) => {
                                (comp as PlaneComponent).scale[i] = Math.max(0.01, v);
                                const mesh = getDefsCompMesh();
                                if (mesh) mesh.scale.setComponent(i, Math.max(0.01, v));
                            }}
                            attr={['comp-sz-x', 'comp-sz-y']}
                        />
                    )}
                    {hasRot && (
                        <Vec3Field
                            label="Rotation"
                            vals={
                                (
                                    comp as
                                        | CubeComponent
                                        | CylinderComponent
                                        | SphereComponent
                                        | PlaneComponent
                                        | FbxModelComponent
                                        | NpcComponent
                                        | CollisionBoxComponent
                                ).rotation
                            }
                            onChange={(i, v) => {
                                (comp as CubeComponent).rotation[i] = v;
                                const mesh = getDefsCompMesh();
                                if (mesh)
                                    mesh.rotation.set(
                                        (comp as CubeComponent).rotation[0],
                                        (comp as CubeComponent).rotation[1],
                                        (comp as CubeComponent).rotation[2],
                                    );
                            }}
                            attr={['comp-rot-x', 'comp-rot-y', 'comp-rot-z']}
                        />
                    )}
                    {isCollision ? (
                        <>
                            {comp.type === 'collision-box' && (
                                <Vec3Field
                                    label="Size"
                                    vals={(comp as CollisionBoxComponent).size}
                                    onChange={(i, v) => {
                                        (comp as CollisionBoxComponent).size[i] = Math.max(0.01, v);
                                        rebuildDefObjects(def);
                                    }}
                                    attr={['comp-col-sx', 'comp-col-sy', 'comp-col-sz']}
                                />
                            )}
                            {(comp.type === 'collision-sphere' || comp.type === 'collision-capsule') && (
                                <div class="field">
                                    <label>Radius</label>
                                    <input
                                        type="number"
                                        step="0.05"
                                        defaultValue={(comp as CollisionSphereComponent).radius.toFixed(3)}
                                        onInput={(e) => {
                                            (comp as CollisionSphereComponent).radius = Math.max(
                                                0.01,
                                                parseFloat((e.target as HTMLInputElement).value) || 0
                                            );
                                            rebuildDefObjects(def);
                                        }}
                                    />
                                </div>
                            )}
                            {comp.type === 'collision-capsule' && (
                                <div class="field">
                                    <label>Height</label>
                                    <input
                                        type="number"
                                        step="0.1"
                                        defaultValue={(comp as CollisionCapsuleComponent).height.toFixed(3)}
                                        onInput={(e) => {
                                            (comp as CollisionCapsuleComponent).height = Math.max(
                                                0,
                                                parseFloat((e.target as HTMLInputElement).value) || 0
                                            );
                                            rebuildDefObjects(def);
                                        }}
                                    />
                                </div>
                            )}
                        </>
                    ) : comp.type === 'npc' ? (
                        <>
                            <ModelField label="Model" value={comp.model} onChange={(v) => { comp.model = v; rebuildDefObjects(def); }} />
                            <TextureField label="Texture Override" value={comp.texture} onChange={(v) => { comp.texture = v; rebuildDefObjects(def); }} />
                            <ModelField label="Idle Animation" value={comp.idleAnimation} onChange={(v) => { comp.idleAnimation = v; rebuildDefObjects(def); }} />
                            <ModelField label="Walk Animation" value={comp.walkAnimation} onChange={(v) => { comp.walkAnimation = v; rebuildDefObjects(def); }} />
                            <ModelField label="Run Animation" value={comp.runAnimation} onChange={(v) => { comp.runAnimation = v; rebuildDefObjects(def); }} />
                            <ModelField label="Jump Animation" value={comp.jumpAnimation} onChange={(v) => { comp.jumpAnimation = v; rebuildDefObjects(def); }} />
                            <div class="field"><label>Walk Speed</label><input type="number" step="0.1" defaultValue={comp.walkSpeed} onInput={(e) => (comp.walkSpeed = Math.max(0.1, parseFloat((e.target as HTMLInputElement).value) || 0))} /></div>
                            <div class="field"><label>Run Speed</label><input type="number" step="0.1" defaultValue={comp.runSpeed} onInput={(e) => (comp.runSpeed = Math.max(0.1, parseFloat((e.target as HTMLInputElement).value) || 0))} /></div>
                            <div class="field"><label>Turn Speed (rad/s)</label><input type="number" step="0.1" defaultValue={comp.turnSpeed} onInput={(e) => (comp.turnSpeed = Math.max(0.1, parseFloat((e.target as HTMLInputElement).value) || 0))} /></div>
                            <div class="field"><label>Walk Animation Rate</label><input type="number" step="0.1" defaultValue={comp.walkAnimationSpeed} onInput={(e) => (comp.walkAnimationSpeed = Math.max(0.1, parseFloat((e.target as HTMLInputElement).value) || 0))} /></div>
                            <div class="field"><label>Run Animation Rate</label><input type="number" step="0.1" defaultValue={comp.runAnimationSpeed} onInput={(e) => (comp.runAnimationSpeed = Math.max(0.1, parseFloat((e.target as HTMLInputElement).value) || 0))} /></div>
                        </>
                    ) : comp.type === 'fbx' ? (
                        <>
                            <ModelField
                                label="Model"
                                value={(comp as FbxModelComponent).model}
                                onChange={(v) => {
                                    (comp as FbxModelComponent).model = v;
                                    rebuildDefObjects(def);
                                }}
                            />
                            <TextureField
                                label="Texture Override"
                                value={(comp as FbxModelComponent).texture}
                                onChange={(v) => {
                                    (comp as FbxModelComponent).texture = v;
                                    rebuildDefObjects(def);
                                }}
                            />
                        </>
                    ) : (
                        <>
                            <TextureField
                                label="Texture"
                                value={comp.texture}
                                onChange={(v) => {
                                    comp.texture = v;
                                    rebuildDefObjects(def);
                                }}
                            />
                            <div class="field">
                                <label>
                                    <input
                                        type="checkbox"
                                        defaultChecked={comp.transparent}
                                        onChange={(e) => {
                                            comp.transparent = (e.target as HTMLInputElement).checked;
                                            rebuildDefObjects(def);
                                        }}
                                    />
                                    Transparent
                                </label>
                            </div>
                        </>
                    )}
                    {!isCollision && comp.type !== 'npc' && (
                    <div class="field">
                        <label>Repeat X</label>
                        <input
                            type="number"
                            step="0.25"
                            defaultValue={comp.repeatX.toFixed(3)}
                            onInput={(e) => {
                                comp.repeatX = Math.max(0.25, parseFloat((e.target as HTMLInputElement).value) || 0);
                                rebuildDefObjects(def);
                            }}
                        />
                    </div>
                    )}
                    {!isCollision && comp.type !== 'npc' && (
                    <div class="field">
                        <label>Repeat Y</label>
                        <input
                            type="number"
                            step="0.25"
                            defaultValue={comp.repeatY.toFixed(3)}
                            onInput={(e) => {
                                comp.repeatY = Math.max(0.25, parseFloat((e.target as HTMLInputElement).value) || 0);
                                rebuildDefObjects(def);
                            }}
                        />
                    </div>
                    )}
                    <button
                        class="action-btn danger"
                        onClick={() => {
                            def.components.splice(defsSelCompIdx, 1);
                            if (!def.components.some((component) => component.type === 'npc')) def.player = false;
                            const newIdx = Math.min(defsSelCompIdx, def.components.length - 1);
                            rebuildDefObjects(def);
                            selectDefsComp(newIdx);
                        }}
                    >
                        Delete Component
                    </button>
                </>
            )}
        </div>
    );
}

// ---- App shell ----

function EditorShell() {
    return (
        <>
            <div id="header">
                <button id="tab-world" class="tab-btn active">
                    World Editor
                </button>
                <button id="tab-defs" class="tab-btn">
                    Object Defs
                </button>
                <div class="sep" />
                <div id="toolbar-world" class="toolbar">
                    <button id="btn-select" class="tb-btn active" title="Select">
                        Select
                    </button>
                    <button id="btn-place" class="tb-btn" title="Place">
                        Place
                    </button>
                    <button id="btn-raise" class="tb-btn" title="Raise terrain">
                        Raise
                    </button>
                    <button id="btn-lower" class="tb-btn" title="Lower terrain">
                        Lower
                    </button>
                    <button id="btn-level" class="tb-btn" title="Level terrain">
                        Level
                    </button>
                    <button id="btn-paint" class="tb-btn" title="Paint terrain">
                        Paint
                    </button>
                    <button id="btn-scatter" class="tb-btn" title="Scatter objects">
                        Scatter
                    </button>
                    <button id="btn-erase" class="tb-btn" title="Erase objects">
                        Erase
                    </button>
                    <div id="brush-controls">
                        <label>Brush</label>
                        <input type="range" id="brush-size" min="1" max="128" value="4" />
                        <span id="brush-size-label">4</span>
                    </div>
                    <div id="scatter-controls">
                        <label>Intensity</label>
                        <input type="range" id="scatter-intensity" min="1" max="20" value="5" />
                        <span id="scatter-intensity-label">5</span>
                    </div>
                    <div class="sep" />
                    <button id="btn-translate" class="tb-btn active" title="Move">
                        &#8651; Pos
                    </button>
                    <button id="btn-rotate" class="tb-btn" title="Rotate">
                        &#8635; Rot
                    </button>
                    <button id="btn-scale" class="tb-btn" title="Scale">
                        &#8862; Scale
                    </button>
                </div>
                <div id="toolbar-defs" class="toolbar" style="display:none">
                    <button id="btn-add-def" class="tb-btn">
                        + Add Def
                    </button>
                    <button id="btn-del-def" class="tb-btn danger">
                        &#8722; Del Def
                    </button>
                    <div class="sep" />
                    <button id="btn-add-cube" class="tb-btn">
                        + Cube
                    </button>
                    <button id="btn-add-cylinder" class="tb-btn">
                        + Cylinder
                    </button>
                    <button id="btn-add-sphere" class="tb-btn">
                        + Sphere
                    </button>
                    <button id="btn-add-billboard" class="tb-btn">
                        + Billboard
                    </button>
                    <button id="btn-add-sprite" class="tb-btn">
                        + Sprite
                    </button>
                    <button id="btn-add-plane" class="tb-btn">
                        + Plane
                    </button>
                    <button id="btn-add-fbx" class="tb-btn">
                        + FBX
                    </button>
                    <button id="btn-del-comp" class="tb-btn danger">
                        &#8722; Del Comp
                    </button>
                    <div class="sep" />
                    <button id="btn-defs-translate" class="tb-btn active" title="Move">
                        &#8651; Pos
                    </button>
                    <button id="btn-defs-rotate" class="tb-btn" title="Rotate">
                        &#8635; Rot
                    </button>
                    <button id="btn-defs-scale" class="tb-btn" title="Scale">
                        &#8862; Scale
                    </button>
                </div>
                <div class="spacer" />
                <span id="stats" />
                <button id="btn-save" class="tb-btn green">
                    Save
                </button>
            </div>
            <div id="main">
                <div id="left-panel">
                    <div id="left-panel-header">Entities</div>
                    <div id="left-panel-body" />
                </div>
                <div id="viewport" />
                <div id="right-panel">
                    <div id="right-panel-header">Properties</div>
                    <div id="right-panel-body" />
                </div>
            </div>
            <div id="layer-dialog-root" />
        </>
    );
}

// ---- Layer dialog ----

interface LayerDialogState {
    open: boolean;
    layerIdx: number;
}

let layerDialogState: LayerDialogState = { open: false, layerIdx: -1 };

function renderLayerDialog(): void {
    render(<LayerDialog state={layerDialogState} />, $('layer-dialog-root'));
}

function closeLayerDialog(): void {
    layerDialogState = { open: false, layerIdx: -1 };
    renderLayerDialog();
}

function openLayerDialog(layerIdx: number): void {
    layerDialogState = { open: true, layerIdx };
    renderLayerDialog();
}

function LayerDialog({ state }: { state: LayerDialogState }) {
    if (!state.open) return null;

    const isEdit = state.layerIdx >= 0;
    const layer = isEdit ? map.terrain.layers[state.layerIdx] : undefined;

    let nameInp: HTMLInputElement | null = null;
    let texInp: HTMLInputElement | null = null;
    let repeatXInp: HTMLInputElement | null = null;
    let repeatYInp: HTMLInputElement | null = null;

    function handleSave(): void {
        const name = (nameInp?.value ?? '').trim() || 'Layer';
        const texture = (texInp?.value ?? '').trim() || map.terrain.texture;
        const repeatX = Math.max(0.25, parseFloat(repeatXInp?.value ?? '') || 1);
        const repeatY = Math.max(0.25, parseFloat(repeatYInp?.value ?? '') || 1);
        if (isEdit && layer) {
            layer.name = name;
            layer.texture = texture;
            layer.repeatX = repeatX;
            layer.repeatY = repeatY;
        } else {
            const newIndex = map.terrain.layers.length;
            map.terrain.layers.push({ id: generateId(), name, texture, repeatX, repeatY });
            map.terrain.layerWeights[newIndex] = new Array(map.terrain.width * map.terrain.depth).fill(0) as number[];
            paintLayerIndex = newIndex;
        }
        rebuildTerrain(ctx, map.terrain);
        terrainEditor.setMesh(ctx.terrainMesh, map.terrain, ctx.terrainSplatMap);
        contourMesh.geometry = ctx.terrainMesh.geometry;
        regionOverlayMesh.geometry = ctx.terrainMesh.geometry;
        if (!isEdit) setTool('paint');
        closeLayerDialog();
        renderRightPanel();
    }

    function handleUpload(): void {
        const fi = document.createElement('input');
        fi.type = 'file';
        fi.accept = '.png,.jpg,.jpeg';
        fi.addEventListener('change', () => {
            const file = fi.files?.[0];
            if (!file) return;
            uploadTexture(file)
                .then((path) => {
                    if (texInp) texInp.value = path;
                })
                .catch((e: unknown) => alert(`Upload failed: ${String(e)}`));
        });
        fi.click();
    }

    return (
        <dialog ref={(el) => (el as HTMLDialogElement | null)?.showModal()}>
            <div id="layer-dialog-title">{isEdit ? 'Edit Layer' : 'Add Layer'}</div>
            <div class="field">
                <label>Name</label>
                <input
                    type="text"
                    ref={(el) => {
                        nameInp = el as HTMLInputElement | null;
                    }}
                    defaultValue={layer?.name ?? ''}
                    placeholder="e.g. Grass"
                />
            </div>
            <div class="field">
                <label>Texture</label>
                <div class="texture-row">
                    <input
                        type="text"
                        ref={(el) => {
                            texInp = el as HTMLInputElement | null;
                        }}
                        defaultValue={layer?.texture ?? map.terrain.texture}
                        placeholder="data/textures/..."
                    />
                    <button class="tex-upload-btn" title="Upload PNG or JPG texture" onClick={handleUpload}>
                        &#128194;
                    </button>
                </div>
            </div>
            <div class="field">
                <label>Repeat X</label>
                <input
                    type="number"
                    ref={(el) => {
                        repeatXInp = el as HTMLInputElement | null;
                    }}
                    defaultValue={String(layer?.repeatX ?? 1)}
                    min="0.25"
                    max="32"
                    step="0.5"
                />
            </div>
            <div class="field">
                <label>Repeat Y</label>
                <input
                    type="number"
                    ref={(el) => {
                        repeatYInp = el as HTMLInputElement | null;
                    }}
                    defaultValue={String(layer?.repeatY ?? 1)}
                    min="0.25"
                    max="32"
                    step="0.5"
                />
            </div>
            <div class="dialog-actions">
                <button class="dialog-btn secondary" onClick={closeLayerDialog}>
                    Cancel
                </button>
                <button class="dialog-btn primary" onClick={handleSave}>
                    Save
                </button>
            </div>
        </dialog>
    );
}

// ---- Tool management ----

function setTool(tool: MapTool): void {
    if (addPointsInstanceId) addPointsInstanceId = null;
    currentTool = tool;
    (['select', 'place', 'raise', 'lower', 'level', 'paint', 'scatter', 'erase'] as const).forEach((t) => {
        $(`btn-${t}`).classList.toggle('active', t === tool);
    });
    const isTerrain = tool === 'raise' || tool === 'lower' || tool === 'level' || tool === 'paint' || tool === 'region';
    const showBrush = isTerrain || tool === 'scatter' || tool === 'erase';
    $('brush-controls').classList.toggle('visible', showBrush);
    $('scatter-controls').classList.toggle('visible', tool === 'scatter');
    terrainEditor.showBrush(showBrush);
    contourMesh.visible = tool === 'raise' || tool === 'lower' || tool === 'level';
    regionOverlayMesh.visible = tool === 'region';
    if (tool !== 'select') {
        transformControls.detach();
        selectionBox.visible = false;
        if (isTerrain && tool !== 'region') {
            mapSel = 'settings';
        } else {
            mapSel = null;
        }
    }
    if (tool === 'place' || tool === 'scatter') {
        placeDefId = map.objectDefs[0]?.id ?? null;
        setGhostDef(tool === 'place' ? placeDefId : null);
    } else {
        setGhostDef(null);
    }
    if (tool !== 'scatter') scatterAccum = 0;
    renderLeftPanel();
    renderRightPanel();
}

function setTransformMode(mode: TransformMode): void {
    transformMode = mode;
    (['translate', 'rotate', 'scale'] as const).forEach((m) => {
        $(`btn-${m}`).classList.toggle('active', m === mode);
    });
    transformControls.setMode(mode);
}

function setDefsTransformMode(mode: TransformMode): void {
    defsTransformMode = mode;
    (['translate', 'rotate', 'scale'] as const).forEach((m) => {
        $(`btn-defs-${m}`).classList.toggle('active', m === mode);
    });
    defsTransformControls.setMode(mode);
}

// ---- Tab management ----

function switchTab(tab: Tab): void {
    activeTab = tab;
    $('tab-world').classList.toggle('active', tab === 'world');
    $('tab-defs').classList.toggle('active', tab === 'defs');
    ($('toolbar-world') as HTMLElement).style.display = tab === 'world' ? 'flex' : 'none';
    ($('toolbar-defs') as HTMLElement).style.display = tab === 'defs' ? 'flex' : 'none';

    if (tab === 'world') {
        orbitControls.enabled = true;
        defsOrbit.enabled = false;
        defsTransformControls.detach();
        defsTransformHelper.visible = false;
        transformHelper.visible = true;
        selectionBox.visible = mapSel !== null && mapSel !== 'settings';
    } else {
        orbitControls.enabled = false;
        defsOrbit.enabled = true;
        transformControls.detach();
        transformHelper.visible = false;
        selectionBox.visible = false;
        defsTransformHelper.visible = true;
        setGhostDef(null);
        rebuildDefsPreview();
    }
    renderLeftPanel();
    renderRightPanel();
}

// ---- Viewport events ----

function setupViewportEvents(): void {
    const canvas = ctx.renderer.domElement;

    canvas.addEventListener('mousedown', (e) => {
        if (e.button !== 0 && e.button !== 2) return;
        if (e.button === 0) {
            isMouseDown = true;
            mouseDownX = e.clientX;
            mouseDownY = e.clientY;
        }
        if (e.button === 2) isRightMouseDown = true;
        if (activeTab !== 'world') return;
        if (e.button === 2 && addPointsInstanceId) {
            finishAddPoints();
            return;
        }
        if (e.button === 0 && addPointsInstanceId) {
            const instance = map.objects.find((o) => o.id === addPointsInstanceId);
            if (instance) {
                const hit = getTerrainHit(e);
                if (!hit) return;
                const pts = (instance.points ??= []);
                pts.push([hit.x - instance.position[0], hit.y - instance.position[1], hit.z - instance.position[2]] as [
                    number,
                    number,
                    number,
                ]);
                removeObjectInstance(ctx, instance.id);
                addBuiltinInstance(ctx, instance);
                const g = ctx.objectGroups.get(instance.id);
                if (g && mapSel === instance.id) {
                    selectionBox.setFromObject(g);
                    transformControls.attach(g);
                }
                renderRightPanel();
            }
            return;
        }
        if (e.button === 0 && currentTool === 'place') {
            if (!placeDefId) return;
            const hit = getTerrainHit(e);
            if (!hit) return;
            const hx = Math.round(hit.x * 10) / 10;
            const hz = Math.round(hit.z * 10) / 10;
            const instance: ObjectInstance = {
                id: generateId(),
                defId: placeDefId,
                position: [hx, hit.y, hz],
                rotation: [0, 0, 0],
                scale: [1, 1, 1],
            };
            map.objects.push(instance);
            if (isBuiltinId(placeDefId)) {
                if (placeDefId === BUILTIN_DEF_SPLINE_ID || placeDefId === BUILTIN_DEF_POLYGON_ID) {
                    instance.points = [[0, 0, 0]];
                    addBuiltinInstance(ctx, instance);
                    setTool('select');
                    addPointsInstanceId = instance.id;
                    selectMapItem(instance.id);
                    setGhostDef(BUILTIN_DEF_POINT_ID);
                    return;
                }
                addBuiltinInstance(ctx, instance);
            } else {
                const def = map.objectDefs.find((d) => d.id === placeDefId);
                if (!def) return;
                addObjectInstance(ctx, def, instance);
            }
            renderLeftPanel();
        } else if (currentTool === 'raise' || currentTool === 'lower') {
            if (e.button !== 0) return;
            orbitControls.enabled = false;
            brushHit = terrainEditor.onMouseMove(e, ctx.camera, canvas, brushSize);
        } else if (currentTool === 'level') {
            if (e.button !== 0) return;
            orbitControls.enabled = false;
            brushHit = terrainEditor.onMouseMove(e, ctx.camera, canvas, brushSize);
            if (brushHit) levelTargetHeight = getTerrainY(map.terrain, brushHit.x, brushHit.z);
        } else if (currentTool === 'paint') {
            orbitControls.enabled = false;
            brushHit = terrainEditor.onMouseMove(e, ctx.camera, canvas, brushSize);
        } else if (currentTool === 'region') {
            if (e.button !== 0 && e.button !== 2) return;
            orbitControls.enabled = false;
            brushHit = terrainEditor.onMouseMove(e, ctx.camera, canvas, brushSize);
        } else if (currentTool === 'scatter' || currentTool === 'erase') {
            orbitControls.enabled = false;
            brushHit = getScatterHit(e);
        }
    });

    document.addEventListener('mouseup', (e) => {
        if (e.button === 0) {
            const wasDrag = Math.abs(e.clientX - mouseDownX) > 4 || Math.abs(e.clientY - mouseDownY) > 4;
            isMouseDown = false;
            if (activeTab === 'world' && currentTool === 'select' && !wasDrag && !transformControls.dragging) {
                const group = getObjectHit(e);
                if (group) {
                    selectMapItem(group.userData['instanceId'] as string);
                } else {
                    clearSelection();
                }
            }
        }
        if (e.button === 2) isRightMouseDown = false;
        if (
            currentTool === 'raise' ||
            currentTool === 'lower' ||
            currentTool === 'level' ||
            currentTool === 'paint' ||
            currentTool === 'region' ||
            currentTool === 'scatter' ||
            currentTool === 'erase'
        ) {
            orbitControls.enabled = true;
        }
    });

    canvas.addEventListener('mousemove', (e) => {
        if (activeTab !== 'world') return;
        if (currentTool === 'place') {
            updateGhost(e);
        } else if (
            currentTool === 'raise' ||
            currentTool === 'lower' ||
            currentTool === 'level' ||
            currentTool === 'paint' ||
            currentTool === 'region'
        ) {
            brushHit = terrainEditor.onMouseMove(e, ctx.camera, canvas, brushSize);
        } else if (currentTool === 'scatter' || currentTool === 'erase') {
            brushHit = getScatterHit(e);
        }
    });

    canvas.addEventListener('mouseleave', () => {
        if (ghostGroup) ghostGroup.visible = false;
    });

    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
}

// ---- Toolbar events ----

function setupToolbarEvents(): void {
    $('btn-select').addEventListener('click', () => setTool('select'));
    $('btn-place').addEventListener('click', () => setTool('place'));
    $('btn-raise').addEventListener('click', () => setTool('raise'));
    $('btn-lower').addEventListener('click', () => setTool('lower'));
    $('btn-level').addEventListener('click', () => setTool('level'));
    $('btn-paint').addEventListener('click', () => setTool('paint'));
    $('btn-scatter').addEventListener('click', () => setTool('scatter'));
    $('btn-erase').addEventListener('click', () => setTool('erase'));
    $('btn-translate').addEventListener('click', () => setTransformMode('translate'));
    $('btn-rotate').addEventListener('click', () => setTransformMode('rotate'));
    $('btn-scale').addEventListener('click', () => setTransformMode('scale'));

    $('btn-defs-translate').addEventListener('click', () => setDefsTransformMode('translate'));
    $('btn-defs-rotate').addEventListener('click', () => setDefsTransformMode('rotate'));
    $('btn-defs-scale').addEventListener('click', () => setDefsTransformMode('scale'));

    const brushSizeInp = $('brush-size') as HTMLInputElement;
    const brushSizeLbl = $('brush-size-label');
    brushSizeInp.addEventListener('input', () => {
        brushSize = parseInt(brushSizeInp.value, 10);
        brushSizeLbl.textContent = String(brushSize);
    });
    brushSize = parseInt(brushSizeInp.value, 10);
    brushSizeLbl.textContent = String(brushSize);

    const scatterIntensityInp = $('scatter-intensity') as HTMLInputElement;
    const scatterIntensityLbl = $('scatter-intensity-label');
    scatterIntensityInp.addEventListener('input', () => {
        scatterIntensity = parseInt(scatterIntensityInp.value, 10);
        scatterIntensityLbl.textContent = String(scatterIntensity);
    });
    scatterIntensity = parseInt(scatterIntensityInp.value, 10);
    scatterIntensityLbl.textContent = String(scatterIntensity);

    $('btn-add-def').addEventListener('click', () => {
        const id = generateId();
        map.objectDefs.push({ id, name: 'New Object', components: [], scripts: [] });
        defsSelDefId = id;
        defsSelCompIdx = -1;
        defsTransformControls.detach();
        renderLeftPanel();
        renderRightPanel();
        rebuildDefsPreview();
    });
    $('btn-del-def').addEventListener('click', () => {
        if (!defsSelDefId) return;
        map.objectDefs = map.objectDefs.filter((d) => d.id !== defsSelDefId);
        map.objects = map.objects.filter((o) => o.defId !== defsSelDefId);
        defsSelDefId = map.objectDefs[0]?.id ?? null;
        defsSelCompIdx = -1;
        defsTransformControls.detach();
        renderLeftPanel();
        renderRightPanel();
        rebuildDefsPreview();
    });
    $('btn-add-cube').addEventListener('click', () => {
        const def = map.objectDefs.find((d) => d.id === defsSelDefId);
        if (!def) return;
        def.components.push({
            type: 'cube',
            position: [0, 0.5, 0],
            rotation: [0, 0, 0],
            scale: [1, 1, 1],
            texture: 'data/textures/system/placeholder.png',
            transparent: false,
            repeatX: 1,
            repeatY: 1,
        });
        rebuildDefObjects(def);
        selectDefsComp(def.components.length - 1);
    });
    $('btn-add-cylinder').addEventListener('click', () => {
        const def = map.objectDefs.find((d) => d.id === defsSelDefId);
        if (!def) return;
        def.components.push({
            type: 'cylinder',
            position: [0, 0.5, 0],
            rotation: [0, 0, 0],
            scale: [1, 1, 1],
            texture: 'data/textures/system/placeholder.png',
            transparent: false,
            repeatX: 1,
            repeatY: 1,
        });
        rebuildDefObjects(def);
        selectDefsComp(def.components.length - 1);
    });
    $('btn-add-sphere').addEventListener('click', () => {
        const def = map.objectDefs.find((d) => d.id === defsSelDefId);
        if (!def) return;
        def.components.push({
            type: 'sphere',
            position: [0, 0.5, 0],
            rotation: [0, 0, 0],
            scale: [1, 1, 1],
            texture: 'data/textures/system/placeholder.png',
            transparent: false,
            repeatX: 1,
            repeatY: 1,
        });
        rebuildDefObjects(def);
        selectDefsComp(def.components.length - 1);
    });
    $('btn-add-billboard').addEventListener('click', () => {
        const def = map.objectDefs.find((d) => d.id === defsSelDefId);
        if (!def) return;
        def.components.push({
            type: 'billboard',
            position: [0, 0.5, 0],
            scale: [1, 1],
            texture: 'data/textures/system/placeholder.png',
            transparent: true,
            repeatX: 1,
            repeatY: 1,
        });
        rebuildDefObjects(def);
        selectDefsComp(def.components.length - 1);
    });
    $('btn-add-sprite').addEventListener('click', () => {
        const def = map.objectDefs.find((d) => d.id === defsSelDefId);
        if (!def) return;
        def.components.push({
            type: 'sprite',
            position: [0, 0.5, 0],
            scale: [1, 1],
            texture: 'data/textures/system/placeholder.png',
            transparent: true,
            repeatX: 1,
            repeatY: 1,
        });
        rebuildDefObjects(def);
        selectDefsComp(def.components.length - 1);
    });
    $('btn-add-plane').addEventListener('click', () => {
        const def = map.objectDefs.find((d) => d.id === defsSelDefId);
        if (!def) return;
        def.components.push({
            type: 'plane',
            position: [0, 0, 0],
            rotation: [-Math.PI / 2, 0, 0],
            scale: [1, 1],
            texture: 'data/textures/system/placeholder.png',
            transparent: false,
            repeatX: 1,
            repeatY: 1,
        });
        rebuildDefObjects(def);
        selectDefsComp(def.components.length - 1);
    });
    $('btn-add-fbx').addEventListener('click', () => {
        const def = map.objectDefs.find((d) => d.id === defsSelDefId);
        if (!def) return;
        def.components.push({
            type: 'fbx',
            position: [0, 0, 0],
            rotation: [0, 0, 0],
            scale: [1, 1, 1],
            model: '',
            texture: '',
            repeatX: 1,
            repeatY: 1,
        });
        rebuildDefObjects(def);
        selectDefsComp(def.components.length - 1);
    });
    $('btn-del-comp').addEventListener('click', () => {
        const def = map.objectDefs.find((d) => d.id === defsSelDefId);
        if (!def || defsSelCompIdx < 0) return;
        def.components.splice(defsSelCompIdx, 1);
        if (!def.components.some((component) => component.type === 'npc')) def.player = false;
        const newIdx = Math.min(defsSelCompIdx, def.components.length - 1);
        rebuildDefObjects(def);
        selectDefsComp(newIdx);
    });

    $('tab-world').addEventListener('click', () => switchTab('world'));
    $('tab-defs').addEventListener('click', () => switchTab('defs'));

    function triggerSave(): void {
        saveMap(map)
            .then(() => {
                const btn = $('btn-save');
                btn.textContent = 'Saved!';
                setTimeout(() => {
                    btn.textContent = 'Save';
                }, 1500);
            })
            .catch((e: unknown) => alert(`Save failed: ${String(e)}`));
    }

    $('btn-save').addEventListener('click', triggerSave);

    document.addEventListener('keydown', (e) => {
        if ((e.target as HTMLElement).tagName === 'INPUT') return;
        if ((e.ctrlKey || e.metaKey) && e.code === 'KeyS') {
            e.preventDefault();
            triggerSave();
            return;
        }
        keysDown.add(e.code);
        e.preventDefault();
        if (activeTab === 'world' && !e.repeat) {
            if (e.code === 'Escape' && addPointsInstanceId) {
                finishAddPoints();
            } else if (e.code === 'Delete' && mapSel && mapSel !== 'settings') {
                removeObjectInstance(ctx, mapSel);
                map.objects = map.objects.filter((o) => o.id !== mapSel);
                clearSelection();
            }
        }
    });
}

// ---- Main ----

async function main(): Promise<void> {
    render(<EditorShell />, document.getElementById('app')!);

    map = await loadMap();
    map.terrain.layers ??= [];
    map.terrain.layerWeights ??= [];
    map.regions ??= [];
    map.terrain.regionMap ??= new Array(map.terrain.width * map.terrain.depth).fill(-1) as number[];

    const viewport = $('viewport');
    ctx = createRenderer(viewport, map);
    for (const inst of map.objects) {
        if (isBuiltinId(inst.defId)) addBuiltinInstance(ctx, inst);
    }
    ctx.camera.position.set(0, 25, 40);

    // --- World editor controls ---

    orbitControls = new OrbitControls(ctx.camera, ctx.renderer.domElement);
    orbitControls.target.set(0, 0, 0);
    ctx.shadowOrigin = orbitControls.target;
    orbitControls.enableDamping = true;
    orbitControls.dampingFactor = 0.08;
    const mapW = map.terrain.width * map.terrain.cellSize;
    const mapD = map.terrain.depth * map.terrain.cellSize;
    orbitControls.minDistance = 2;
    orbitControls.maxDistance = Math.sqrt(mapW * mapW + mapD * mapD);

    const editorCamLS = 'wildwest_editor_cam';
    try {
        const raw = localStorage.getItem(editorCamLS);
        if (raw) {
            const s = JSON.parse(raw) as { cx: number; cy: number; cz: number; tx: number; ty: number; tz: number };
            const dist = Math.sqrt((s.cx - s.tx) ** 2 + (s.cy - s.ty) ** 2 + (s.cz - s.tz) ** 2);
            if (isFinite(dist) && dist >= orbitControls.minDistance && dist <= orbitControls.maxDistance) {
                ctx.camera.position.set(s.cx, s.cy, s.cz);
                orbitControls.target.set(s.tx, s.ty, s.tz);
            }
        }
    } catch {
        /* ignore */
    }

    orbitControls.update();
    let saveCamTimer = 0;
    orbitControls.addEventListener('change', () => {
        clearTimeout(saveCamTimer);
        saveCamTimer = window.setTimeout(() => {
            localStorage.setItem(
                editorCamLS,
                JSON.stringify({
                    cx: ctx.camera.position.x,
                    cy: ctx.camera.position.y,
                    cz: ctx.camera.position.z,
                    tx: orbitControls.target.x,
                    ty: orbitControls.target.y,
                    tz: orbitControls.target.z,
                }),
            );
        }, 500);
    });

    document.addEventListener('keyup', (e) => {
        keysDown.delete(e.code);
    });

    transformControls = new TransformControls(ctx.camera, ctx.renderer.domElement);
    transformControls.setMode(transformMode);
    transformControls.addEventListener('dragging-changed', (e) => {
        const dragging = (e as THREE.Event & { value: boolean }).value;
        orbitControls.enabled = !dragging;
        if (!dragging) {
            const group = transformControls.object as THREE.Group | undefined;
            if (group?.userData['isFbx']) {
                group.updateWorldMatrix(true, true);
                const bbox = group.userData['bbox'] as THREE.Box3 | undefined;
                if (bbox) bbox.setFromObject(group);
                else group.userData['bbox'] = new THREE.Box3().setFromObject(group);
            }
        }
    });
    transformControls.addEventListener('objectChange', () => {
        const group = transformControls.object as THREE.Group | undefined;
        if (group) syncInstanceFromGroup(group);
    });
    transformHelper = transformControls.getHelper();
    ctx.scene.add(transformHelper);

    selectionBox = new THREE.BoxHelper(new THREE.Object3D(), 0xff2222);
    selectionBox.visible = false;
    ctx.scene.add(selectionBox);

    terrainEditor = new TerrainEditor(map.terrain, ctx.terrainMesh, ctx.terrainSplatMap, ctx.scene);

    const regionSplatScale = new THREE.Vector2(
        1 / ((map.terrain.width - 1) * map.terrain.cellSize),
        1 / ((map.terrain.depth - 1) * map.terrain.cellSize),
    );
    regionOverlayMesh = new THREE.Mesh(
        ctx.terrainMesh.geometry,
        new THREE.ShaderMaterial({
            transparent: true,
            depthTest: true,
            depthWrite: false,
            polygonOffset: true,
            polygonOffsetFactor: -3,
            polygonOffsetUnits: -3,
            uniforms: {
                regionTex: { value: ctx.regionOverlayTex },
                splatScale: { value: regionSplatScale },
            },
            vertexShader: `
                uniform vec2 splatScale;
                varying vec2 vRegionUv;
                void main() {
                    vRegionUv = position.xz * splatScale + 0.5;
                    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
                }
            `,
            fragmentShader: `
                uniform sampler2D regionTex;
                varying vec2 vRegionUv;
                void main() {
                    vec4 col = texture2D(regionTex, vRegionUv);
                    if (col.a < 0.01) discard;
                    gl_FragColor = col;
                }
            `,
        }),
    );
    regionOverlayMesh.visible = false;
    ctx.scene.add(regionOverlayMesh);

    contourMesh = new THREE.Mesh(
        ctx.terrainMesh.geometry,
        new THREE.ShaderMaterial({
            transparent: true,
            depthTest: true,
            depthWrite: false,
            polygonOffset: true,
            polygonOffsetFactor: -2,
            polygonOffsetUnits: -2,
            vertexShader: `
            varying float vHeight;
            void main() {
                vHeight = position.y;
                gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
            }
        `,
            fragmentShader: `
            varying float vHeight;
            void main() {
                if (abs(vHeight) < 0.05) discard;
                float line = fract(vHeight * 10.0);
                float onLine = step(0.95, line) + step(line, 0.05);
                if (onLine < 0.01) discard;
                gl_FragColor = vec4(1.0, 0.85, 0.0, 0.85);
            }
        `,
        }),
    );
    contourMesh.visible = false;
    ctx.scene.add(contourMesh);

    // --- Defs preview scene ---

    defsScene = new THREE.Scene();
    defsScene.background = new THREE.Color(0x1a1a2e);

    const defsAmbient = new THREE.AmbientLight(0xffffff, 0.7);
    defsScene.add(defsAmbient);
    const defsSun = new THREE.DirectionalLight(0xffffff, 1.0);
    defsSun.position.set(5, 10, 5);
    defsScene.add(defsSun);

    const grid = new THREE.GridHelper(20, 20, 0x555555, 0x333333);
    defsScene.add(grid);
    const axes = new THREE.AxesHelper(2);
    defsScene.add(axes);

    defsGroup = new THREE.Group();
    defsScene.add(defsGroup);

    defsCamera = new THREE.PerspectiveCamera(60, viewport.clientWidth / viewport.clientHeight, 0.01, 200);
    defsCamera.position.set(3, 3, 3);

    defsOrbit = new OrbitControls(defsCamera, ctx.renderer.domElement);
    defsOrbit.target.set(0, 0, 0);
    defsOrbit.enableDamping = true;
    defsOrbit.dampingFactor = 0.1;
    defsOrbit.enabled = false;

    defsTransformControls = new TransformControls(defsCamera, ctx.renderer.domElement);
    defsTransformControls.setMode(defsTransformMode);
    defsTransformControls.addEventListener('dragging-changed', (e) => {
        defsOrbit.enabled = !(e as THREE.Event & { value: boolean }).value;
    });
    defsTransformControls.addEventListener('objectChange', () => {
        const mesh = defsTransformControls.object;
        if (mesh) syncCompFromMesh(mesh);
    });
    defsTransformHelper = defsTransformControls.getHelper();
    defsTransformHelper.visible = false;
    defsScene.add(defsTransformHelper);

    // --- Setup ---
    setupToolbarEvents();
    setupViewportEvents();
    renderLayerDialog();
    renderLeftPanel();
    renderRightPanel();

    // --- Render loop ---
    let lastTime = performance.now();
    function frame(): void {
        requestAnimationFrame(frame);
        const now = performance.now();
        const delta = Math.min((now - lastTime) / 1000, 0.1);
        lastTime = now;

        if (activeTab === 'world') {
            const moveSpeed = 120 * delta;
            if (keysDown.has('KeyW') || keysDown.has('KeyA') || keysDown.has('KeyS') || keysDown.has('KeyD')) {
                ctx.camera.getWorldDirection(_wasdForward);
                _wasdForward.y = 0;
                _wasdForward.normalize();
                _wasdRight.crossVectors(_wasdForward, THREE.Object3D.DEFAULT_UP).normalize();
                _wasdMove.set(0, 0, 0);
                if (keysDown.has('KeyW')) _wasdMove.addScaledVector(_wasdForward, moveSpeed);
                if (keysDown.has('KeyS')) _wasdMove.addScaledVector(_wasdForward, -moveSpeed);
                if (keysDown.has('KeyA')) _wasdMove.addScaledVector(_wasdRight, -moveSpeed);
                if (keysDown.has('KeyD')) _wasdMove.addScaledVector(_wasdRight, moveSpeed);
                ctx.camera.position.add(_wasdMove);
                orbitControls.target.add(_wasdMove);
            }
            orbitControls.update();
            const terrainSync = (id: string) => syncObjectToInstanced(ctx, id);
            if (isMouseDown && (currentTool === 'raise' || currentTool === 'lower') && brushHit) {
                terrainEditor.applyBrush(
                    brushHit,
                    currentTool === 'raise',
                    brushSize,
                    delta,
                    map.objects,
                    ctx.objectGroups,
                    terrainSync,
                );
            }
            if (isMouseDown && currentTool === 'level' && brushHit) {
                terrainEditor.applyLevelBrush(
                    brushHit,
                    levelTargetHeight,
                    brushSize,
                    delta,
                    map.objects,
                    ctx.objectGroups,
                    terrainSync,
                );
            }
            if ((isMouseDown || isRightMouseDown) && currentTool === 'paint' && brushHit) {
                terrainEditor.applyPaintBrush(brushHit, paintLayerIndex, brushSize, delta, isRightMouseDown);
            }
            if ((isMouseDown || isRightMouseDown) && currentTool === 'region' && brushHit) {
                const paintIdx = isRightMouseDown ? -1 : regionSelIndex;
                terrainEditor.applyRegionBrush(brushHit, paintIdx, brushSize);
                updateRegionOverlay(ctx.regionOverlayTex, map.terrain, map.regions);
            }
            if (isMouseDown && currentTool === 'scatter' && brushHit && placeDefId && !isBuiltinId(placeDefId)) {
                const def = map.objectDefs.find((d) => d.id === placeDefId);
                if (def) {
                    const { width, depth, cellSize } = map.terrain;
                    const halfW = (width * cellSize) / 2;
                    const halfD = (depth * cellSize) / 2;
                    scatterAccum += delta * brushSize * 0.5 * scatterIntensity;
                    while (scatterAccum >= 1) {
                        scatterAccum -= 1;
                        const angle = Math.random() * Math.PI * 2;
                        const dist = Math.sqrt(Math.random()) * brushSize;
                        const x = brushHit.x + Math.cos(angle) * dist;
                        const z = brushHit.z + Math.sin(angle) * dist;
                        if (x < -halfW || x > halfW || z < -halfD || z > halfD) continue;
                        const y = getTerrainY(map.terrain, x, z);
                        const rotY = isAutoRotatedDef(def) ? 0 : Math.random() * Math.PI * 2;
                        const instance: ObjectInstance = {
                            id: generateId(),
                            defId: placeDefId,
                            position: [Math.round(x * 10) / 10, y, Math.round(z * 10) / 10],
                            rotation: [0, rotY, 0],
                            scale: [1, 1, 1],
                        };
                        map.objects.push(instance);
                        addObjectInstance(ctx, def, instance);
                    }
                }
            }
            if (isMouseDown && currentTool === 'erase' && brushHit) {
                const hit = brushHit;
                const r2 = brushSize * brushSize;
                const toRemove = map.objects.filter((o) => {
                    const dx = o.position[0] - hit.x;
                    const dz = o.position[2] - hit.z;
                    return dx * dx + dz * dz <= r2;
                });
                if (toRemove.length > 0) {
                    if (mapSel && toRemove.some((o) => o.id === mapSel)) clearSelection();
                    for (const o of toRemove) removeObjectInstance(ctx, o.id);
                    const removeIds = new Set(toRemove.map((o) => o.id));
                    map.objects = map.objects.filter((o) => !removeIds.has(o.id));
                }
            }
            if (isRightMouseDown && currentTool === 'scatter' && brushHit) {
                const hit = brushHit;
                const r2 = brushSize * brushSize;
                const toRemove = map.objects.filter((o) => {
                    const dx = o.position[0] - hit.x;
                    const dz = o.position[2] - hit.z;
                    return dx * dx + dz * dz <= r2;
                });
                if (toRemove.length > 0) {
                    for (const o of toRemove) removeObjectInstance(ctx, o.id);
                    const removeIds = new Set(toRemove.map((o) => o.id));
                    map.objects = map.objects.filter((o) => !removeIds.has(o.id));
                }
            }
            renderFrame(ctx);
        } else {
            const canvas = ctx.renderer.domElement;
            const w = canvas.clientWidth;
            const h = canvas.clientHeight;
            if (w > 0 && h > 0) {
                const pr = ctx.renderer.getPixelRatio();
                if (canvas.width !== Math.floor(w * pr) || canvas.height !== Math.floor(h * pr)) {
                    ctx.camera.aspect = w / h;
                    ctx.camera.updateProjectionMatrix();
                    defsCamera.aspect = w / h;
                    defsCamera.updateProjectionMatrix();
                    ctx.renderer.setSize(w, h, false);
                }
            }
            defsOrbit.update();
            ctx.renderer.render(defsScene, defsCamera);
        }

        if (delta > 0) smoothFps += (1 / delta - smoothFps) * (1 - Math.exp(-delta * 4));
        const calls = ctx.renderer.info.render.calls;
        const tris = ctx.renderer.info.render.triangles;
        ($('stats') as HTMLSpanElement).textContent = `${Math.round(smoothFps)} fps | ${calls} draw | ${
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
