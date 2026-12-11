import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { notifyLogin as notifyScopeLogin, notifyLogout as notifyScopeLogout, notifyTokenRefreshed, registerAuthLifecycleHooks, resetAuthLifecycleHooks } from '@life-quest/core/authLifecycle';
import { cloudCacheKey, type CloudCache } from '@life-quest/core/cloudCache';
import { cloudCursorKey, type PullBatch } from '@life-quest/core/cloudPull';
import { createInactiveCloudSyncState } from '@life-quest/core/cloudSyncState';
import type { CloudOutboxPublicState } from '@life-quest/core/cloudOutboxController';
import type { CanonicalTaskSnapshot } from '@life-quest/core/syncSnapshots';

const mocks = vi.hoisted(() => {
    const values = new Map<string, string>();
    const rpc = vi.fn();
    const realtime: Array<() => void> = [];
    const storage = { getItem: vi.fn(), setItem: vi.fn(), removeItem: vi.fn() };
    return {
        values, rpc, realtime, storage, sdkUser: 'a' as string | null, sdkAccessToken: null as string | null, sdkError: false, authListeners: [] as Array<(event: string, session: { user: { id: string } } | null) => void>, headers: [] as string[],
        visibleTasks: [] as string[],
        seeded: vi.fn(), bonus: vi.fn(), drain: vi.fn(), retry: vi.fn(),
        push: { availability: 'ready', pending: 0, inflight: 0, failed: 0, conflict: 0,
            oldestPendingAt: null, lastPushSuccessAt: null, failureKinds: [] } as CloudOutboxPublicState,
        pushListeners: [] as Array<(state: CloudOutboxPublicState) => void>,
        network: [] as Array<(state: { isConnected: boolean | null; isInternetReachable: boolean | null }) => void>,
        client: {
            auth: { onAuthStateChange: (listener: (event: string, session: { user: { id: string } } | null) => void) => {
                mocks.authListeners.push(listener); return { data: { subscription: { unsubscribe() {} } } };
            }, getSession: async () => ({ data: { session: mocks.sdkUser === null ? null : {
                user: { id: mocks.sdkUser }, access_token: mocks.sdkAccessToken ?? `token-${mocks.sdkUser}`,
            } }, error: mocks.sdkError ? { message: 'private-sdk-error' } : null }) },
            rpc: (name: string, params: Record<string, unknown>) => {
                const request = rpc(name, params);
                return Object.assign(request, { setHeader: (_name: string, token: string) => { mocks.headers.push(token); return request; } });
            },
            channel: () => {
                const channel = {
                    on: (event: string, _filter: unknown, callback: () => void) => {
                        if (event === 'postgres_changes') realtime.push(callback);
                        return channel;
                    },
                    subscribe: () => channel,
                };
                return channel;
            },
            removeChannel: vi.fn(),
        },
    };
});

vi.mock('./supabase', () => ({ getWebSupabaseClient: () => mocks.client }));
vi.mock('../../apps/mobile/src/platform/supabase', () => ({ getMobileSupabaseClient: () => mocks.client }));
vi.mock('./storage', () => ({ getPlatformStorageAdapter: () => mocks.storage }));
vi.mock('@react-native-async-storage/async-storage', () => ({ default: mocks.storage }));
vi.mock('react-native', () => ({ AppState: { addEventListener: () => ({ remove: vi.fn() }) } }));
vi.mock('@react-native-community/netinfo', () => ({ default: { addEventListener: (callback: (typeof mocks.network)[number]) => {
    mocks.network.push(callback);
    return () => { mocks.network.splice(mocks.network.indexOf(callback), 1); };
} } }));
vi.mock('./authStores', () => ({ markCloudSessionSeeded: mocks.seeded, hasPersistedCloudGame: () => false, prepareWebAnonymousSession: async () => {} }));
vi.mock('../../apps/mobile/src/platform/authStores', () => ({ markCloudSessionSeeded: mocks.seeded, hasPersistedCloudGame: () => false, prepareWebAnonymousSession: async () => {} }));
vi.mock('../stores/useLoginBonusStore', () => ({ requestLoginBonusRecheck: mocks.bonus }));
vi.mock('../../apps/mobile/src/stores/useMobileLoginBonusStore', () => ({ requestMobileLoginBonusRecheck: mocks.bonus }));
vi.mock('./canonicalSync', () => ({
    seedTasks: (snapshot: CanonicalTaskSnapshot) => { mocks.visibleTasks = snapshot.tasks.map((task) => task.id); },
    seedHabits: vi.fn(), seedGame: vi.fn(),
}));
vi.mock('../../apps/mobile/src/platform/cloudSeed', () => ({
    applyCloudCacheToMobileStores: (cache: CloudCache) => {
        mocks.visibleTasks = Object.keys(cache.tasks);
        return true;
    },
}));
// This suite isolates transport/session ordering; battle projection has real-store regressions separately.
// Title projection/hydration likewise has real-store regressions in cloudTitleSeed.
vi.mock('../stores/useTitleStore', () => ({ useTitleStore: { getState: () => ({ activeTitle: null }), setState: vi.fn() },
    sanitizeActiveTitle: (value: unknown) => typeof value === 'string' ? value : null }));
vi.mock('../../apps/mobile/src/stores/useMobileTitleStore', () => ({ useMobileTitleStore: {
    persist: { onFinishHydration: () => () => {}, hasHydrated: () => true },
} }));
vi.mock('../stores/useGameStore', () => ({ useGameStore: { getState: () => ({
    battle: { status: 'idle', rewardMode: 'local', battleAttemptId: null, playerSnapshot: null, enemy: null },
}) } }));
vi.mock('../stores/useStatsStore', () => ({ useStatsStore: { getState: () => ({ mergeFromCloud: vi.fn() }) } }));
vi.mock('../stores/useThemeStore', () => ({ useThemeStore: { setState: vi.fn() }, sanitizeThemeMode: vi.fn() }));
vi.mock('../stores/useMotionStore', () => ({ useMotionStore: { setState: vi.fn() }, sanitizeMotionMode: vi.fn() }));
vi.mock('../stores/useNotificationStore', () => ({ useNotificationStore: { setState: vi.fn() } }));
vi.mock('./cloudOutbox', () => {
    return {
        drainOutboxAndWait: mocks.drain, retryPendingOutbox: mocks.retry,
        getWebCloudOutboxState: () => mocks.push,
        subscribeWebCloudOutboxState: (callback: (state: CloudOutboxPublicState) => void) => {
            mocks.pushListeners.push(callback);
            return () => { mocks.pushListeners.splice(mocks.pushListeners.indexOf(callback), 1); };
        },
    };
});
vi.mock('../../apps/mobile/src/platform/cloudOutbox', () => {
    return {
        drainOutboxAndWait: mocks.drain, retryPendingOutbox: mocks.retry,
        getMobileCloudOutboxState: () => mocks.push,
        subscribeMobileCloudOutboxState: (callback: (state: CloudOutboxPublicState) => void) => {
            mocks.pushListeners.push(callback);
            return () => { mocks.pushListeners.splice(mocks.pushListeners.indexOf(callback), 1); };
        },
    };
});

