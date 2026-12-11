import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createEmptyCloudCache, type CloudCache } from '@life-quest/core/cloudCache';
import { cloudCursorKey, type PullBatch } from '@life-quest/core/cloudPull';
import { createInactiveCloudSyncState } from '@life-quest/core/cloudSyncState';
import { notifyLogin, resetAuthLifecycleHooks } from '@life-quest/core/authLifecycle';
import type { CanonicalTaskSnapshot } from '@life-quest/core/syncSnapshots';

type SystemStatus = { extension: string; status: string };
const postgresReady: SystemStatus = { extension: 'postgres_changes', status: 'ok' };

const f = vi.hoisted(() => ({
    data: new Map<string, string>(),
    visibleTasks: [] as string[],
    seeded: [] as CloudCache[],
    realtime: new Map<string, () => void>(),
    realtimeSystem: new Map<string, (status: SystemStatus) => void>(),
    realtimeStatus: new Map<string, (status: string) => void>(),
    net: null as null | ((state: { isConnected: boolean; isInternetReachable: boolean }) => void),
    app: null as null | ((state: string) => void),
    refreshNetwork: vi.fn<() => Promise<void>>(),
    load: vi.fn<() => Promise<CloudCache>>(),
    drain: vi.fn(async () => ({ retryablePending: false })),
    rpc: vi.fn(async (_platform: string, _params: Record<string, unknown>): Promise<{ data: PullBatch; error: null }> => ({ data: { next_cursor: 8, has_more: false }, error: null })),
}));
const storage = {
    getItem: async (key: string) => f.data.get(key) ?? null,
    setItem: async (key: string, value: string) => { f.data.set(key, value); },
    removeItem: async (key: string) => { f.data.delete(key); },
};
function client(platform: string) {
    const channel = {
        on: (kind: string, _filter: unknown, cb: (status: SystemStatus) => void) => {
            if (kind === 'system') f.realtimeSystem.set(platform, cb);
            if (kind === 'postgres_changes') f.realtime.set(platform, () => cb(postgresReady));
            return channel;
        },
        subscribe: (onStatus?: (status: string) => void) => {
            if (onStatus) f.realtimeStatus.set(platform, onStatus);
            return channel;
        },
    };
    return {
        auth: { getSession: async () => ({ data: { session: { user: { id: 'owner-a' }, access_token: 'owner-a-token' } }, error: null }) },
        rpc: (_name: string, params: Record<string, unknown>) => {
            const request = f.rpc(platform, params);
            return Object.assign(request, { setHeader: () => request });
        },
        channel: () => channel, removeChannel: async () => {},
    };
}
function outboxState() { return { ...createInactiveCloudSyncState().push, availability: 'ready' as const }; }
vi.mock('@life-quest/core/cloudCache', async (original) => ({ ...await original<typeof import('@life-quest/core/cloudCache')>(), loadCloudCache: () => f.load() }));
vi.mock('@react-native-async-storage/async-storage', () => ({ default: {
    getItem: async (key: string) => f.data.get(key) ?? null,
    setItem: async (key: string, value: string) => { f.data.set(key, value); },
    removeItem: async (key: string) => { f.data.delete(key); },
} }));
vi.mock('./storage', async (original) => ({ ...await original<typeof import('./storage')>(), getPlatformStorageAdapter: () => storage }));
vi.mock('./supabase', () => ({ getWebSupabaseClient: () => client('web') }));
vi.mock('../../apps/mobile/src/platform/supabase', () => ({ getMobileSupabaseClient: () => client('mobile') }));
vi.mock('./cloudOutbox', () => ({ drainOutboxAndWait: () => f.drain(), retryPendingOutbox: () => f.drain(), getWebCloudOutboxState: outboxState, subscribeWebCloudOutboxState: () => () => {} }));
vi.mock('../../apps/mobile/src/platform/cloudOutbox', () => ({ drainOutboxAndWait: () => f.drain(), retryPendingOutbox: () => f.drain(), getMobileCloudOutboxState: outboxState, subscribeMobileCloudOutboxState: () => () => {} }));
vi.mock('./authStores', () => ({ markCloudSessionSeeded: vi.fn() }));
vi.mock('../../apps/mobile/src/platform/authStores', () => ({ markCloudSessionSeeded: vi.fn() }));
vi.mock('./canonicalSync', () => ({
    seedGame: vi.fn(), seedHabits: vi.fn(),
    seedTasks: (snapshot: CanonicalTaskSnapshot) => { f.visibleTasks = snapshot.tasks.map((task) => task.id); },
}));
vi.mock('../../apps/mobile/src/platform/cloudSeed', () => ({ applyCloudCacheToMobileStores: (cache: CloudCache) => {
    f.seeded.push(cache);
    f.visibleTasks = Object.keys(cache.tasks);
    return true;
} }));
vi.mock('../../apps/mobile/src/platform/cloudSessionRecovery', () => ({ rememberMobileCloudDisplayOwner: async () => {} }));
vi.mock('../stores/useLoginBonusStore', () => ({ requestLoginBonusRecheck: vi.fn() }));
vi.mock('../../apps/mobile/src/stores/useMobileLoginBonusStore', () => ({ requestMobileLoginBonusRecheck: vi.fn() }));
vi.mock('react-native', () => ({ AppState: { addEventListener: (_event: string, cb: (state: string) => void) => { f.app = cb; return { remove() { f.app = null; } }; } } }));
vi.mock('@react-native-community/netinfo', () => ({ default: { refresh: () => f.refreshNetwork(), addEventListener: (cb: typeof f.net) => { f.net = cb; return () => { f.net = null; }; } } }));

