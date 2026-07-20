/*
 * Copyright (c) 2026 Bastiaan van der Plaat
 *
 * SPDX-License-Identifier: MIT
 */

import { describe, expect, it } from 'vitest';
import { turnToward } from './npc.ts';

describe('NPC turning', () => {
    it('limits rotation per frame instead of snapping', () => {
        expect(turnToward(0, Math.PI, 0.2)).toBeCloseTo(0.2);
    });

    it('uses the shortest direction across the angle boundary', () => {
        const result = turnToward(Math.PI - 0.1, -Math.PI + 0.1, 0.05);
        expect(result).toBeCloseTo(Math.PI - 0.05);
    });
});
