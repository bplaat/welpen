#!/usr/bin/env node
/*
 * Copyright (c) 2026 Bastiaan van der Plaat
 *
 * SPDX-License-Identifier: MIT
 *
 * Migration: split ObjectDefs out of map.bin into objdefs.bin.
 *
 * Reads data/map/map.bin (legacy World proto with object_defs at field 6),
 * strips field 6, writes the trimmed World back to data/map/map.bin, and
 * encodes the extracted ObjectDef payloads as an ObjectDefs message
 * (field 1) into data/map/objdefs.bin.
 *
 * Safe to re-run: if no field-6 data is found, objdefs.bin is left empty
 * and map.bin is rewritten as-is.
 *
 * Usage:
 *   node scripts/migrate-map.mjs
 */

import { readFileSync, writeFileSync, existsSync } from 'fs';

// ---- Varint codec ----

function readVarint(buf, pos) {
    let result = 0n;
    let shift = 0n;
    while (pos < buf.length) {
        const byte = buf[pos++];
        result |= BigInt(byte & 0x7f) << shift;
        if ((byte & 0x80) === 0) break;
        shift += 7n;
    }
    return { value: Number(result), pos };
}

function encodeVarint(value) {
    const bytes = [];
    let v = value >>> 0;
    while (v > 0x7f) {
        bytes.push((v & 0x7f) | 0x80);
        v >>>= 7;
    }
    bytes.push(v & 0x7f);
    return Buffer.from(bytes);
}

// ---- Proto3 binary splitter ----
// Walks the raw World message binary, collects each field's raw bytes.
// Returns { worldParts: Buffer[], objectDefPayloads: Buffer[] }.
// worldParts = all fields except 6 (ready to concat into a new World message).
// objectDefPayloads = raw payload bytes of each field-6 entry (an ObjectDef message).

function splitWorldBinary(src) {
    const worldParts = [];
    const objectDefPayloads = [];
    let pos = 0;

    while (pos < src.length) {
        const tagStart = pos;
        const { value: tag, pos: afterTag } = readVarint(src, pos);
        pos = afterTag;

        const fieldNum = tag >>> 3;
        const wireType = tag & 7;

        if (wireType === 2) {
            // Length-delimited: tag + varint(len) + bytes
            const { value: len, pos: afterLen } = readVarint(src, pos);
            pos = afterLen;
            const payload = src.slice(pos, pos + len);
            pos += len;

            if (fieldNum === 6) {
                objectDefPayloads.push(payload);
            } else {
                worldParts.push(src.slice(tagStart, pos));
            }
        } else if (wireType === 0) {
            // Varint value
            const { pos: afterVal } = readVarint(src, pos);
            worldParts.push(src.slice(tagStart, afterVal));
            pos = afterVal;
        } else if (wireType === 1) {
            // 64-bit fixed
            worldParts.push(src.slice(tagStart, pos + 8));
            pos += 8;
        } else if (wireType === 5) {
            // 32-bit fixed
            worldParts.push(src.slice(tagStart, pos + 4));
            pos += 4;
        } else {
            throw new Error(`Unsupported wire type ${wireType} at byte offset ${tagStart}`);
        }
    }

    return { worldParts, objectDefPayloads };
}

// ---- Encode ObjectDefs message ----
// ObjectDefs { repeated ObjectDef object_defs = 1; }
// Each entry is encoded as field 1, wire type 2 (tag = 0x0a).

function encodeObjectDefs(payloads) {
    const parts = payloads.map((payload) => {
        const tag = Buffer.from([0x0a]); // field 1, wire type 2
        const len = encodeVarint(payload.length);
        return Buffer.concat([tag, len, payload]);
    });
    return Buffer.concat(parts);
}

// ---- Main ----

const MAP_PATH = 'data/map/map.bin';
const OBJECTDEFS_PATH = 'data/map/objdefs.bin';

if (!existsSync(MAP_PATH)) {
    console.error(`Error: ${MAP_PATH} not found. Run from project root.`);
    process.exit(1);
}

if (existsSync(OBJECTDEFS_PATH)) {
    console.log(`${OBJECTDEFS_PATH} already exists - skipping migration.`);
    console.log('Delete it first if you want to re-run the migration.');
    process.exit(0);
}

const src = readFileSync(MAP_PATH);
console.log(`Read ${MAP_PATH}: ${src.length} bytes`);

const { worldParts, objectDefPayloads } = splitWorldBinary(src);

const newMapBin = Buffer.concat(worldParts);
const objectDefsBin = encodeObjectDefs(objectDefPayloads);

writeFileSync(MAP_PATH, newMapBin);
writeFileSync(OBJECTDEFS_PATH, objectDefsBin);

console.log(`Extracted ${objectDefPayloads.length} object def(s)`);
console.log(`Wrote ${MAP_PATH}: ${newMapBin.length} bytes`);
console.log(`Wrote ${OBJECTDEFS_PATH}: ${objectDefsBin.length} bytes`);