import { startWebCloudSync } from './cloudSync';
import { getMobileCloudSyncState, startMobileCloudSync } from '../../apps/mobile/src/platform/cloudSync';
import { useMobileTitleStore } from '../../apps/mobile/src/stores/useMobileTitleStore';
const handles: { stop: () => void }[] = [];
const settle = async () => { for (let n = 0; n < 40; n++) await Promise.resolve(); };
function deferred<T>() {
    let resolve!: (value: T) => void;
    let reject!: (error: Error) => void;
    const promise = new Promise<T>((done, fail) => {
        resolve = done;
        reject = fail;
    });
    return { promise, resolve, reject };
}
beforeEach(() => {
    vi.useFakeTimers(); resetAuthLifecycleHooks(); f.data.clear(); f.realtime.clear(); f.realtimeSystem.clear(); f.realtimeStatus.clear(); f.visibleTasks = []; f.seeded = [];
    f.load.mockReset().mockResolvedValue(createEmptyCloudCache());
    f.refreshNetwork.mockReset().mockResolvedValue(undefined);
    f.drain.mockReset().mockResolvedValue({ retryablePending: false });
    f.rpc.mockReset().mockResolvedValue({ data: {
        next_cursor: 8, has_more: false,
        tasks: [{ id: 'new-task', name: 'New task', version: 8, deleted_at: null,
            due_date: null, priority: 'low', recurrence: 'none', tags: [], completed: false,
            completed_at: null, created_at: '2026-10-30T00:00:00Z' }],
    }, error: null });
});
afterEach(() => { handles.splice(0).forEach((h) => h.stop()); vi.restoreAllMocks(); vi.useRealTimers(); resetAuthLifecycleHooks(); });