vi.mock('./completionRewards', () => ({ flushCompletionRewardWrites: async () => {},
    seedCloudCompletionRewardStorage: <T>(work: () => T): T => work(),
}));
vi.mock('./edgeFunctions', () => ({ getWebEdgeFunctionInvoker: () => null }));
vi.mock('../../apps/mobile/src/platform/edgeFunctions', () => ({ getMobileEdgeFunctionInvoker: () => null }));
vi.mock('./accountDeletion', () => ({ cleanupDeletedWebAccount: async () => {} }));
vi.mock('../../apps/mobile/src/platform/accountDeletion', () => ({ cleanupDeletedMobileAccount: async () => {} }));
vi.mock('./pendingRewardOperations', () => ({ detachPendingWebRewardOperations: vi.fn(), restorePendingWebRewardOperations: vi.fn() }));
vi.mock('../../apps/mobile/src/platform/pendingRewardOperations', () => ({ detachPendingRewardOperations: vi.fn(), restorePendingRewardOperations: async () => {} }));
vi.mock('expo-linking', () => ({ getInitialURL: async () => null, addEventListener: () => ({ remove() {} }) }));
vi.mock('expo-auth-session', () => ({ makeRedirectUri: () => 'lifequest://settings' }));
vi.mock('expo-web-browser', () => ({ maybeCompleteAuthSession() {} }));
vi.mock('../../apps/mobile/src/platform/appleSignIn', () => ({ signInWithAppleNative: vi.fn() }));
import * as webAuth from './auth';
import * as mobileAuth from '../../apps/mobile/src/platform/auth';

import { getActiveWebCloudSync, getWebCloudSyncState, registerWebCloudSyncHooks, startWebCloudSync } from './cloudSync';
import {
    getActiveMobileCloudSync, getMobileCloudSyncState, registerMobileCloudSyncHooks, startMobileCloudSync,
} from '../../apps/mobile/src/platform/cloudSync';

function deferred<T>() {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>((done) => { resolve = done; });
    return { promise, resolve };
}

function batch(user: string, hasMore = false): PullBatch {
    return {
        next_cursor: 2, has_more: hasMore,
        tasks: [{ id: `${user}-task`, name: `${user} private task`, version: 2, deleted_at: null,
            due_date: null, priority: 'low', recurrence: 'none', tags: [], completed: false,
            completed_at: null, created_at: '2026-10-15T00:00:00Z' }],
    };
}
async function notifyLogin(userId: string) { mocks.sdkUser = userId; await notifyScopeLogin(userId); }
async function notifyLogout() { mocks.sdkUser = null; await notifyScopeLogout(); }
const cleanups: Array<() => void> = [];
const settle = async () => { for (let i = 0; i < 40; i++) await Promise.resolve(); };

describe('Webの複数タブとキャッシュ復元', () => {
    it('起動時の保存キャッシュ読込を待ち、手動pullの結果を古い読込で上書きしない', async () => {
        const saved = deferred<string | null>();
        mocks.storage.getItem.mockImplementation(async (key: string) => key === cloudCacheKey('a', 'tasks')
            ? saved.promise : mocks.values.get(key) ?? null);
        mocks.rpc.mockResolvedValue({ data: batch('new'), error: null });
        const handle = startWebCloudSync('a')!;
        cleanups.push(handle.stop);
        const pull = handle.flush();
        await settle();
        expect(mocks.rpc).not.toHaveBeenCalled();
        saved.resolve(JSON.stringify({ tasks: { 'a-task': (batch('a').tasks as object[])[0] }, subtasks: {} }));
        await pull;
        expect(mocks.visibleTasks).toEqual(['a-task', 'new-task']);
    });

    it('別タブが保存カーソルを進めても、このタブが未受信の追加と削除を取りこぼさない', async () => {
        const handle = startWebCloudSync('a')!;
        cleanups.push(handle.stop);
        await settle();
        mocks.rpc.mockResolvedValueOnce({ data: batch('a'), error: null });
        await handle.flush();
        expect(mocks.visibleTasks).toEqual(['a-task']);

        // 別タブはversion 10を受信済みだが、このハンドルのキャッシュはversion 2。
        mocks.values.set(cloudCursorKey('a'), '10');
        const update = { next_cursor: 10, has_more: false, tasks: [
            { ...(batch('a').tasks as object[])[0], version: 10, deleted_at: '2026-10-26T00:00:00Z' },
            { ...(batch('new').tasks as object[])[0], version: 10 },
        ] };
        mocks.rpc.mockImplementation(async (_name, params) => ({
            data: params.p_after_version < 10 ? update : { next_cursor: 10, has_more: false }, error: null,
        }));
        await handle.flush();
        expect(mocks.visibleTasks).toEqual(['new-task']);
        expect(mocks.rpc).toHaveBeenLastCalledWith('pull_sync_batch', expect.objectContaining({ p_after_version: 2 }));
    });

    it.each(['old', 'invalid', 'missing'])('保存済みカーソルより%sなキャッシュから起動してもサーバーの行を復元する', async (cacheState) => {
        mocks.values.set(cloudCursorKey('a'), '10');
        if (cacheState === 'old') mocks.values.set(cloudCacheKey('a', 'tasks'), JSON.stringify({
            tasks: { 'a-task': (batch('a').tasks as object[])[0] }, subtasks: {},
        }));
        if (cacheState === 'invalid') mocks.values.set(cloudCacheKey('a', 'tasks'), 'broken JSON');
        mocks.rpc.mockImplementation(async (_name, params) => ({
            data: params.p_after_version < 10 ? {
                next_cursor: 10, has_more: false,
                tasks: [...(batch('a').tasks as object[]), { ...(batch('new').tasks as object[])[0], version: 10 }],
            } : { next_cursor: 10, has_more: false }, error: null,
        }));
        const handle = startWebCloudSync('a')!;
        cleanups.push(handle.stop);
        await settle();
        await handle.flush();
        expect(mocks.visibleTasks).toEqual(['a-task', 'new-task']);
        expect(mocks.rpc).toHaveBeenCalledWith('pull_sync_batch', expect.objectContaining({ p_after_version: 0 }));
    });
});

beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    mocks.values.clear();
    mocks.visibleTasks = []; mocks.sdkUser = 'a'; mocks.sdkAccessToken = null; mocks.sdkError = false; mocks.headers.length = 0; mocks.authListeners.length = 0;
    localStorage.clear(); window.history.replaceState(null, '', '/settings');
    webAuth.clearPasswordRecoveryState(); mobileAuth.clearPasswordRecoveryState();
    mocks.realtime.length = 0;
    mocks.network.length = 0; mocks.pushListeners.length = 0;
    Object.assign(mocks.push, { ...createInactiveCloudSyncState().push, availability: 'ready' });
    mocks.storage.getItem.mockReset().mockImplementation(async (key: string) => mocks.values.get(key) ?? null);
    mocks.storage.setItem.mockReset().mockImplementation(async (key: string, value: string) => { mocks.values.set(key, value); });
    mocks.rpc.mockReset().mockResolvedValue({ data: { next_cursor: 0, has_more: false }, error: null });
    // Hold automatic startup recovery; tests explicitly flush the real pull runner.
    mocks.drain.mockReset().mockReturnValue(new Promise(() => {}));
    mocks.retry.mockReset().mockResolvedValue(undefined);
});
afterEach(() => {
    for (const cleanup of cleanups.splice(0).reverse()) cleanup();
    resetAuthLifecycleHooks();
    vi.useRealTimers();
    vi.restoreAllMocks();
});

