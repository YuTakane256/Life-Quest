import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { assertPersistentParityRuntime, getMaestroEnvironment } from './run-mobile-parity-screenshots.mjs';

const appId = 'com.yutakane.lifequest.parity';
const flows = [
    '../.maestro/mobile-parity/android-anonymous-persistence.yaml',
    '../.maestro/mobile-parity/android-anonymous-persistence-after-restart.yaml',
].map((path) => fileURLToPath(new URL(path, import.meta.url)));

export async function runAndroidSmoke(args, { spawn = spawnSync, fetchManifest = fetch, environment = process.env } = {}) {
    const { values: { device, port = '8181' } } = parseArgs({
        args,
        options: { device: { type: 'string' }, port: { type: 'string' } },
    });
    if (!/^emulator-\d+$/.test(device ?? '')) {
        throw new Error('--device にadb devicesで表示されたエミュレーターのシリアルを指定してください。');
    }
    if (!/^\d{4,5}$/.test(port) || Number(port) < 8181 || Number(port) > 65535) {
        throw new Error('--port に検証版Metroが使用中のポート番号を指定してください。');
    }

    const adb = (command) => spawn('adb', ['-s', device, ...command], {
        env: environment,
        encoding: 'utf8',
        timeout: 10000,
    });
    const boot = adb(['shell', 'getprop', 'sys.boot_completed']);
    if (boot.error || boot.status !== 0 || boot.stdout.trim() !== '1') {
        throw new Error('指定されたAndroidエミュレーターが起動済みか確認してください。ADBがPATHに必要です。');
    }
    const apk = adb(['shell', 'pm', 'path', appId]);
    if (apk.error || apk.status !== 0 || !apk.stdout.startsWith('package:')) {
        throw new Error('指定されたエミュレーターにLife Quest Parityをインストールしてください。');
    }

    const java = getMaestroEnvironment({ environment, spawn });
    if (!java.ok) throw new Error(java.message);
    const devUrl = encodeURIComponent(`http://10.0.2.2:${port}`);
    const link = `lifequest-parity://expo-development-client/?url=${devUrl}&disableOnboarding=1&disableAutoLaunch=1&disableFab=1`;
    const id = randomUUID().slice(0, 8);

    for (const flow of flows) {
        const response = await fetchManifest(`http://127.0.0.1:${port}`, {
            headers: { accept: 'application/expo+json', 'expo-platform': 'android' },
            redirect: 'error',
            signal: AbortSignal.timeout(10000),
        });
        if (!response.ok) throw new Error('指定されたポートのMetroが準備できていません。');
        assertPersistentParityRuntime(await response.json());

        // MAIN can reopen the previously used Metro before the explicit link is handled.
        const stop = adb(['shell', 'am', 'force-stop', appId]);
        if (stop.error || stop.status !== 0) throw new Error('検証版アプリを停止できませんでした。');
        // adb forwards these arguments through the Android shell. The fixed URI has
        // only a validated numeric port, and its ampersands must stay quoted.
        const start = adb(['shell', 'am', 'start', '-W', '-a', 'android.intent.action.VIEW', '-d', `'${link}'`, '-p', appId]);
        if (start.error || start.status !== 0 || !/^Status: ok[ \r]*$/m.test(start.stdout)) {
            throw new Error('指定したMetroで検証版アプリを起動できませんでした。');
        }

        const result = spawn('maestro', [
            '--device', device, 'test',
            '-e', `SMOKE_TASK=Android task ${id}`,
            '-e', `SMOKE_HABIT=Android habit ${id}`,
            flow,
        ], { env: java.environment, stdio: 'inherit' });
        if (result.error) throw result.error;
        if (result.status !== 0) return result.status ?? 1;
    }
    return 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
    try {
        process.exitCode = await runAndroidSmoke(process.argv.slice(2));
    } catch (error) {
        console.error(error.message);
        process.exitCode = 1;
    }
}