describe('Mobile title hydration callback (transport/seed stubs)', () => {
    it.each(['retryable', 'draining'])('%s outbox protects optimistic state from restored cache during title hydration', async (phase) => {
        await notifyLogin('owner-a');
        let finish: Parameters<typeof useMobileTitleStore.persist.onFinishHydration>[0] | undefined;
        vi.spyOn(useMobileTitleStore.persist, 'onFinishHydration').mockImplementation((callback) => {
            finish = callback; return () => {};
        });
        const cached = createEmptyCloudCache();
        cached.tasks.old = { id: 'old', name: 'Old task', version: 2 };
        cached.profiles['owner-a'] = { user_id: 'owner-a', active_title: '古い称号', version: 2 };
        f.load.mockResolvedValue(cached);
        const sent = deferred<{ retryablePending: boolean }>();
        if (phase === 'draining') f.drain.mockReturnValue(sent.promise);
        else f.drain.mockResolvedValue({ retryablePending: true });
        const h = startMobileCloudSync('owner-a')!; handles.push(h); await settle();
        f.visibleTasks = ['optimistic-task'];
        finish!(useMobileTitleStore.getState()); await settle();
        expect(f.seeded).toEqual([]); expect(f.rpc).not.toHaveBeenCalled();
        expect(f.visibleTasks).toEqual(['optimistic-task']);
        if (phase === 'draining') sent.resolve({ retryablePending: false });
        else { f.drain.mockResolvedValue({ retryablePending: false }); f.realtime.get('mobile')!(); }
        await settle(); expect(f.rpc).toHaveBeenCalled();
        // The restored live task remains in the cache; the fresh pull adds the sent task.
        expect(f.visibleTasks).toEqual(['old', 'new-task']);
    });
    it.each(['hydrate', 'stop', 'auth-change'])('%s uses only the active handle cache and detaches on stop', async (phase) => {
        await notifyLogin('owner-a');
        let finish: Parameters<typeof useMobileTitleStore.persist.onFinishHydration>[0] | undefined;
        let detached = false;
        vi.spyOn(useMobileTitleStore.persist, 'onFinishHydration').mockImplementation((callback) => {
            finish = callback; return () => { detached = true; };
        });
        f.rpc.mockResolvedValue({ data: { next_cursor: 8, has_more: false,
            profiles: [{ user_id: 'owner-a', active_title: '受信称号', version: 8 }],
            characters: [{ user_id: 'owner-a', total_xp: 0, version: 1 }],
        }, error: null });
        const h = startMobileCloudSync('owner-a')!; handles.push(h); await settle();
        expect(f.seeded.at(-1)?.profiles['owner-a']?.active_title).toBe('受信称号');
        const before = f.seeded.length;
        expect(finish).toBeTypeOf('function');
        if (phase === 'stop') { h.stop(); expect(detached).toBe(true); }
        if (phase === 'auth-change') await notifyLogin('owner-b');
        finish!(useMobileTitleStore.getState()); await settle();
        expect(f.seeded.length).toBe(phase === 'hydrate' ? before + 1 : before);
        expect(f.rpc).toHaveBeenCalledTimes(phase === 'hydrate' ? 2 : 1);
    });
});

describe('Mobile connection state on foreground return', () => {
    async function begin() {
        await notifyLogin('owner-a');
        handles.push(startMobileCloudSync('owner-a')!);
        await settle();
        f.drain.mockClear();
        f.rpc.mockClear();
    }

    it.each([
        { before: false, after: true, availability: 'ready' },
        { before: true, after: false, availability: 'offline' },
    ])('refreshes $before → $after when no event was delivered in the background', async ({ before, after, availability }) => {
        await begin();
        f.net!({ isConnected: before, isInternetReachable: before });
        f.app!('background');
        expect(f.refreshNetwork).not.toHaveBeenCalled();
        f.refreshNetwork.mockImplementation(async () => {
            // NetInfo.refresh publishes the latest native snapshot to subscribers.
            f.net!({ isConnected: after, isInternetReachable: after });
        });

        f.app!('active');
        await settle();

        expect(f.refreshNetwork).toHaveBeenCalledOnce();
        expect(getMobileCloudSyncState().availability).toBe(availability);
        expect(f.drain).toHaveBeenCalled();
    });

    it('still attempts foreground sync while a refresh is pending or fails', async () => {
        await begin();
        const refresh = deferred<void>();
        f.refreshNetwork.mockReturnValueOnce(refresh.promise);
        f.app!('active');
        await settle();

        expect(f.refreshNetwork).toHaveBeenCalledOnce();
        expect(f.rpc).toHaveBeenCalledOnce();
        f.app!('background');
        f.app!('active');
        await settle();
        expect(f.refreshNetwork).toHaveBeenCalledOnce();
        expect(f.rpc).toHaveBeenCalledTimes(2);
        refresh.resolve();
        await settle();

        f.refreshNetwork.mockRejectedValueOnce(new Error('temporary native read failure'));
        f.app!('background');
        f.app!('active');
        await settle();

        expect(f.refreshNetwork).toHaveBeenCalledTimes(2);
        expect(f.rpc).toHaveBeenCalledTimes(3);
    });

    it('allows a new handle to refresh after an old handle’s in-flight refresh rejects', async () => {
        await begin();
        const refresh = deferred<void>();
        f.refreshNetwork.mockReturnValueOnce(refresh.promise);
        f.app!('active');
        expect(f.refreshNetwork).toHaveBeenCalledOnce();

        handles.at(-1)!.stop();
        await notifyLogin('owner-b');
        handles.push(startMobileCloudSync('owner-b')!);
        f.app!('active');
        expect(f.refreshNetwork).toHaveBeenCalledOnce();

        refresh.reject(new Error('temporary native read failure'));
        await settle();
        f.app!('background');
        f.app!('active');
        await settle();
        expect(f.refreshNetwork).toHaveBeenCalledTimes(2);
    });
});

