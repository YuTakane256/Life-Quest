import { spawnSync } from 'node:child_process';
import { lstatSync } from 'node:fs';
import { access } from 'node:fs/promises';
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
        if (!lstatSync(join(project, 'android')).isDirectory()
            || await AndroidConfig.Package.getApplicationIdAsync(project) !== appId) {
            throw new Error('Expected the parity application ID');
        }
        const paths = AndroidConfig.Paths;
        await Promise.all([
            paths.getProjectBuildGradleAsync(project),
            paths.getMainApplicationAsync(project),
            paths.getAndroidManifestAsync(project).then((manifest) => access(manifest)),
        ]);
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
