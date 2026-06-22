/*
 * Copyright (c) 2026 Bastiaan van der Plaat
 *
 * SPDX-License-Identifier: MIT
 *
 * Migrates data/map.bin and data/objdefs.bin to replace all path strings that
 * previously pointed into data/map/ (textures, models) to the new flat layout
 * under data/ (e.g. data/map/textures/sky.jpg -> data/textures/sky.jpg).
 *
 * Usage: node scripts/migrate-map.mjs
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { BinaryReader, BinaryWriter, WireType } from '@bufbuild/protobuf/wire';

const OLD_PREFIX = 'data/map/';
const NEW_PREFIX = 'data/';

// Walk a protobuf message in wire format and replace path string fields.
// Returns [transformedBytes, wasChanged].
//
// Strategy for LEN fields:
//   1. Try to decode as UTF-8. If valid, treat as a string field.
//      - If it starts with the old prefix, replace it.
//      - Otherwise leave it alone.
//   2. If not valid UTF-8, assume it is a sub-message or raw bytes field and recurse.
//      - If recursion throws (invalid proto), leave the bytes unchanged.
function transformMessage(bytes) {
    const reader = new BinaryReader(bytes);
    const writer = new BinaryWriter();
    let changed = false;

    while (reader.pos < reader.len) {
        const [fieldNo, wireType] = reader.tag();

        if (wireType === WireType.LengthDelimited) {
            const data = reader.bytes();

            let isValidUtf8 = true;
            let str = '';
            try {
                str = new TextDecoder('utf-8', { fatal: true }).decode(data);
            } catch (_) {
                isValidUtf8 = false;
            }

            let newData;
            if (isValidUtf8) {
                if (str.startsWith(OLD_PREFIX)) {
                    newData = new TextEncoder().encode(NEW_PREFIX + str.slice(OLD_PREFIX.length));
                    changed = true;
                    console.log(`  ${str} -> ${NEW_PREFIX + str.slice(OLD_PREFIX.length)}`);
                } else {
                    newData = data;
                }
            } else {
                try {
                    const [transformed, subChanged] = transformMessage(data);
                    newData = transformed;
                    if (subChanged) changed = true;
                } catch (_) {
                    newData = data;
                }
            }

            writer.tag(fieldNo, WireType.LengthDelimited);
            writer.bytes(newData);
        } else {
            // Varint, Bit32, Bit64: write tag + raw bytes unchanged.
            writer.uint32(((fieldNo << 3) | wireType) >>> 0);
            writer.raw(reader.skip(wireType));
        }
    }

    return [writer.finish(), changed];
}

function migrateFile(path) {
    console.log(`\nMigrating ${path}...`);
    const input = readFileSync(path);
    const [output, changed] = transformMessage(new Uint8Array(input));
    if (changed) {
        writeFileSync(path, output);
        console.log(`  Saved.`);
    } else {
        console.log(`  No changes needed.`);
    }
}

migrateFile('data/map.bin');
migrateFile('data/objdefs.bin');
