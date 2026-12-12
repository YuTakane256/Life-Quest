// @vitest-environment node
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import appConfig from '../apps/mobile/app.config.ts';

const require = createRequire(import.meta.url);
const { withPlugins } = require('expo/config-plugins');
const withParityIOS = require('../apps/mobile/plugins/with-parity-ios.cjs');
const projectRoot = fileURLToPath(new URL('../apps/mobile', import.meta.url));
const baseConfig = require('../apps/mobile/app.json').expo;

afterEach(() => vi.unstubAllEnvs());

async function nativeEntitlements(variant, existing = {}) {
    vi.stubEnv('LIFE_QUEST_APP_VARIANT', variant);
    const config = appConfig({ config: baseConfig });
    const compiled = withPlugins({ ...config, _internal: { projectRoot } }, config.plugins);
    const result = await compiled.mods.ios.entitlements({
        ...compiled,
        modResults: { ...existing },
        modRequest: { projectRoot, platformProjectRoot: `${projectRoot}/ios`, platform: 'ios', modName: 'entitlements' },
    });
    return { config, entitlements: result.modResults };
}

describe('anonymous parity iOS signing configuration', () => {
    it('exposes only a boolean local-only guard, not Supabase values', () => {
        vi.stubEnv('LIFE_QUEST_APP_VARIANT', 'parity');
        vi.stubEnv('EXPO_PUBLIC_SUPABASE_URL', '');
        vi.stubEnv('EXPO_PUBLIC_SUPABASE_ANON_KEY', '');
        expect(appConfig({ config: baseConfig }).extra.parityLocalOnly).toBe(true);
        for (const [key, value] of [['EXPO_PUBLIC_SUPABASE_URL', 'https://example.invalid'], ['EXPO_PUBLIC_SUPABASE_ANON_KEY', 'public-test-key']]) {
            vi.stubEnv(key, value);
            const extra = appConfig({ config: baseConfig }).extra;
            expect(extra.parityLocalOnly).toBe(false);
            expect(JSON.stringify(extra)).not.toContain(value);
            vi.stubEnv(key, '');
        }
        for (const variant of ['release', 'preview']) {
            vi.stubEnv('LIFE_QUEST_APP_VARIANT', variant);
            expect(appConfig({ config: baseConfig }).extra.parityLocalOnly).toBe(false);
        }
    });
    it.each(['release', 'preview'])('rejects fixture flags for %s, even during development', (variant) => {
        vi.stubEnv('LIFE_QUEST_APP_VARIANT', variant);
        vi.stubEnv('LIFE_QUEST_PARITY_CAPTURE', 'dark');
        expect(() => appConfig({ config: baseConfig })).toThrow(/requires LIFE_QUEST_APP_VARIANT=parity/);
    });
    it.each(['light', 'dark'])('only exposes explicit %s capture for parity', (theme) => {
        vi.stubEnv('LIFE_QUEST_APP_VARIANT', 'parity');
        vi.stubEnv('LIFE_QUEST_PARITY_CAPTURE', theme);
        expect(appConfig({ config: baseConfig }).extra.parityCaptureTheme).toBe(theme);
    });
    it('removes Apple sign-in even from an existing native project, preserving other entitlements', async () => {
        const { config, entitlements } = await nativeEntitlements('parity', {
            'com.apple.developer.applesignin': ['Default'],
            'aps-environment': 'development',
        });
        expect(config.ios.usesAppleSignIn).toBe(false);
        expect(config.ios.bundleIdentifier).toBe('com.yutakane.lifequest.parity');
        expect(entitlements).not.toHaveProperty('com.apple.developer.applesignin');
        expect(entitlements['aps-environment']).toBe('development');
    });

    it.each(['release', 'preview'])('keeps Apple sign-in enabled for %s builds', async (variant) => {
        const { config, entitlements } = await nativeEntitlements(variant);
        expect(config.ios.usesAppleSignIn).toBe(true);
        expect(entitlements['com.apple.developer.applesignin']).toEqual(['Default']);
        expect(config.plugins).not.toContain('./plugins/with-parity-ios.cjs');
    });

    it('refuses to remove the entitlement from a normal app', () => {
        expect(() => withParityIOS({ extra: { appVariant: 'release' }, ios: { bundleIdentifier: 'com.yutakane.lifequest' } }))
            .toThrow('only allowed for the isolated parity app');
    });
});

