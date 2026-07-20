# World scripts

Object definitions can reference small JavaScript modules from this directory. The game loads them in a shared module Web Worker, with independent state for every script and object instance.

Scripts may export `start(ctx)` and/or `update(ctx)`. The context contains:

- `delta`: seconds since this script's previous update.
- `self`: immutable `{ id, defId, position }` snapshot.
- `player`: immutable `{ position, heldDefId }` snapshot.
- `state`: mutable, JSON-serializable state private to this script instance. It is persisted with the world save.
- `distanceToPlayer()`: three-dimensional distance to the player.
- `giveHoldable(defId)`: asks the engine to equip a holdable definition.
- `destroySelf()`: asks the engine to remove this world instance.
- `randomPointInPolygon(nameOrId)`: returns a random world-space point inside a polygon object.
- `moveTo(position, mode)`: moves an NPC toward a point using `"walk"` or `"run"` animation and speed.

Commands are validated on the main thread. An exception disables only the failing script instance and is reported in the browser console. Scripts are trusted project content; Worker isolation is not a security boundary for hostile JavaScript.

Held items, destroyed scripted instances, and script state are stored per world in local storage. In development, use **Reset saved world** in the debug panel to restore the original map instances and spawn position.
