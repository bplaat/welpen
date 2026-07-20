"""Export each rigged farm animal and its useful actions to standalone FBX files."""

from pathlib import Path
import bpy

ROOT = Path(__file__).resolve().parents[1]
MODEL_DIR = ROOT / "data" / "models" / "animals"
ANIM_DIR = ROOT / "data" / "animations" / "animals"
MODEL_DIR.mkdir(parents=True, exist_ok=True)
ANIM_DIR.mkdir(parents=True, exist_ok=True)

ANIMALS = {
    "Chicken": ("Chicken Rig", "Chicken_Idle", "Chicken_Walk"),
    "Cow": ("Cow", "Cow_Idle", "Cow_Walk"),
    "Pig": ("Pig Rig", "Pig_Idle", "Pig_Walk"),
    "Sheep": ("Sheep Rig", "Sheep_Idle", "Sheep_Walk"),
}


def collection_objects(name: str):
    collection = bpy.data.collections[name]
    result = set(collection.all_objects)
    for obj in tuple(result):
        parent = obj.parent
        while parent is not None:
            result.add(parent)
            parent = parent.parent
    return result


def select(objects, armature_name: str):
    bpy.ops.object.select_all(action="DESELECT")
    for obj in objects:
        obj.hide_set(False)
        obj.hide_viewport = False
        obj.select_set(True)
    armature = bpy.data.objects[armature_name]
    armature.select_set(True)
    bpy.context.view_layer.objects.active = armature
    return armature


def export(path: Path, bake_animation: bool):
    bpy.ops.export_scene.fbx(
        filepath=str(path),
        use_selection=True,
        object_types={"ARMATURE", "MESH", "EMPTY"},
        apply_scale_options="FBX_SCALE_ALL",
        add_leaf_bones=False,
        path_mode="AUTO",
        bake_anim=bake_animation,
        bake_anim_use_all_actions=False,
        bake_anim_use_nla_strips=False,
        bake_anim_force_startend_keying=True,
    )


for animal, (armature_name, idle_name, walk_name) in ANIMALS.items():
    objects = collection_objects(animal)
    armature = select(objects, armature_name)
    if armature.animation_data is None:
        armature.animation_data_create()
    armature.animation_data.action = None
    export(MODEL_DIR / f"{animal}.fbx", False)
    for state, action_name in (("Idle", idle_name), ("Walk", walk_name)):
        action = bpy.data.actions[action_name]
        armature.animation_data.action = action
        bpy.context.scene.frame_start = int(action.frame_range[0])
        bpy.context.scene.frame_end = int(action.frame_range[1])
        select(objects, armature_name)
        export(ANIM_DIR / f"{animal}_{state}.fbx", True)

print("Exported:", ", ".join(ANIMALS))
