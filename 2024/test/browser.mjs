/*
 * Copyright (c) 2026 Bastiaan van der Plaat
 *
 * SPDX-License-Identifier: MIT
 */

// Shared browser setup for the user tests: serves the build (target/dist) over HTTP, launches the locally
// installed Playwright Chromium or Firefox on it and collects page errors.
import { chromium, firefox } from 'playwright-core';
import { readdirSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize } from 'node:path';

const TYPES = {
    '.html': 'text/html',
    '.js': 'text/javascript',
    '.css': 'text/css',
    '.png': 'image/png',
    '.svg': 'image/svg+xml',
};

// Static file server on a free port for the built game.
async function serve(root) {
    const server = createServer((req, res) => {
        const path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^(\.\.[/\\])+/, '');
        const file = join(root, path.endsWith('/') ? path + 'index.html' : path);
        try {
            const body = readFileSync(file);
            res.writeHead(200, { 'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream' });
            res.end(body);
        } catch {
            res.writeHead(404);
            res.end();
        }
    });
    await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
    return server;
}

export async function launch(kind) {
    const base = process.env.HOME + '/Library/Caches/ms-playwright/';
    const exe = (() => {
        if (kind === 'firefox') {
            const d = base + readdirSync(base).find((x) => x.startsWith('firefox-')) + '/firefox/';
            return d + readdirSync(d).find((f) => f.endsWith('.app')) + '/Contents/MacOS/firefox';
        }
        const d = base + readdirSync(base).find((x) => x.startsWith('chromium-')) + '/chrome-mac-arm64/';
        const app = readdirSync(d).find((f) => f.endsWith('.app'));
        return d + app + '/Contents/MacOS/' + app.replace('.app', '');
    })();
    const browser = await (kind === 'firefox' ? firefox : chromium).launch({ executablePath: exe });
    // DPR=2 tests as on a sharp (retina) screen.
    const page = await browser.newPage({
        viewport: { width: 1440, height: 900 },
        deviceScaleFactor: +(process.env.DPR ?? 1),
    });
    const errs = [];
    page.on('pageerror', (e) => errs.push('pageerror: ' + e.message + ' ' + e.stack));
    page.on('console', (m) => {
        if (m.type() === 'error') errs.push('console: ' + m.text());
    });
    const server = await serve(join(process.cwd(), 'target/dist'));
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    const log = (...a) => console.log(`[${kind}]`, ...a);
    // A failed check is reported and makes the run exit with an error, after the rest of the test has run.
    let failed = 0;
    const check = (ok, what) => {
        if (!ok) failed++;
        log(ok ? 'ok:' : 'FAILED:', what);
    };
    // Fast-forward the running game, and convert world to screen coordinates.
    const ff = (secs) =>
        page.evaluate((s) => {
            const g = window.game;
            for (let i = 0; i < s * 30; i++) {
                for (const a of g.ais) a.update(1 / 30);
                g.w.update(1 / 30);
            }
        }, secs);
    const screen = (x, y) =>
        page.evaluate(
            ([x, y]) => {
                const c = window.game.cam;
                return { x: (x - c.x) * c.z, y: (y - c.y) * c.z };
            },
            [x, y],
        );
    const done = async () => {
        console.log(errs.length ? errs.join('\n') : `[${kind}] no errors`);
        await browser.close();
        server.close();
        if (failed || errs.length) process.exitCode = 1;
    };
    return { browser, page, errs, log, check, ff, screen, done };
}
