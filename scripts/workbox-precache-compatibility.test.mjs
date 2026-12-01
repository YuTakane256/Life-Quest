// @vitest-environment node
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { PWA_APP_SHELL_GLOB_PATTERNS } from '../src/config/pwaCache.ts';

const requireFromProject = createRequire(import.meta.url);
const requireFromPwaPlugin = createRequire(requireFromProject.resolve('vite-plugin-pwa/package.json'));
const { getManifest } = requireFromPwaPlugin('workbox-build');

it('discovers the app shell for precaching without adding images or ignored files', async () => {
    const output = await mkdtemp(join(tmpdir(), 'life-quest-precache-'));
    try {
        const shell = ['assets/app.js', 'assets/style.css', 'assets/nested/font.woff2', 'index.html'];
        await mkdir(join(output, 'assets', 'nested'), { recursive: true });
        const files = [...shell, 'assets/skip.js', 'assets/portrait.png', 'manifest.webmanifest'];
        await Promise.all(files.map(file => writeFile(join(output, file), file)));

        const { manifestEntries, warnings } = await getManifest({
            globDirectory: output,
            globPatterns: [...PWA_APP_SHELL_GLOB_PATTERNS],
            globIgnores: ['**/skip.js'],
        });

        expect(warnings).toEqual([]);
        expect(manifestEntries.map(({ url }) => url).sort()).toEqual(shell.toSorted());
    } finally {
        await rm(output, { recursive: true, force: true });
    }
});
