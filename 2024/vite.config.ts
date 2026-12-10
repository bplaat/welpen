/*
 * Copyright (c) 2026 Bastiaan van der Plaat
 *
 * SPDX-License-Identifier: MIT
 */

import { defineConfig } from 'vite';

// Relative asset paths, so the build works under /2024/ on the site and on any other path.
export default defineConfig({
    base: './',
    build: { target: 'es2022', outDir: 'target/dist' },
});
