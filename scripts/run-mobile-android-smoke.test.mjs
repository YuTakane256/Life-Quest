// @vitest-environment node
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runAndroidSmoke } from './run-mobile-android-smoke.mjs';

const appId = 'com.yutakane.lifequest.parity';
const args = ['--device', 'emulator-5554', '--port', '8184'];

describe('Android anonymous smoke launcher', () => {
    let javaHome;
    let spawn;
    let fetchManifest;
    let options;

    beforeEach(() => {
        javaHome = mkdtempSync(join(tmpdir(), 'life-quest-android-smoke-'));
        const bin = join(javaHome, 'bin');
        mkdirSync(bin);
        const java = join(bin, 'java');
        writeFileSync(java, '');
        chmodSync(java, 0o700);

        spawn = vi.fn()
            .mockReturnValueOnce({ status: 0, stdout: '1\n' })
            .mockReturnValueOnce({ status: 0, stdout: 'package:/data/app/parity/base.apk\n' })
            .mockReturnValueOnce({ status: 0 });
        fetchManifest = vi.fn().mockResolvedValue({
            ok: true,
            json: async () => ({ extra: { expoClient: { extra: { appVariant: 'parity', parityLocalOnly: true } } } }),
        });
        options = { spawn, fetchManifest, environment: { JAVA_HOME: javaHome } };
    });

    afterEach(() => rmSync(javaHome, { recursive: true, force: true }));

    it.each([
        [],
        ['--device', 'R3CD01234'],
        ['--device', 'emulator-5554', '--port', '8081'],
        ['--device', 'emulator-5554', '--port', '65536'],
        ['--device', 'emulator-5554', '--port', '8181/test'],
    ])('rejects ambiguous or non-isolated targets before using tools ($*)', async (...values) => {
        await expect(runAndroidSmoke(values, options)).rejects.toThrow();
        expect(spawn).not.toHaveBeenCalled();
        expect(fetchManifest).not.toHaveBeenCalled();
    });

    it('stops when the designated emulator has not booted', async () => {
        spawn.mockReset().mockReturnValue({ status: 0, stdout: '0\n' });
        await expect(runAndroidSmoke(args, options)).rejects.toThrow('起動済み');
        expect(spawn).toHaveBeenCalledOnce();
        expect(fetchManifest).not.toHaveBeenCalled();
    });

    it('stops when the isolated app is unavailable', async () => {
        spawn.mockReset().mockReturnValueOnce({ status: 0, stdout: '1' }).mockReturnValueOnce({ status: 0, stdout: '' });
        await expect(runAndroidSmoke(args, options)).rejects.toThrow('Life Quest Parity');
        expect(spawn).toHaveBeenCalledTimes(2);
        expect(fetchManifest).not.toHaveBeenCalled();
    });

    it.each([
        { appVariant: 'release', parityLocalOnly: true },
        { appVariant: 'parity', parityLocalOnly: false },
        { appVariant: 'parity', parityLocalOnly: true, parityCaptureTheme: 'light' },
        { appVariant: 'parity', parityLocalOnly: true, parityCaptureProfile: 'daily' },
    ])('does not run Maestro for an unsafe Metro manifest (%o)', async (extra) => {
        fetchManifest.mockResolvedValueOnce({ ok: true, json: async () => ({ extra }) });
        await expect(runAndroidSmoke(args, options)).rejects.toThrow('Persistent flows require');
        expect(spawn).toHaveBeenCalledTimes(2);
    });

    it('uses the explicitly selected emulator, local Metro and the fixed flow', async () => {
        spawn.mockReset().mockReturnValueOnce({ status: 0, stdout: '1' })
            .mockReturnValueOnce({ status: 0, stdout: 'package:/data/app/parity/base.apk' })
            .mockReturnValueOnce({ status: 17 });
        await expect(runAndroidSmoke(args, options)).resolves.toBe(17);
        expect(spawn.mock.calls.slice(0, 2).map(([command, params]) => [command, ...params])).toEqual([
            ['adb', '-s', 'emulator-5554', 'shell', 'getprop', 'sys.boot_completed'],
            ['adb', '-s', 'emulator-5554', 'shell', 'pm', 'path', appId],
        ]);
        expect(fetchManifest).toHaveBeenCalledExactlyOnceWith('http://127.0.0.1:8184', expect.objectContaining({
            headers: { accept: 'application/expo+json', 'expo-platform': 'android' },
            redirect: 'error',
        }));
        const [command, params] = spawn.mock.calls[2];
        expect(command).toBe('maestro');
        expect(params.slice(0, 3)).toEqual(['--device', 'emulator-5554', 'test']);
        expect(params).toContainEqual(expect.stringContaining('lifequest-parity://expo-development-client/?url=http%3A%2F%2F10.0.2.2%3A8184'));
        expect(params).toContainEqual(expect.stringMatching(/^SMOKE_TASK=Android task [\da-f]{8}$/));
        expect(params).toContainEqual(expect.stringMatching(/^SMOKE_HABIT=Android habit [\da-f]{8}$/));
        const yaml = readFileSync(params.at(-1), 'utf8');
        expect(yaml).toContain(`appId: ${appId}`);
        expect(yaml).not.toContain('clearState: true');
        expect(yaml).toContain('- stopApp');
    });
});
