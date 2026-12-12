import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { assertPersistentParityRuntime, getMaestroEnvironment } from './run-mobile-parity-screenshots.mjs';

const appId = 'com.yutakane.lifequest.parity';
const flow = fileURLToPath(new URL('../.maestro/mobile-parity/android-anonymous-persistence.yaml', import.meta.url));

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

    const response = await fetchManifest(`http://127.0.0.1:${port}`, {
        headers: { accept: 'application/expo+json', 'expo-platform': 'android' },
        redirect: 'error',
        signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) throw new Error('指定されたポートのMetroが準備できていません。');
    assertPersistentParityRuntime(await response.json());

    const java = getMaestroEnvironment({ environment, spawn });
    if (!java.ok) throw new Error(java.message);
    const devUrl = encodeURIComponent(`http://10.0.2.2:${port}`);
    const link = `lifequest-parity://expo-development-client/?url=${devUrl}&disableOnboarding=1&disableAutoLaunch=1&disableFab=1`;
    const id = randomUUID().slice(0, 8);
    const result = spawn('maestro', [
        '--device', device, 'test',
        '-e', `ANDROID_PARITY_URL=${link}`,
        '-e', `SMOKE_TASK=Android task ${id}`,
        '-e', `SMOKE_HABIT=Android habit ${id}`,
        flow,
    ], { env: java.environment, stdio: 'inherit' });
    if (result.error) throw result.error;
    return result.status ?? 1;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
    try {
        process.exitCode = await runAndroidSmoke(process.argv.slice(2));
    } catch (error) {
        console.error(error.message);
        process.exitCode = 1;
    }
}
