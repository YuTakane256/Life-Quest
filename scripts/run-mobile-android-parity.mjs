import { spawnSync } from 'node:child_process';
import { lstatSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const require = createRequire(import.meta.url);
const { AndroidConfig } = require('expo/config-plugins');
const expoCli = require.resolve('expo/bin/cli');
const project = fileURLToPath(new URL('../apps/mobile/', import.meta.url));
const appId = 'com.yutakane.lifequest.parity';
const environment = {
    ...process.env,
    EXPO_NO_DOTENV: '1',
    LIFE_QUEST_APP_VARIANT: 'parity',
    LIFE_QUEST_PARITY_CAPTURE: '',
    LIFE_QUEST_PARITY_PROFILE: '',
    EXPO_PUBLIC_SUPABASE_URL: '',
    EXPO_PUBLIC_SUPABASE_ANON_KEY: '',
    // Keep the free-port search away from the usual Web/iOS/Android Metro on 8081.
    RCT_METRO_PORT: '8181',
};

function expo(args) {
    const result = spawnSync(process.execPath, [expoCli, ...args], { cwd: project, env: environment, stdio: 'inherit' });
    if (result.error) throw result.error;
    return result.status ?? 1;
}

async function main() {
    const { values: { device } } = parseArgs({ options: { device: { type: 'string' } } });
    if (!lstatSync(join(project, 'android'), { throwIfNoEntry: false })) {
        const status = expo(['prebuild', '--platform', 'android', '--no-install']);
        if (status !== 0) return status;
    }

    // Expo can delete an incomplete native project before building. Only pass
    // a complete parity project to it and leave other local projects untouched.
    try {
        if (!lstatSync(join(project, 'android')).isDirectory()) throw new Error('Expected an Android directory');
        const paths = AndroidConfig.Paths;
        const [gradle, manifest] = await Promise.all([
            paths.getAppBuildGradleAsync(project),
            paths.getAndroidManifestAsync(project).then((path) => AndroidConfig.Manifest.readAndroidManifestAsync(path)),
            paths.getProjectBuildGradleAsync(project),
            paths.getMainApplicationAsync(project),
        ]);

        // Expo's application ID reader also matches commented declarations.
        // Accept the single literal declaration used by generated Expo projects.
        const contents = gradle.contents.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^[ \t]*\/\/.*$/gm, '');
        const ids = contents.match(/\bapplicationId\b/g);
        const id = contents.match(/^[ \t]*applicationId(?:[ \t]*=[ \t]*|[ \t]+)['"]([^'"\r\n]+)['"][ \t]*;?[ \t]*(?:\/\/[^\r\n]*)?$/m)?.[1];
        const overrides = /\b(?:applicationIdSuffix|setApplicationId|setApplicationIdSuffix)\b/.test(contents);
        if (ids?.length !== 1 || id !== appId || overrides
            || await AndroidConfig.Package.getApplicationIdAsync(project) !== id) {
            throw new Error('Expected the single parity application ID');
        }
        const schemes = AndroidConfig.Scheme.getSchemesFromManifest(manifest);
        if (!schemes.includes('lifequest-parity') || schemes.includes('lifequest') || schemes.includes('lifequest-preview')) {
            throw new Error('Expected the parity URL scheme');
        }
    } catch {
        throw new Error('apps/mobile/android が検証版のAndroidプロジェクトではありません。既存のフォルダを保持したまま、Androidプロジェクトのない別の作業ツリーで実行してください。');
    }

    const args = ['run:android', '--port', '0'];
    if (device) args.push('--device', device);
    return expo(args);
}

try {
    process.exitCode = await main();
} catch (error) {
    console.error(error.message);
    process.exitCode = 1;
}