for (const platform of [
    { name: 'Web', register: registerWebCloudSyncHooks, active: getActiveWebCloudSync, state: getWebCloudSyncState, start: startWebCloudSync },
    { name: 'Mobile', register: registerMobileCloudSyncHooks, active: getActiveMobileCloudSync, state: getMobileCloudSyncState, start: startMobileCloudSync },
]) {
    describe(`${platform.name} cloud sync session boundaries`, () => {
        const network = (online: boolean | null) => {
            if (platform.name === 'Web') {
                if (online !== null) window.dispatchEvent(new Event(online ? 'online' : 'offline'));
            } else {
                for (const callback of [...mocks.network]) callback({ isConnected: online === false ? false : true, isInternetReachable: online });
            }
        };
        const start = async () => { cleanups.push(platform.register()); await notifyLogin('a'); await settle(); };

        it('SDKだけBへ切り替わったらAの受信を送らず、Aのキャッシュとカーソルを保持する', async () => {
            await start();
            mocks.rpc.mockResolvedValue({ data: batch('a'), error: null });
            await platform.active()!.flush();
            const before = [...mocks.values.entries()]; const visible = [...mocks.visibleTasks];
            mocks.rpc.mockClear(); mocks.sdkUser = 'b';
            mocks.rpc.mockResolvedValue({ data: batch('b'), error: null });
            await expect(platform.active()!.flush()).rejects.toThrow(/cloud pull/);
            expect(mocks.rpc).not.toHaveBeenCalled();
            expect([...mocks.values.entries()]).toEqual(before); expect(mocks.visibleTasks).toEqual(visible);
            mocks.sdkUser = 'a';
            await platform.active()!.flush();
            expect(mocks.rpc).toHaveBeenCalledOnce();
        });

        it('受信中にSDKだけBへ切り替わったら応答を適用せず、Aの保存を保持する', async () => {
            await start();
            mocks.rpc.mockResolvedValue({ data: batch('a'), error: null });
            await platform.active()!.flush();
            const before = [...mocks.values.entries()]; const visible = [...mocks.visibleTasks];
            const response = deferred<{ data: PullBatch; error: null }>();
            mocks.rpc.mockReturnValueOnce(response.promise);
            const pending = platform.active()!.flush(); await settle();
            mocks.sdkUser = 'b'; response.resolve({ data: batch('new'), error: null });
            await expect(pending).rejects.toThrow(/cloud pull/);
            expect([...mocks.values.entries()]).toEqual(before); expect(mocks.visibleTasks).toEqual(visible);
            expect(mocks.headers.at(-1)).toBe('Bearer token-a');
        });

        it('SDKセッションがない間は受信せず、同じAの復帰で通常受信へ戻る', async () => {
            await start(); mocks.sdkUser = null;
            await expect(platform.active()!.flush()).rejects.toThrow(/cloud pull/);
            expect(mocks.rpc).not.toHaveBeenCalled();
            mocks.sdkUser = 'a'; mocks.rpc.mockResolvedValue({ data: batch('a'), error: null });
            await platform.active()!.flush();
            expect(mocks.visibleTasks).toEqual(['a-task']);
        });

        it('publishes offline/online, preserves offline across unknown, and does not manually send offline', async () => {
            await start();
            network(false);
            expect(platform.state().availability).toBe('offline');
            network(null);
            expect(platform.state().availability).toBe('offline');
            await platform.active()!.syncNow();
            expect(mocks.retry).not.toHaveBeenCalled();
            expect(mocks.rpc).not.toHaveBeenCalled();
            network(true);
            expect(platform.state().availability).toBe('ready');
            await platform.active()!.syncNow();
            expect(mocks.retry).toHaveBeenCalledTimes(1);
            expect(platform.state().pull).toMatchObject({ phase: 'idle', lastSuccessAt: expect.any(String) });
        });

        it('coalesces same-tick manual requests and publishes pulling instead of old success', async () => {
            await start(); await platform.active()!.syncNow();
            const lastSuccess = platform.state().pull.lastSuccessAt;
            const retry = deferred<void>(); const response = deferred<{ data: PullBatch; error: null }>();
            mocks.retry.mockClear().mockReturnValueOnce(retry.promise);
            mocks.rpc.mockClear().mockReturnValueOnce(response.promise);
            const first = platform.active()!.syncNow();
            const second = platform.active()!.syncNow();
            expect(first).toBe(second); expect(mocks.retry).toHaveBeenCalledTimes(1);
            retry.resolve(); await settle();
            expect(platform.state().pull).toEqual({ phase: 'pulling', lastSuccessAt: lastSuccess });
            expect(platform.state().attention).toBe('waiting'); expect(mocks.rpc).toHaveBeenCalledTimes(1);
            response.resolve({ data: batch('a'), error: null }); await first;
            expect(platform.state().pull.phase).toBe('idle');
        });

        it('settles a rejected retry without raw errors and allows another attempt', async () => {
            await start();
            mocks.retry.mockRejectedValueOnce(new Error('private server details'));
            await expect(platform.active()!.syncNow()).resolves.toBeUndefined();
            expect(platform.state().pull.phase).toBe('failed');
            expect(platform.state().attention).toBe('required');
            expect(JSON.stringify(platform.state())).not.toContain('private');
            await platform.active()!.syncNow();
            expect(platform.state().pull.phase).toBe('idle'); expect(mocks.retry).toHaveBeenCalledTimes(2);
        });

        it('does not invite manual retry for auth-required, but same-user auth recovery can resume', async () => {
            await start();
            mocks.push.failureKinds = ['auth-required'];
            for (const callback of mocks.pushListeners) callback({ ...mocks.push });
            expect(platform.state().availability).toBe('auth-required');
            await platform.active()!.syncNow(); expect(mocks.retry).not.toHaveBeenCalled();
            mocks.push.failureKinds = [];
            for (const callback of mocks.pushListeners) callback({ ...mocks.push });
            await notifyLogin('a'); await platform.active()!.syncNow();
            expect(platform.state().availability).toBe('ready'); expect(mocks.retry).toHaveBeenCalledTimes(1);
        });

        it.each([['token refresh', notifyTokenRefreshed], ['login', notifyLogin]] as const)(
            'pulls after a blocked outbox persists even when %s notifications overlap', async (_event, authenticate) => {
                await start();
                const handle = platform.active()!;
                mocks.rpc.mockResolvedValueOnce({ data: batch('a'), error: null });
                await handle.flush();
                expect(mocks.values.get(cloudCursorKey('a'))).toBe('2');
                const publishPush = () => mocks.pushListeners.forEach((callback) => callback({ ...mocks.push }));
                mocks.push.pending = 2;
                mocks.push.failureKinds = ['auth-required'];
                publishPush();
                mocks.rpc.mockClear().mockResolvedValue({ data: batch('a'), error: null });
                const persisting = deferred<{ retryablePending: boolean }>();
                mocks.drain.mockReturnValue(persisting.promise);

                // An auth notification can return while an earlier one is still replaying writes.
                mocks.push.pending = 1;
                mocks.push.inflight = 1;
                mocks.push.failureKinds = [];
                publishPush();
                await Promise.all([authenticate('a'), authenticate('a'), notifyTokenRefreshed('b')]);
                await settle();
                expect(mocks.rpc).not.toHaveBeenCalled();

                mocks.push.pending = 0;
                mocks.push.inflight = 0;
                publishPush();
                publishPush();
                await settle();
                expect(mocks.rpc).not.toHaveBeenCalled();

                persisting.resolve({ retryablePending: false });
                await settle();
                expect(platform.active()).toBe(handle);
                expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith('pull_sync_batch', { p_after_version: 2, p_max_versions: 200 });
                expect(platform.state().pull.lastSuccessAt).not.toBeNull();

                await authenticate('a'); await settle();
                expect(mocks.rpc).toHaveBeenCalledOnce();
            },
        );

        it('also pulls a second recovered write while the first recovery pull is still running', async () => {
            await start();
            const publishPush = () => mocks.pushListeners.forEach((callback) => callback({ ...mocks.push }));
            const reportRecovery = () => {
                mocks.push.pending = 1;
                mocks.push.failureKinds = ['auth-required'];
                publishPush();
                mocks.push.pending = 0;
                mocks.push.failureKinds = [];
                publishPush();
            };
            const firstBatch = deferred<{ data: PullBatch; error: null }>();
            mocks.rpc.mockReturnValueOnce(firstBatch.promise)
                .mockResolvedValue({ data: { next_cursor: 3, has_more: false }, error: null });
            mocks.drain.mockResolvedValue({ retryablePending: false });

            reportRecovery();
            await settle();
            expect(mocks.rpc).toHaveBeenCalledOnce();
            reportRecovery();
            await settle();
            expect(mocks.rpc).toHaveBeenCalledOnce();

            firstBatch.resolve({ data: batch('a'), error: null });
            await vi.waitFor(() => expect(mocks.values.get(cloudCursorKey('a'))).toBe('3'));
            expect(mocks.rpc.mock.calls.map(([, params]) => params.p_after_version)).toEqual([0, 2]);
        });

        it('pull-only HTTP401 waits for same-user authentication, without retrying on manual/automatic triggers', async () => {
            await start();
            mocks.rpc.mockResolvedValueOnce({ data: batch('a'), error: null });
            await platform.active()!.syncNow();
            const saved = [...mocks.values.entries()]; const visible = [...mocks.visibleTasks];
            const success = platform.state().pull.lastSuccessAt;
            mocks.rpc.mockResolvedValue({ data: null, error: { message: 'private-auth-detail' }, status: 401 });
            await platform.active()!.syncNow();
            expect(platform.state().availability).toBe('auth-required');
            expect(platform.state().pull).toEqual({ phase: 'auth-required', lastSuccessAt: success });
            expect(platform.state().attention).toBe('required');
            expect(JSON.stringify(platform.state())).not.toContain('private');
            expect([...mocks.values.entries()]).toEqual(saved); expect(mocks.visibleTasks).toEqual(visible);
            mocks.rpc.mockClear(); mocks.retry.mockClear(); mocks.drain.mockClear();
            await platform.active()!.syncNow();
            for (const callback of mocks.realtime) callback();
            network(false); network(true);
            await vi.advanceTimersByTimeAsync(5 * 60_000); await settle();
            expect(mocks.rpc).not.toHaveBeenCalled(); expect(mocks.retry).not.toHaveBeenCalled(); expect(mocks.drain).not.toHaveBeenCalled();
            expect(platform.state().availability).toBe('auth-required');
            const old = platform.active();
            mocks.rpc.mockResolvedValue({ data: batch('a'), error: null });
            await notifyLogin('a'); await settle();
            expect(platform.active()).not.toBe(old);
            await platform.active()!.syncNow();
            expect(platform.state().availability).toBe('ready'); expect(platform.state().pull.phase).toBe('idle');
            expect(mocks.visibleTasks).toEqual(visible);
        });

        it('missing SDK session is auth-required, but non401 server failures remain retryable', async () => {
            await start(); mocks.sdkUser = null;
            await platform.active()!.syncNow();
            expect(platform.state().availability).toBe('auth-required');
            expect(mocks.rpc).not.toHaveBeenCalled();
            mocks.sdkUser = 'a'; await notifyLogin('a'); await settle();
            mocks.rpc.mockResolvedValueOnce({ data: null, error: { message: 'private unauthorized text 401' }, status: 503 });
            await platform.active()!.syncNow();
            expect(platform.state().availability).toBe('ready'); expect(platform.state().pull.phase).toBe('failed');
            mocks.rpc.mockResolvedValue({ data: batch('a'), error: null });
            await platform.active()!.syncNow();
            expect(platform.state().pull.phase).toBe('idle');
        });

        it('a background401 publishes authentication wait; a late A401 cannot block B', async () => {
            await start(); mocks.drain.mockResolvedValue({ retryablePending: false });
            mocks.rpc.mockResolvedValue({ data: null, error: { message: 'private' }, status: 401 });
            mocks.realtime.at(-1)!(); await settle();
            expect(platform.state().pull.phase).toBe('auth-required');
            mocks.drain.mockReturnValue(new Promise(() => {}));
            mocks.rpc.mockResolvedValue({ data: batch('a'), error: null });
            await notifyLogin('a'); await settle();
            const response = deferred<{ data: null; error: { message: string }; status: number }>();
            mocks.rpc.mockReturnValueOnce(response.promise);
            const pendingA = platform.active()!.syncNow(); await settle();
            await notifyLogin('b'); await settle();
            mocks.rpc.mockResolvedValue({ data: batch('b'), error: null });
            await platform.active()!.syncNow(); const stateB = platform.state();
            response.resolve({ data: null, error: { message: 'private A' }, status: 401 }); await pendingA;
            expect(platform.state()).toEqual(stateB);
            expect(platform.state().availability).toBe('ready'); expect(mocks.visibleTasks).toEqual(['b-task']);
        });

        it('SDK session read errors remain transient and recover without a login notification', async () => {
            await start(); mocks.sdkError = true;
            await platform.active()!.syncNow();
            expect(platform.state().availability).toBe('ready'); expect(platform.state().pull.phase).toBe('failed');
            expect(mocks.rpc).not.toHaveBeenCalled();
            expect(JSON.stringify(platform.state())).not.toContain('private');
            mocks.sdkError = false; mocks.rpc.mockResolvedValue({ data: batch('a'), error: null });
            await platform.active()!.syncNow(); expect(platform.state().pull.phase).toBe('idle');
        });

        it('finishes the same sync when a late 401 arrives after the same owner refreshed', async () => {
            await start();
            const handle = platform.active()!;
            const response = deferred<{ data: null; error: { message: string }; status: number }>();
            mocks.rpc.mockReturnValueOnce(response.promise).mockResolvedValue({ data: batch('a'), error: null });
            const sync = handle.syncNow();
            await settle();
            expect(mocks.rpc).toHaveBeenCalledOnce();
            mocks.sdkAccessToken = 'refreshed-a';
            response.resolve({ data: null, error: { message: 'private diagnostic' }, status: 401 });

            await sync;

            expect(platform.active()).toBe(handle);
            expect(mocks.headers).toEqual(['Bearer token-a', 'Bearer refreshed-a']);
            expect(mocks.rpc.mock.calls.map(([, params]) => params.p_after_version)).toEqual([0, 0]);
            expect(mocks.visibleTasks).toEqual(['a-task']);
            expect(mocks.values.get(cloudCursorKey('a'))).toBe('2');
            expect(platform.state().pull.phase).toBe('idle');
        });

        it('the real SDK TOKEN_REFRESHED listener resumes only the same-owner blocked pull without login initialization', async () => {
            await start(); const initialized = vi.fn(); registerAuthLifecycleHooks({ onLogin: initialized });
            const auth = platform.name === 'Web' ? webAuth : mobileAuth;
            cleanups.push(auth.startAuthSessionListener()); await settle();
            const normal = platform.active();
            mocks.authListeners.at(-1)!('TOKEN_REFRESHED', { user: { id: 'a' } }); await settle();
            expect(platform.active()).toBe(normal);
            mocks.rpc.mockResolvedValue({ data: null, error: { message: 'private' }, status: 401 });
            await platform.active()!.syncNow();
            expect(platform.state().pull.phase).toBe('auth-required');
            mocks.authListeners.at(-1)!('TOKEN_REFRESHED', { user: { id: 'b' } }); await settle();
            expect(platform.active()).toBe(normal); expect(platform.state().pull.phase).toBe('auth-required');
            mocks.rpc.mockResolvedValue({ data: batch('a'), error: null });
            mocks.authListeners.at(-1)!('TOKEN_REFRESHED', { user: { id: 'a' } }); await settle();
            expect(platform.active()).not.toBe(normal);
            await platform.active()!.syncNow();
            expect(platform.state().availability).toBe('ready'); expect(platform.state().pull.phase).toBe('idle');
            expect(initialized).not.toHaveBeenCalled();
        });

        it('invalid pull controls keep cached data/cursor and success time, then recover on an ordinary retry', async () => {
            await start(); mocks.rpc.mockResolvedValue({ data: batch('a'), error: null });
            await platform.active()!.syncNow();
            const saved = [...mocks.values.entries()]; const visible = [...mocks.visibleTasks];
            const lastSuccessAt = platform.state().pull.lastSuccessAt;
            mocks.rpc.mockClear(); mocks.rpc.mockResolvedValue({ data: { ...batch('private'), next_cursor: 200, has_more: 'false' }, error: null });
            await platform.active()!.syncNow();
            expect(mocks.rpc).toHaveBeenCalledTimes(1);
            expect(platform.state().pull).toEqual({ phase: 'failed', lastSuccessAt });
            expect(platform.state().availability).toBe('ready'); expect(platform.state().attention).toBe('required');
            expect([...mocks.values.entries()]).toEqual(saved); expect(mocks.visibleTasks).toEqual(visible);
            expect(JSON.stringify(platform.state())).not.toContain('private');
            mocks.rpc.mockResolvedValue({ data: { ...batch('a'), next_cursor: 3,
                tasks: (batch('a').tasks as object[]).map((task) => ({ ...task, version: 3 })),
            }, error: null });
            await platform.active()!.syncNow();
            expect(platform.state().pull.phase).toBe('idle'); expect(mocks.values.get(cloudCursorKey('a'))).toBe('3');
        });

        it.each([
            { name: 'table shape', invalid: { tasks: { private: 'malformed' } } },
            { name: 'row shape', invalid: { tasks: [null] } },
            { name: 'row key', invalid: { tasks: [{ version: 3, name: 'private' }] } },
            { name: 'row version', invalid: { tasks: [{ id: 'a-task', version: '3', name: 'private' }] } },
        ])('invalid $name keeps all persisted sections and retries the same page', async ({ invalid }) => {
            await start(); mocks.rpc.mockResolvedValue({ data: batch('a'), error: null });
            await platform.active()!.syncNow();
            const saved = [...mocks.values.entries()]; const visible = [...mocks.visibleTasks];
            const lastSuccessAt = platform.state().pull.lastSuccessAt;
            mocks.storage.setItem.mockClear(); mocks.rpc.mockClear();
            mocks.rpc.mockResolvedValue({ data: { next_cursor: 3, has_more: true,
                characters: [{ user_id: 'a', version: 3 }], ...invalid,
            }, error: null });
            await platform.active()!.syncNow();
            expect(mocks.rpc).toHaveBeenCalledTimes(1); expect(mocks.storage.setItem).not.toHaveBeenCalled();
            expect(platform.state().pull).toEqual({ phase: 'failed', lastSuccessAt });
            expect(platform.state().attention).toBe('required'); expect(platform.state().availability).toBe('ready');
            expect([...mocks.values.entries()]).toEqual(saved); expect(mocks.visibleTasks).toEqual(visible);
            expect(JSON.stringify(platform.state())).not.toContain('private');
            mocks.rpc.mockResolvedValue({ data: { ...batch('a'), next_cursor: 3,
                tasks: (batch('a').tasks as object[]).map((task) => ({ ...task, version: 3 })),
            }, error: null });
            await platform.active()!.syncNow();
            expect(mocks.rpc).toHaveBeenLastCalledWith('pull_sync_batch', expect.objectContaining({ p_after_version: 2 }));
            expect(mocks.values.get(cloudCursorKey('a'))).toBe('3'); expect(platform.state().pull.phase).toBe('idle');
        });

        it('retains an earlier accepted page and rejects every section of a later malformed page', async () => {
            await start();
            const first = { ...batch('a', true), next_cursor: 3 };
            mocks.rpc.mockResolvedValueOnce({ data: first, error: null }).mockResolvedValueOnce({ data: {
                next_cursor: 4, has_more: false, tasks: [{ id: 'private-new', version: 4 }], chests: null,
            }, error: null });
            await platform.active()!.syncNow();
            expect(platform.state().pull.phase).toBe('failed'); expect(mocks.values.get(cloudCursorKey('a'))).toBe('3');
            expect(mocks.visibleTasks).toEqual(['a-task']);
            expect(mocks.values.get(cloudCacheKey('a', 'tasks'))).not.toContain('private-new');
            mocks.rpc.mockResolvedValue({ data: { next_cursor: 4, has_more: false,
                tasks: [{ id: 'fixed', version: 4, created_at: '2026-10-15T00:00:00Z' }], chests: [],
            }, error: null });
            await platform.active()!.syncNow();
            expect(mocks.rpc).toHaveBeenLastCalledWith('pull_sync_batch', expect.objectContaining({ p_after_version: 3 }));
            expect(mocks.visibleTasks).toEqual(['a-task', 'fixed']); expect(platform.state().pull.phase).toBe('idle');
        });

        it.each([
            { name: 'null row', saved: { orphan: null } },
            { name: 'string version', saved: { 'a-task': { id: 'a-task', version: '999', name: 'private-stale' } } },
            { name: 'map-key mismatch', saved: { alias: { id: 'a-task', version: 2, name: 'private-stale' } } },
        ])('rebuilds a corrupt saved task section ($name) without altering another owner or queued work', async ({ saved }) => {
            const ownerB = JSON.stringify({ tasks: { 'b-task': (batch('b').tasks as object[])[0] }, subtasks: {} });
            mocks.values.set(cloudCacheKey('b', 'tasks'), ownerB);
            const queueKey = 'life-quest:cloud:a:outbox:v1'; const queue = 'private-pending-operation-evidence';
            mocks.values.set(queueKey, queue);
            mocks.values.set(cloudCacheKey('a', 'tasks'), JSON.stringify({ tasks: saved, subtasks: {} }));
            // A saved marker must not prevent a full rebuild of this handle's cache.
            mocks.values.set(cloudCursorKey('a'), '999');
            const damaged = mocks.values.get(cloudCacheKey('a', 'tasks'));
            await start(); mocks.rpc.mockResolvedValueOnce({ data: null, error: { message: 'private-network' }, status: 503 });
            await platform.active()!.syncNow();
            expect(platform.state().pull.phase).toBe('failed');
            expect(mocks.values.get(cloudCacheKey('a', 'tasks'))).toBe(damaged);
            expect(mocks.values.get(cloudCursorKey('a'))).toBe('999');
            expect(mocks.values.get(queueKey)).toBe(queue); expect(mocks.values.get(cloudCacheKey('b', 'tasks'))).toBe(ownerB);
            mocks.rpc.mockResolvedValue({ data: batch('a'), error: null });
            await platform.active()!.syncNow();
            expect(mocks.rpc).toHaveBeenCalledWith('pull_sync_batch', expect.objectContaining({ p_after_version: 0 }));
            expect(platform.state().pull.phase).toBe('idle'); expect(mocks.visibleTasks).toEqual(['a-task']);
            const restored = JSON.parse(mocks.values.get(cloudCacheKey('a', 'tasks'))!);
            expect(Object.keys(restored.tasks)).toEqual(['a-task']); expect(restored.tasks['a-task'].version).toBe(2);
            expect(restored.tasks['a-task'].name).toBe('a private task');
            expect(mocks.values.get(cloudCursorKey('a'))).toBe('2');
            expect(mocks.values.get(cloudCacheKey('b', 'tasks'))).toBe(ownerB); expect(mocks.values.get(queueKey)).toBe(queue);
            expect(mocks.storage.removeItem).not.toHaveBeenCalled();
        });

        it.each([false, true])('cursor write failure (bytes saved=%s) retries from the last acknowledged cursor', async (saveBeforeReject) => {
            await start();
            const revised = (version: number): PullBatch => ({ ...batch('a'), next_cursor: version,
                tasks: (batch('a').tasks as object[]).map((task) => ({ ...task, version, name: `revision-${version}` })),
            });
            mocks.rpc.mockResolvedValue({ data: revised(2), error: null });
            await platform.active()!.syncNow(); const lastSuccessAt = platform.state().pull.lastSuccessAt;
            let fail = true;
            mocks.storage.setItem.mockImplementation(async (key: string, value: string) => {
                if (key === cloudCursorKey('a') && value === '3' && fail) {
                    fail = false;
                    if (saveBeforeReject) mocks.values.set(key, value);
                    throw new Error('private-storage-diagnostic');
                }
                mocks.values.set(key, value);
            });
            mocks.rpc.mockClear();
            mocks.rpc.mockImplementation(async (_name, params) => ({ data: params.p_after_version === 2
                ? revised(3) : { next_cursor: 3, has_more: false }, error: null }));
            await platform.active()!.syncNow();
            expect(platform.state().pull).toEqual({ phase: 'failed', lastSuccessAt });
            expect(platform.state().attention).toBe('required'); expect(platform.state().availability).toBe('ready');
            expect(JSON.stringify(platform.state())).not.toContain('private');
            expect(mocks.values.get(cloudCursorKey('a'))).toBe(saveBeforeReject ? '3' : '2');
            expect(mocks.values.get(cloudCacheKey('a', 'tasks'))).toContain('revision-3');
            expect(mocks.visibleTasks).toEqual(['a-task']);
            await platform.active()!.syncNow();
            expect(mocks.rpc).toHaveBeenNthCalledWith(2, 'pull_sync_batch', expect.objectContaining({ p_after_version: 2 }));
            expect(mocks.values.get(cloudCursorKey('a'))).toBe('3');
            expect(mocks.visibleTasks).toEqual(['a-task']); expect(platform.state().pull.phase).toBe('idle');
        });

        it('a later page cursor-save failure stops paging and retries from the last acknowledged page', async () => {
            await start(); let fail = true;
            const page = (owner: string, version: number, more: boolean): PullBatch => ({ ...batch(owner, more), next_cursor: version,
                tasks: (batch(owner).tasks as object[]).map((task) => ({ ...task, version })),
            });
            mocks.rpc.mockImplementation(async (_name, params) => ({ data: params.p_after_version === 0 ? page('a', 2, true)
                : params.p_after_version === 2 ? page('b', 3, true) : page('c', 4, false), error: null }));
            mocks.storage.setItem.mockImplementation(async (key: string, value: string) => {
                if (key === cloudCursorKey('a') && value === '3' && fail) { fail = false; throw new Error('disk full'); }
                mocks.values.set(key, value);
            });
            await platform.active()!.syncNow();
            expect(mocks.rpc.mock.calls.map(([, params]) => params.p_after_version)).toEqual([0, 2]);
            expect(mocks.values.get(cloudCursorKey('a'))).toBe('2'); expect(mocks.visibleTasks).toEqual(['a-task', 'b-task']);
            expect(platform.state().pull.phase).toBe('failed');
            await platform.active()!.syncNow();
            expect(mocks.rpc.mock.calls.map(([, params]) => params.p_after_version)).toEqual([0, 2, 2, 3]);
            expect(mocks.visibleTasks).toEqual(['a-task', 'b-task', 'c-task']);
            expect(mocks.values.get(cloudCursorKey('a'))).toBe('4'); expect(platform.state().pull.phase).toBe('idle');
        });

        it('a delayed A cursor write cannot resume A paging or change B feedback', async () => {
            await start(); const saved = deferred<void>();
            mocks.storage.setItem.mockImplementation(async (key: string, value: string) => {
                if (key === cloudCursorKey('a')) await saved.promise;
                mocks.values.set(key, value);
            });
            mocks.rpc.mockResolvedValueOnce({ data: batch('a', true), error: null }).mockResolvedValue({ data: batch('b'), error: null });
            const old = platform.active()!.syncNow(); await settle();
            expect(mocks.storage.setItem).toHaveBeenCalledWith(cloudCursorKey('a'), '2');
            await notifyLogin('b'); await settle(); await platform.active()!.syncNow();
            const current = platform.state(); const requestCount = mocks.rpc.mock.calls.length;
            saved.resolve(); await old;
            expect(mocks.rpc).toHaveBeenCalledTimes(requestCount);
            expect(mocks.visibleTasks).toEqual(['b-task']); expect(platform.state()).toEqual(current);
            expect(mocks.values.get(cloudCursorKey('b'))).toBe('2');
            // Already-started storage writes may finish, exclusively in A's namespace.
            expect(mocks.values.get(cloudCursorKey('a'))).toBe('2');
        });

        it('does not pull if connectivity is lost during retry', async () => {
            await start();
            const retry = deferred<void>(); mocks.retry.mockReturnValueOnce(retry.promise);
            const pending = platform.active()!.syncNow(); network(false); retry.resolve(); await pending;
            expect(mocks.rpc).not.toHaveBeenCalled(); expect(platform.state().availability).toBe('offline');
        });

        it('old manual failure cannot change B or release B manual request', async () => {
            await start();
            let reject!: (error: Error) => void;
            mocks.retry.mockReturnValueOnce(new Promise<void>((_resolve, fail) => { reject = fail; }));
            const old = platform.active()!.syncNow();
            await notifyLogin('b'); await settle();
            const gate = deferred<void>(); mocks.retry.mockReturnValueOnce(gate.promise);
            const current = platform.active()!.syncNow(); const stateB = platform.state();
            reject(new Error('old')); await old;
            expect(platform.state()).toEqual(stateB);
            expect(platform.active()!.syncNow()).toBe(current);
            gate.resolve(); await current;
            expect(mocks.rpc).toHaveBeenCalledTimes(1);
        });

        it('keeps an in-flight pull valid across a same-user notification', async () => {
            cleanups.push(platform.register());
            await notifyLogin('a');
            await settle();
            const response = deferred<{ data: PullBatch; error: null }>();
            mocks.rpc.mockReturnValueOnce(response.promise);
            const pull = platform.active()!.flush();
            await settle();
            await notifyLogin('a');
            response.resolve({ data: batch('a'), error: null });
            await pull;
            expect(mocks.visibleTasks).toEqual(['a-task']);
            expect(mocks.values.get(cloudCursorKey('a'))).toBe('2');
        });

        it('restarts A when a delayed logout was superseded by a new A login', async () => {
            const gate = deferred<void>();
            cleanups.push(registerAuthLifecycleHooks({ onLogout: () => gate.promise }));
            cleanups.push(platform.register());
            await notifyLogin('a');
            await settle();
            const previous = platform.active();
            const logout = notifyLogout();
            await notifyLogin('a');
            expect(platform.active()).not.toBe(previous);
            mocks.rpc.mockResolvedValue({ data: batch('a'), error: null });
            await platform.active()!.flush();
            expect(mocks.visibleTasks).toEqual(['a-task']);
            gate.resolve();
            await logout;
        });

        for (const transition of ['logout', 'switch'] as const) {
            it(`invalidates the old pull before delayed ${transition} hooks reach sync shutdown`, async () => {
                const gate = deferred<void>();
                cleanups.push(registerAuthLifecycleHooks({
                    onLogin: (userId) => userId === 'b' ? gate.promise : undefined,
                    onLogout: () => gate.promise,
                }));
                cleanups.push(platform.register());
                await notifyLogin('a');
                await settle();
                const response = deferred<{ data: PullBatch; error: null }>();
                mocks.rpc.mockReturnValueOnce(response.promise);
                const pullA = platform.active()!.flush();
                await settle();
                const changing = transition === 'logout' ? notifyLogout() : notifyLogin('b');
                response.resolve({ data: batch('a', true), error: null });
                await pullA;
                expect(mocks.visibleTasks).toEqual([]);
                expect(mocks.seeded).not.toHaveBeenCalled();
                expect(mocks.storage.setItem).not.toHaveBeenCalled();
                expect(mocks.rpc).toHaveBeenCalledTimes(1);
                gate.resolve();
                await changing;
            });
        }

        it('does not resume an old manual sync after its outbox retry finishes', async () => {
            cleanups.push(platform.register());
            await notifyLogin('a');
            await settle();
            const retry = deferred<void>();
            mocks.retry.mockReturnValueOnce(retry.promise);
            const oldSync = platform.active()!.syncNow();
            await notifyLogin('b');
            await settle();
            retry.resolve();
            await oldSync;
            expect(mocks.rpc).not.toHaveBeenCalled();
            expect(mocks.bonus).not.toHaveBeenCalled();
        });

        it('keeps active startup recovery and failure/retry feedback working', async () => {
            mocks.drain.mockResolvedValue({ retryablePending: false });
            mocks.rpc.mockResolvedValue({ data: batch('a'), error: null });
            cleanups.push(platform.register());
            await notifyLogin('a');
            await settle();
            expect(mocks.visibleTasks).toEqual(['a-task']);
            expect(mocks.bonus).toHaveBeenCalledTimes(1);
            expect(platform.state().pull.phase).toBe('idle');
            mocks.rpc.mockResolvedValueOnce({ data: null, error: { message: 'offline' } });
            await platform.active()!.syncNow();
            expect(platform.state().pull.phase).toBe('failed');
            expect(mocks.visibleTasks).toEqual(['a-task']);
            await platform.active()!.syncNow();
            expect(platform.state().pull.phase).toBe('idle');
            expect(mocks.visibleTasks).toEqual(['a-task']);
        });

        it('does not apply a response arriving after logout or fetch another page', async () => {
            cleanups.push(platform.register());
            await notifyLogin('a');
            await settle();
            const response = deferred<{ data: PullBatch; error: null }>();
            mocks.rpc.mockReturnValueOnce(response.promise);
            const handle = platform.active()!;
            const pull = handle.flush();
            await settle();
            expect(mocks.rpc).toHaveBeenCalledTimes(1);
            await notifyLogout();
            response.resolve({ data: batch('a', true), error: null });
            await pull;
            expect(mocks.visibleTasks).toEqual([]);
            expect(mocks.seeded).not.toHaveBeenCalled();
            expect(mocks.storage.setItem).not.toHaveBeenCalled();
            expect(mocks.rpc).toHaveBeenCalledTimes(1);
            expect(platform.state()).toEqual(createInactiveCloudSyncState());
            await handle.flush();
            await handle.syncNow();
            mocks.realtime[0]?.(); // Already queued before unsubscribe.
            await settle();
            expect(mocks.rpc).toHaveBeenCalledTimes(1);
            expect(mocks.retry).not.toHaveBeenCalled();
        });

        it('keeps B visible when A responds after an account switch', async () => {
            cleanups.push(platform.register());
            await notifyLogin('a');
            await settle();
            const response = deferred<{ data: PullBatch; error: null }>();
            mocks.rpc.mockReturnValueOnce(response.promise).mockResolvedValue({ data: batch('b'), error: null });
            const pullA = platform.active()!.flush();
            await settle();
            await notifyLogin('b');
            await settle();
            await platform.active()!.flush();
            const stateB = platform.state();
            expect(mocks.visibleTasks).toEqual(['b-task']);
            response.resolve({ data: batch('a', true), error: null });
            await pullA;
            expect(mocks.visibleTasks).toEqual(['b-task']);
            expect(platform.state()).toEqual(stateB);
            expect(mocks.values.has(cloudCacheKey('a', 'tasks'))).toBe(false);
            expect(mocks.values.has(cloudCursorKey('a'))).toBe(false);
            expect(mocks.values.get(cloudCursorKey('b'))).toBe('2');
            expect(mocks.rpc).toHaveBeenCalledTimes(2);
        });

        it('does not seed A or start more writes if stopped during cache persistence', async () => {
            cleanups.push(platform.register());
            await notifyLogin('a');
            await settle();
            const saved = deferred<void>();
            mocks.storage.setItem.mockImplementation(async (key: string, value: string) => {
                if (key === cloudCacheKey('a', 'tasks')) await saved.promise;
                mocks.values.set(key, value);
            });
            mocks.rpc.mockResolvedValueOnce({ data: batch('a'), error: null }).mockResolvedValue({ data: batch('b'), error: null });
            const pullA = platform.active()!.flush();
            await settle();
            expect(mocks.storage.setItem).toHaveBeenCalledWith(cloudCacheKey('a', 'tasks'), expect.any(String));
            await notifyLogin('b');
            await settle();
            await platform.active()!.flush();
            saved.resolve();
            await pullA;
            expect(mocks.visibleTasks).toEqual(['b-task']);
            expect(mocks.values.has(cloudCursorKey('a'))).toBe(false);
            // An already-started storage write cannot be cancelled. No further A writes may start.
            const oldWrites = mocks.storage.setItem.mock.calls.filter(([key]) => key.startsWith('life-quest:cloud:a:'));
            expect(oldWrites.map(([key]) => key)).toEqual([cloudCacheKey('a', 'tasks')]);
        });

        it('also discards a superseded generation even if its handle was not explicitly stopped', async () => {
            const a = platform.start('a')!;
            cleanups.push(a.stop);
            await settle();
            const response = deferred<{ data: PullBatch; error: null }>();
            mocks.rpc.mockReturnValueOnce(response.promise).mockResolvedValue({ data: batch('b'), error: null });
            const pullA = a.flush();
            await settle();
            mocks.sdkUser = 'b'; // Direct startup also follows the SDK owner.
            const b = platform.start('b')!;
            cleanups.push(b.stop);
            await settle();
            await b.flush();
            response.resolve({ data: batch('a'), error: null });
            await pullA;
            expect(mocks.visibleTasks).toEqual(['b-task']);
            expect(mocks.values.has(cloudCursorKey('a'))).toBe(false);
        });
    });
}