describe('Android parity launcher', () => {
    const rootPackage = require('../package.json');
    const mobilePackage = require('../apps/mobile/package.json');

    function writeNativeProject(path, appId, scheme = 'lifequest-parity') {
        const android = join(path, 'android');
        const main = join(android, 'app', 'src', 'main');
        mkdirSync(join(main, 'java', 'fixture'), { recursive: true });
        writeFileSync(join(android, 'build.gradle'), '// fixture');
        writeFileSync(join(android, 'app', 'build.gradle'), `applicationId '${appId}'
`);
        writeFileSync(join(main, 'AndroidManifest.xml'), `
            <manifest xmlns:android="http://schemas.android.com/apk/res/android">
                <application>
                    <activity android:launchMode="singleTask">
                        <intent-filter>
                            <action android:name="android.intent.action.VIEW" />
                            <category android:name="android.intent.category.DEFAULT" />
                            <category android:name="android.intent.category.BROWSABLE" />
                            <data android:scheme="${scheme}" />
                        </intent-filter>
                    </activity>
                </application>
            </manifest>`);
        writeFileSync(join(main, 'java', 'fixture', 'MainApplication.kt'), 'package fixture');
    }

    function launch({ prebuildExit = 0, existing, gradle, scheme } = {}) {
        const root = mkdtempSync(join(tmpdir(), 'life-quest-android-launch-'));
        const mobile = join(root, 'apps', 'mobile');
        const expo = join(root, 'node_modules', 'expo');
        try {
            mkdirSync(mobile, { recursive: true });
            mkdirSync(join(expo, 'bin'), { recursive: true });
            mkdirSync(join(root, 'scripts'));
            writeFileSync(join(expo, 'package.json'), '{"type":"commonjs"}');
            writeFileSync(join(expo, 'config-plugins.js'), `module.exports = require(${JSON.stringify(require.resolve('expo/config-plugins'))});`);
            copyFileSync(new URL('./run-mobile-android-parity.mjs', import.meta.url), join(root, 'scripts', 'run-mobile-android-parity.mjs'));
            const nativeFixture = join(root, 'native-fixture');
            writeNativeProject(nativeFixture, 'com.yutakane.lifequest.parity');
            const marker = join(mobile, 'android', 'local-change.txt');
            if (existing === 'incomplete') mkdirSync(join(mobile, 'android'));
            else if (existing) writeNativeProject(mobile, existing, scheme);
            if (gradle) writeFileSync(join(mobile, 'android', 'app', 'build.gradle'), gradle);
            if (existing) writeFileSync(marker, 'local change');
            writeFileSync(join(root, 'package.json'), JSON.stringify(rootPackage));
            writeFileSync(join(mobile, 'package.json'), JSON.stringify(mobilePackage));
            writeFileSync(join(expo, 'bin', 'cli'), `
const { cpSync } = require('node:fs');
const env = process.env;
const args = process.argv.slice(2);
console.log('ANDROID_PROBE ' + JSON.stringify({
    args,
    variant: env.LIFE_QUEST_APP_VARIANT,
    dotenvDisabled: env.EXPO_NO_DOTENV,
    capture: env.LIFE_QUEST_PARITY_CAPTURE,
    profile: env.LIFE_QUEST_PARITY_PROFILE,
    url: env.EXPO_PUBLIC_SUPABASE_URL,
    key: env.EXPO_PUBLIC_SUPABASE_ANON_KEY,
    metroPort: env.RCT_METRO_PORT,
}));
if (args[0] === 'prebuild') {
    if (${prebuildExit}) process.exit(${prebuildExit});
    cpSync(env.LQ_TEST_ANDROID_PROJECT, 'android', { recursive: true });
}
`);
            const result = spawnSync('npm', ['run', 'mobile:android', '--', '--device', 'Pixel QA'], {
                cwd: root,
                encoding: 'utf8',
                timeout: 15000,
                env: {
                    ...process.env,
                    LQ_TEST_ANDROID_PROJECT: join(nativeFixture, 'android'),
                    LIFE_QUEST_APP_VARIANT: 'release',
                    LIFE_QUEST_PARITY_CAPTURE: 'dark',
                    LIFE_QUEST_PARITY_PROFILE: 'daily',
                    EXPO_PUBLIC_SUPABASE_URL: 'https://example.invalid',
                    EXPO_PUBLIC_SUPABASE_ANON_KEY: 'placeholder',
                    EXPO_NO_DOTENV: '0',
                    RCT_METRO_PORT: '8081',
                },
            });
            if (result.error) throw result.error;
            const calls = result.stdout.split('\n')
                .filter((line) => line.startsWith('ANDROID_PROBE '))
                .map((line) => JSON.parse(line.slice('ANDROID_PROBE '.length)));
            return { status: result.status, stderr: result.stderr, calls, preserved: existing && readFileSync(marker, 'utf8') === 'local change' };
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    }

    it('builds and starts anonymous parity, with device flags passed only to the run step', () => {
        const { status, calls, stderr } = launch();
        expect(status, stderr).toBe(0);
        expect(calls.map(({ args }) => args)).toEqual([
            ['prebuild', '--platform', 'android', '--no-install'],
            ['run:android', '--port', '0', '--device', 'Pixel QA'],
        ]);
        for (const call of calls) {
            expect(call).toMatchObject({ variant: 'parity', dotenvDisabled: '1', capture: '', profile: '', url: '', key: '', metroPort: '8181' });
        }
    });

    it('does not launch an older installed build if native prebuild fails', () => {
        const { status, calls } = launch({ prebuildExit: 11 });
        expect(status).toBe(11);
        expect(calls.map(({ args }) => args[0])).toEqual(['prebuild']);
    });

    it('starts an existing parity project without regenerating native files', () => {
        const { status, calls, preserved } = launch({ existing: 'com.yutakane.lifequest.parity' });
        expect(status).toBe(0);
        expect(calls.map(({ args }) => args[0])).toEqual(['run:android']);
        expect(preserved).toBe(true);
    });

    it.each([
        "// applicationId 'com.yutakane.lifequest.parity'\napplicationId 'com.yutakane.lifequest'",
        "// applicationId 'com.yutakane.lifequest'\napplicationId 'com.yutakane.lifequest.parity'",
        "/*\napplicationId 'com.yutakane.lifequest.parity'\n*/\napplicationId 'com.yutakane.lifequest'",
        "applicationId 'com.yutakane.lifequest.parity'\napplicationId 'com.yutakane.lifequest'",
        "applicationId 'com.yutakane.lifequest.parity'\napplicationIdSuffix '.other'",
        "applicationId 'com.yutakane.lifequest.parity'\nsetApplicationId('com.yutakane.lifequest')",
        "applicationId 'com.yutakane.lifequest.parity'\nsetApplicationIdSuffix('.other')",
    ])('rejects commented or conflicting native application IDs', (gradle) => {
        const { status, calls, preserved } = launch({ existing: 'com.yutakane.lifequest', gradle });
        expect(status).toBe(1);
        expect(calls).toEqual([]);
        expect(preserved).toBe(true);
    });

    it('rejects a parity package with the regular native URL scheme', () => {
        const { status, calls, preserved } = launch({ existing: 'com.yutakane.lifequest.parity', scheme: 'lifequest' });
        expect(status).toBe(1);
        expect(calls).toEqual([]);
        expect(preserved).toBe(true);
    });

    it.each(['com.yutakane.lifequest', 'com.yutakane.lifequest.preview', 'incomplete'])('preserves %s and exits before Expo starts', (existing) => {
        const { status, calls, preserved } = launch({ existing });
        expect(status).toBe(1);
        expect(calls).toEqual([]);
        expect(preserved).toBe(true);
    });
});
