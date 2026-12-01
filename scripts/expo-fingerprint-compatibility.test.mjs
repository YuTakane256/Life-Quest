// @vitest-environment node
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';

const requireFromMobile = createRequire(new URL('../apps/mobile/package.json', import.meta.url));
const requireFromExpo = createRequire(requireFromMobile.resolve('expo/package.json'));
const { createFingerprintAsync } = requireFromExpo('@expo/fingerprint');

it('keeps ignored files out of the Expo fingerprint and hashes included file changes', async () => {
    const project = await mkdtemp(join(tmpdir(), 'life-quest-fingerprint-'));
    try {
        const included = join(project, 'native', 'config.txt');
        const ignored = join(project, 'native', 'generated', 'cache.txt');
        await mkdir(join(project, 'native', 'generated'), { recursive: true });
        await Promise.all([
            writeFile(join(project, 'package.json'), '{"name":"fingerprint-fixture","version":"1.0.0"}'),
            writeFile(included, 'config one'),
            writeFile(ignored, 'cache one'),
        ]);

        const fingerprint = () => createFingerprintAsync(project, {
            platforms: ['ios'],
            // This fixture has no native dependencies. Skip the fallback npx React Native CLI.
            useRNCoreAutolinkingFromExpo: true,
            extraSources: [{ type: 'dir', filePath: 'native', reasons: ['fixture'] }],
            ignorePaths: ['native/generated/**'],
        });
        const original = await fingerprint();
        expect(original.sources).toEqual(expect.arrayContaining([expect.objectContaining({ filePath: 'native' })]));

        await writeFile(ignored, 'cache two');
        expect((await fingerprint()).hash).toBe(original.hash);

        await writeFile(included, 'config two');
        expect((await fingerprint()).hash).not.toBe(original.hash);
    } finally {
        await rm(project, { recursive: true, force: true });
    }
});
