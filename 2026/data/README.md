# Game data

Runtime content is grouped by asset type first and by purpose second:

- `models/` — FBX geometry for animals, buildings, characters, items, nature, and props
- `animations/` — FBX animation clips grouped by animals and characters
- `textures/` — images using the same categories, plus terrain, world, and system assets
- `scripts/` — small gameplay modules executed by the script Web Worker
- `map.bin` — placed object instances and world settings
- `objdefs.bin` — reusable object definitions and component configuration

The editor stores newly uploaded models and textures in their respective `custom/`
directories. Character assets no longer have a separate top-level directory; both
players and NPCs use ObjectDefs with an NPC component and live in the normal
`models/characters`, `animations/characters`, and `textures/characters` folders.