describe.each([{ platform: 'web', start: startWebCloudSync }, { platform: 'mobile', start: startMobileCloudSync }])('$platform automatic sync ordering (event/transport stubs)', ({ platform, start }) => {
    function begin() { const h = start('owner-a')!; handles.push(h); return h; }
    function triggerSync(trigger: string) {
        if (trigger === 'realtime') f.realtime.get(platform)!();
        else if (trigger === 'foreground') {
            if (platform === 'mobile') f.app!('active');
            else document.dispatchEvent(new Event('visibilitychange'));
        } else if (trigger === 'reconnect') {
            if (platform === 'mobile') {
                f.net!({ isConnected: false, isInternetReachable: false });
                f.net!({ isConnected: true, isInternetReachable: true });
            } else window.dispatchEvent(new Event('online'));
        }
    }
    it.each(['realtime', 'timer', 'foreground', 'reconnect'])('%s waits for retryable writes, then resumes on the next trigger', async (trigger) => {
        begin(); await settle(); f.rpc.mockClear(); f.drain.mockClear();
        f.visibleTasks = ['optimistic-task'];
        f.drain.mockResolvedValue({ retryablePending: true });
        if (trigger === 'timer') await vi.advanceTimersByTimeAsync(5 * 60_000);
        else triggerSync(trigger);
        await settle();
        expect(f.drain).toHaveBeenCalled();
        expect(f.rpc).not.toHaveBeenCalled();
        expect(f.visibleTasks).toEqual(['optimistic-task']);
        f.drain.mockResolvedValue({ retryablePending: false });
        triggerSync('realtime'); await settle();
        expect(f.rpc).toHaveBeenCalled();
        expect(f.visibleTasks).toEqual(['new-task']);
    });
    it.each(['pending', 'completed'])('closes the initial Realtime gap after a %s startup pull', async (phase) => {
        const startup = deferred<{
            data: { next_cursor: number; has_more: boolean };
            error: null;
        }>();
        f.rpc.mockReturnValueOnce(startup.promise);
        f.rpc.mockResolvedValueOnce({ data: { next_cursor: 9, has_more: false,
            tasks: [{ id: 'startup-gap-task', name: 'Startup gap', version: 9, created_at: '2026-12-12T00:00:00Z' }],
        }, error: null });
        begin();
        await settle();
        expect(f.rpc).toHaveBeenCalledExactlyOnceWith(platform, { p_after_version: 0, p_max_versions: 200 });
        const finishStartup = () => startup.resolve({ data: { next_cursor: 8, has_more: false }, error: null });
        if (phase === 'completed') {
            finishStartup();
            await settle();
        }
        const status = f.realtimeStatus.get(platform)!;
        const system = f.realtimeSystem.get(platform)!;
        status('SUBSCRIBED');
        await settle();
        expect(f.drain).toHaveBeenCalledOnce();
        expect(f.rpc).toHaveBeenCalledTimes(1);

        system(postgresReady);
        system(postgresReady);
        await settle();
        if (phase === 'pending') {
            expect(f.rpc).toHaveBeenCalledTimes(1);
            finishStartup();
            await settle();
        }
        expect(f.rpc).toHaveBeenCalledTimes(2);
        expect(f.rpc).toHaveBeenLastCalledWith(platform, { p_after_version: 8, p_max_versions: 200 });
        expect(f.data.get(cloudCursorKey('owner-a'))).toBe('9');
        expect(f.visibleTasks).toEqual(['startup-gap-task']);
    });

    it('does not double a startup pull still waiting for pending writes when Realtime becomes ready', async () => {
        const sent = deferred<{ retryablePending: boolean }>();
        f.drain.mockReturnValueOnce(sent.promise);
        begin();
        await settle();
        f.realtimeStatus.get(platform)!('SUBSCRIBED');
        f.realtimeSystem.get(platform)!(postgresReady);
        await settle();
        expect(f.rpc).not.toHaveBeenCalled();
        expect(f.drain).toHaveBeenCalledOnce();

        sent.resolve({ retryablePending: false });
        await settle();
        expect(f.rpc).toHaveBeenCalledExactlyOnceWith(platform, { p_after_version: 0, p_max_versions: 200 });
    });

    it('uses a recovered Realtime subscription to fetch missed changes after pending writes', async () => {
        begin();
        f.realtimeStatus.get(platform)!('SUBSCRIBED');
        f.realtimeSystem.get(platform)!(postgresReady);
        await settle();
        f.rpc.mockClear();
        f.drain.mockClear();
        const status = f.realtimeStatus.get(platform);
        const system = f.realtimeSystem.get(platform);
        expect(status).toBeTypeOf('function');

        status?.('SUBSCRIBED');
        system?.(postgresReady);
        system?.(postgresReady);
        status?.('CHANNEL_ERROR');
        status?.('TIMED_OUT');
        await settle();
        expect(f.drain).not.toHaveBeenCalled();
        expect(f.rpc).not.toHaveBeenCalled();

        const sent = deferred<{ retryablePending: boolean }>();
        f.drain.mockReturnValueOnce(sent.promise);
        f.rpc.mockResolvedValueOnce({ data: {
            next_cursor: 9, has_more: false,
            tasks: [{ id: 'missed-task', name: 'Missed task', version: 9, created_at: '2026-12-11T00:00:00Z' }],
        }, error: null });
        status?.('SUBSCRIBED');
        system?.({ extension: 'system', status: 'ok' });
        system?.({ extension: 'postgres_changes', status: 'error' });
        await settle();
        expect(f.drain).not.toHaveBeenCalled();
        expect(f.rpc).not.toHaveBeenCalled();

        system?.(postgresReady);
        system?.(postgresReady);
        await settle();
        expect(f.drain).toHaveBeenCalledOnce();
        expect(f.rpc).not.toHaveBeenCalled();

        sent.resolve({ retryablePending: false });
        await settle();
        expect(f.rpc).toHaveBeenCalledExactlyOnceWith(platform, { p_after_version: 8, p_max_versions: 200 });
        expect(f.data.get(cloudCursorKey('owner-a'))).toBe('9');
        expect(f.visibleTasks).toEqual(['new-task', 'missed-task']);
    });

    it('uses the first Postgres Changes readiness after a failed connection', async () => {
        begin();
        await settle();
        f.rpc.mockClear();
        const status = f.realtimeStatus.get(platform);
        const system = f.realtimeSystem.get(platform);
        status?.('TIMED_OUT');
        status?.('SUBSCRIBED');
        system?.(postgresReady);
        await settle();

        expect(f.rpc).toHaveBeenCalledExactlyOnceWith(platform, { p_after_version: 8, p_max_versions: 200 });
    });

    it('recovers after a Postgres Changes error while the channel stays joined', async () => {
        begin();
        f.realtimeStatus.get(platform)!('SUBSCRIBED');
        f.realtimeSystem.get(platform)!(postgresReady);
        await settle();
        f.rpc.mockClear();
        const status = f.realtimeStatus.get(platform);
        const system = f.realtimeSystem.get(platform);
        status?.('SUBSCRIBED');
        system?.(postgresReady);
        system?.({ extension: 'postgres_changes', status: 'timeout' });
        await settle();
        expect(f.rpc).not.toHaveBeenCalled();

        system?.(postgresReady);
        await settle();
        expect(f.rpc).toHaveBeenCalledExactlyOnceWith(platform, { p_after_version: 8, p_max_versions: 200 });
    });

    it.each(['stop', 'account change'])('ignores a late Realtime reconnect after %s', async (reason) => {
        await notifyLogin('owner-a');
        const h = begin();
        await settle();
        f.drain.mockClear();
        f.rpc.mockClear();
        const status = f.realtimeStatus.get(platform);
        const system = f.realtimeSystem.get(platform);
        expect(status).toBeTypeOf('function');
        status?.('SUBSCRIBED');
        status?.('CHANNEL_ERROR');
        if (reason === 'stop') h.stop();
        else await notifyLogin('owner-b');
        status?.('SUBSCRIBED');
        system?.(postgresReady);
        await settle();

        expect(f.drain).not.toHaveBeenCalled();
        expect(f.rpc).not.toHaveBeenCalled();
    });

    it('honors reconnect after a stale in-flight pull fails, without a new trigger', async () => {
        const stale = deferred<never>();
        f.rpc.mockReturnValueOnce(stale.promise);
        begin();
        await settle();
        expect(f.rpc).toHaveBeenCalledExactlyOnceWith(platform, { p_after_version: 0, p_max_versions: 200 });

        const sent = deferred<{ retryablePending: boolean }>();
        f.drain.mockReturnValueOnce(sent.promise);
        triggerSync('reconnect');
        await settle();
        expect(f.drain).toHaveBeenCalledTimes(2);
        expect(f.rpc).toHaveBeenCalledTimes(1);

        sent.resolve({ retryablePending: false });
        await settle();
        expect(f.rpc).toHaveBeenCalledTimes(1);
        stale.reject(new TypeError('connection lost on the old request'));
        await settle();

        expect(f.rpc).toHaveBeenCalledTimes(2);
        expect(f.rpc).toHaveBeenLastCalledWith(platform, { p_after_version: 0, p_max_versions: 200 });
        expect(f.data.get(cloudCursorKey('owner-a'))).toBe('8');
        expect(f.visibleTasks).toEqual(['new-task']);
    });

    it('realtime waits for both cache initialization and pending-write completion', async () => {
        const loaded = deferred<CloudCache>(); const sent = deferred<{ retryablePending: boolean }>();
        f.load.mockReturnValueOnce(loaded.promise); f.drain.mockReturnValue(sent.promise);
        begin(); f.realtime.get(platform)!(); await settle();
        expect(f.rpc).not.toHaveBeenCalled();
        loaded.resolve(createEmptyCloudCache()); await settle();
        expect(f.rpc).not.toHaveBeenCalled();
        sent.resolve({ retryablePending: false }); await settle();
        expect(f.rpc).toHaveBeenCalled();
        expect(f.visibleTasks).toEqual(['new-task']);
    });
    it('a direct flush also waits for cache load and keeps its newer rows', async () => {
        const loaded = deferred<CloudCache>(); f.load.mockReturnValueOnce(loaded.promise);
        f.drain.mockReturnValue(new Promise(() => {})); // Isolate explicit flush from startup recovery.
        const h = begin(); const pulled = h.flush(); await settle();
        expect(f.rpc).not.toHaveBeenCalled();
        loaded.resolve(createEmptyCloudCache()); await pulled;
        expect(f.visibleTasks).toEqual(['new-task']);
        await settle();
        expect(f.visibleTasks).toEqual(['new-task']);
    });
    it('stopping during cache initialization discards late callbacks', async () => {
        const loaded = deferred<CloudCache>(); f.load.mockReturnValueOnce(loaded.promise);
        const h = begin(); f.realtime.get(platform)!(); h.stop();
        loaded.resolve(createEmptyCloudCache()); await settle();
        expect(f.rpc).not.toHaveBeenCalled();
    });
    it('a saved cursor alone cannot skip missing rows on a fresh handle', async () => {
        f.data.set(cloudCursorKey('owner-a'), '80');
        const h = begin(); await settle();
        expect(f.rpc.mock.calls[0]?.[1].p_after_version).toBe(0);
        await h.flush();
        expect(f.rpc.mock.calls.at(-1)?.[1].p_after_version).toBe(8);
    });
    it('cache read failure can recover from a full pull instead of trusting the saved cursor', async () => {
        f.data.set(cloudCursorKey('owner-a'), '80'); f.load.mockRejectedValueOnce(new Error('temporary read failure'));
        begin(); await settle();
        expect(f.rpc.mock.calls[0]?.[1].p_after_version).toBe(0);
    });
});
