// @vitest-environment node
/** Real backend + production controller/RPC/Edge/pull/cache code.
 * Network faults and disk restart are simulated; this is not device UI/staging QA.
 */
import { once } from 'node:events';
import { createConnection, createServer, type Socket } from 'node:net';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createClient, RealtimeClient, type SupabaseClient } from '@supabase/supabase-js';
import { notifyLogin, notifyTokenRefreshed, registerAuthLifecycleHooks, resetAuthLifecycleHooks } from '@life-quest/core/authLifecycle';
import { createAccountBoundOutboxRpcClient, createCloudOutboxController } from '@life-quest/core/cloudOutboxController';
import { createEdgeFunctionInvoker } from '@life-quest/core/edgeFunctions';
import { CloudPullAuthError, cloudCursorKey, createAccountBoundCloudPullFetcher, createCloudPullRunner, createRealtimeReconnectHandler } from '@life-quest/core/cloudPull';
import { applyPullBatchToCache, buildCanonicalGameSnapshot, buildCanonicalHabitSnapshot, buildCanonicalTaskSnapshot,
    buildStatsLogSnapshot, extractSyncedSettings, loadCloudCache, persistCloudCache } from '@life-quest/core/cloudCache';
import { getTodayJst } from '@life-quest/core/dates';
import { assertLocalSyncEnvironment, syncEnvironmentKeys } from '../../scripts/run-sync-quality.mjs';

const env = process.env;
const enabled = syncEnvironmentKeys.every((key) => Boolean(env[key]));
const api = env.SUPABASE_URL ?? '';
const anon = env.SUPABASE_ANON_KEY ?? '';
const options = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };
const storage = () => {
    const map = new Map<string, string>();
    return { getItem: (key: string) => map.get(key) ?? null,
        setItem: (key: string, value: string) => { map.set(key, value); },
        removeItem: (key: string) => { map.delete(key); } };
};
type Storage = ReturnType<typeof storage>;
type User = { id: string; session: { access_token: string; refresh_token: string } };

// Only the receiving client's WebSocket uses this proxy. Auth and RPC go directly to the local API.
async function createRealtimeProxy() {
    const upstream = new URL(api);
    const host = upstream.hostname.replace(/^\[|\]$/g, '');
    const port = Number(upstream.port || (upstream.protocol === 'https:' ? 443 : 80));
    const peers = new Map<Socket, Socket>();
    let available = true;
    const server = createServer((client) => {
        if (!available) {
            client.destroy();
            return;
        }
        const remote = createConnection({ host, port });
        peers.set(client, remote);
        const disconnect = () => {
            peers.delete(client);
            client.destroy();
            remote.destroy();
        };
        client.on('error', disconnect);
        remote.on('error', disconnect);
        client.once('close', disconnect);
        remote.once('close', disconnect);
        client.pipe(remote).pipe(client);
    });
    server.listen(0, host);
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Local Realtime proxy did not open a TCP port');
    const drop = () => {
        available = false;
        for (const [client, remote] of peers) {
            client.destroy();
            remote.destroy();
        }
    };
    // Keep the original authority's hostname for WSS certificate validation.
    const websocket = new URL('/realtime/v1', upstream);
    websocket.protocol = upstream.protocol === 'https:' ? 'wss:' : 'ws:';
    websocket.port = String(address.port);
    return {
        url: websocket.href,
        drop,
        resume: () => { available = true; },
        close: async () => {
            drop();
            await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
        },
    };
}

async function createDevice(user: User, disk: Storage = storage(), initiallyOffline = false) {
    const network = {
        offline: false, loseNextCompletionResponse: false, lost: 0, completionKeys: [] as string[],
        rejectSyncCredentials: false, taskWriteKeys: [] as unknown[],
    };
    const transport: typeof fetch = async (input, init) => {
        if (network.offline) throw new TypeError('simulated offline');
        const url = input instanceof Request ? input.url : String(input);
        const completion = url.endsWith('/functions/v1/complete_task');
        if (completion) network.completionKeys.push(JSON.parse(String(init?.body)).idempotencyKey);
        const taskWrite = url.endsWith('/rest/v1/rpc/upsert_task');
        if (taskWrite) network.taskWriteKeys.push(JSON.parse(String(init?.body)).p_key);
        if (network.rejectSyncCredentials && (taskWrite || url.endsWith('/rest/v1/rpc/pull_sync_batch'))) {
            return Response.json({ code: 'PGRST301', message: 'simulated expired credentials' }, { status: 401 });
        }
        const response = await fetch(input, init);
        if (completion && response.ok && network.loseNextCompletionResponse) {
            network.loseNextCompletionResponse = false;
            network.lost += 1;
            await response.arrayBuffer(); // Server committed; only delivery of the response is lost.
            throw new TypeError('simulated lost response after commit');
        }
        return response;
    };
    const client = createClient(api, anon, { ...options, global: { fetch: transport } });
    // Independent SDK instances, but reuse this fixture's in-memory credentials.
    // Do not spend another password-signin rate-limit slot on each simulated restart.
    const signedIn = await client.auth.setSession(user.session);
    if (signedIn.error) throw new Error('Test device could not restore its session');
    network.offline = initiallyOffline;
    const session = async () => {
        const { data, error } = await client.auth.getSession();
        if (error) throw new Error('Test device session unavailable');
        return data.session ? { accessToken: data.session.access_token, userId: data.session.user.id } : null;
    };
    const edge = createEdgeFunctionInvoker({ functionsUrl: env.SUPABASE_FUNCTIONS_URL!, anonKey: anon,
        getSession: session, refreshSession: async () => {
            const { data, error } = await client.auth.refreshSession();
            return !error && data.session ? { accessToken: data.session.access_token, userId: data.session.user.id } : null;
        }, fetchFn: transport });
    const controller = createCloudOutboxController({ storage: disk,
        getRpcClient: (scope) => createAccountBoundOutboxRpcClient({
            getSession: async () => ({ session: await session() }),
            call: async (name, params, token) => {
                const { error, status } = await client.rpc(name, params).setHeader('Authorization', `Bearer ${token}`);
                return { error, status };
            },
        }, scope), getEdgeInvoker: () => edge });
    const unregister = controller.registerHooks();
    let active = true;
    let cache = await loadCloudCache(disk, user.id);
    const afterVersions: number[] = [];
    const pull = createCloudPullRunner({ isActive: () => active,
        fetchBatch: createAccountBoundCloudPullFetcher({
            expectedUserId: user.id,
            isActive: () => active,
            getSession: session,
            call: async (cursor, limit, token) => {
                afterVersions.push(cursor);
                const { data, error, status } = await client.rpc('pull_sync_batch', {
                    p_after_version: cursor, p_max_versions: limit,
                }).setHeader('Authorization', `Bearer ${token}`);
                if (status === 401) throw new CloudPullAuthError('request');
                if (error) throw new Error('Test device pull failed');
                return data;
            },
        }),
        applyBatch: async (batch) => {
            cache = applyPullBatchToCache(cache, batch);
            await persistCloudCache(disk, user.id, cache, () => active);
        },
        readCursor: async () => Number(disk.getItem(cloudCursorKey(user.id)) ?? 0),
        writeCursor: async (cursor) => { disk.setItem(cloudCursorKey(user.id), String(cursor)); },
    });
    return { client, controller, network, disk, pull, afterVersions,
        tasks: () => buildCanonicalTaskSnapshot(cache).tasks,
        habits: () => buildCanonicalHabitSnapshot(cache),
        game: () => buildCanonicalGameSnapshot(cache),
        stats: () => buildStatsLogSnapshot(cache), settings: () => extractSyncedSettings(cache, user.id),
        close: async () => {
            active = false;
            const outbox = controller.getActiveOutbox();
            unregister();
            await outbox?.stop();
            client.auth.stopAutoRefresh();
        },
    };
}

describe.skipIf(!enabled)('同期復帰：実送信アダプタとローカルDB/Edge', () => {
    let admin: SupabaseClient;
    let user: User;
    let devices: Awaited<ReturnType<typeof createDevice>>[] = [];
    let createdUserId: string | null = null;
    beforeAll(() => { assertLocalSyncEnvironment(env); admin = createClient(api, env.SUPABASE_SERVICE_ROLE_KEY!, options); });
    beforeEach(async () => {
        resetAuthLifecycleHooks(); devices = []; createdUserId = null;
        const email = `sync-recovery-${crypto.randomUUID()}@example.com`;
        const password = 'local-test-password-123';
        const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
        if (error || !data.user) throw new Error('Test account creation failed');
        createdUserId = data.user.id;
        const login = createClient(api, anon, options);
        const { data: auth, error: authError } = await login.auth.signInWithPassword({ email, password });
        login.auth.stopAutoRefresh();
        if (authError || !auth.session) throw new Error('Test fixture sign in failed');
        user = { id: data.user.id, session: { access_token: auth.session.access_token, refresh_token: auth.session.refresh_token } };
    }, 30000);
    afterEach(async () => {
        await Promise.all(devices.map((device) => device.close()));
        resetAuthLifecycleHooks();
        // Only the disposable user created by this test; no DB reset/truncate.
        if (createdUserId) {
            const { error } = await admin.auth.admin.deleteUser(createdUserId);
            if (error) throw new Error('Disposable test account cleanup failed');
        }
    });
    async function device(disk?: Storage, offline = false) {
        const value = await createDevice(user, disk, offline); devices.push(value); return value;
    }
    async function start() { await notifyLogin(user.id); }
    async function converge(...values: Awaited<ReturnType<typeof createDevice>>[]) {
        for (const value of values) await value.pull.flush();
    }
    async function enqueue(value: Awaited<ReturnType<typeof createDevice>>, name: string, payload: Record<string, unknown>,
        tracking: { trackEntityId?: string; dependsOnEntityIds?: string[] } = {}) {
        expect(await value.controller.enqueue(name, payload, tracking)).toBe(true);
    }
    async function character() {
        const { data, error } = await admin.from('characters').select('total_xp,gacha_count').eq('user_id', user.id).single();
        expect(error).toBeNull(); return data!;
    }

    it('Realtimeの初回準備前と切断中に別クライアントで確定した編集を差分で受信する', async () => {
        const receiver = await device();
        const writer = await device();
        await start();
        const taskId = crypto.randomUUID();
        const write = async (name: string) => {
            const { data, error } = await writer.client.rpc('upsert_task', { p_id: taskId, p_name: name, p_key: crypto.randomUUID() });
            expect(error).toBeNull();
            const version = Number(data?.version);
            expect(Number.isSafeInteger(version)).toBe(true);
            return version;
        };

        await write('切断前');
        await receiver.pull.flush();
        const cursorKey = cloudCursorKey(user.id);
        const cursor = Number(receiver.disk.getItem(cursorKey));
        expect(cursor).toBeGreaterThan(0);
        expect(receiver.tasks()).toContainEqual(expect.objectContaining({ id: taskId, name: '切断前' }));
        const beforeReadyVersion = await write('購読準備前');

        const proxy = await createRealtimeProxy();
        const realtime = new RealtimeClient(proxy.url, { params: { apikey: anon }, reconnectAfterMs: () => 250 });
        let readyCount = 0;
        let interrupted = false;
        const receivedVersions: number[] = [];
        const recoveryReadyCounts: number[] = [];
        const recoveryPulls: Promise<void>[] = [];
        const reconnect = createRealtimeReconnectHandler(() => {
            recoveryReadyCounts.push(readyCount);
            // Start from the production outbox barrier before asking the shared pull runner.
            const pull = receiver.controller.drainAndWait().then(({ retryablePending }) => {
                if (retryablePending) throw new Error('Local Realtime fixture still has pending writes');
                return receiver.pull.flush();
            });
            recoveryPulls.push(pull);
            void pull.catch(() => undefined); // Collected and asserted below.
        }, () => receiver.afterVersions.length > 0);

        try {
            await realtime.setAuth(user.session.access_token);
            realtime.channel(`cloud-sync-${user.id}`)
                .on('system', {}, (payload) => {
                    if (payload.extension === 'postgres_changes' && payload.status === 'ok') readyCount += 1;
                    reconnect.onSystemStatus(payload);
                })
                .on<{ current_version: number }>('postgres_changes',
                    { event: 'UPDATE', schema: 'public', table: 'sync_versions', filter: `user_id=eq.${user.id}` },
                    ({ new: row }) => { receivedVersions.push(Number(row.current_version)); })
                .subscribe((status) => {
                    reconnect.onSubscriptionStatus(status);
                    if (status === 'CHANNEL_ERROR') interrupted = true;
                });
            await expect.poll(() => readyCount, { timeout: 15000 }).toBeGreaterThan(0);
            await expect.poll(() => recoveryPulls.length, { timeout: 15000 }).toBe(1);
            await recoveryPulls[0];
            expect(receiver.tasks()).toContainEqual(expect.objectContaining({ id: taskId, name: '購読準備前' }));
            expect(receiver.afterVersions).toEqual([0, cursor]);
            expect(Number(receiver.disk.getItem(cursorKey))).toBe(beforeReadyVersion);
            expect(recoveryReadyCounts).toEqual([1]);

            proxy.drop();
            await expect.poll(() => interrupted, { timeout: 10000 }).toBe(true);
            const previousReadyCount = readyCount;
            const missedVersion = await write('切断中');
            expect(receiver.tasks()).toContainEqual(expect.objectContaining({ id: taskId, name: '購読準備前' }));
            expect(receiver.afterVersions).toEqual([0, cursor]);
            expect(receivedVersions).not.toContain(missedVersion);

            proxy.resume();
            await expect.poll(() => recoveryPulls.length, { timeout: 15000 }).toBe(2);
            await recoveryPulls[1];
            expect(receiver.tasks()).toContainEqual(expect.objectContaining({ id: taskId, name: '切断中' }));
            expect(receiver.afterVersions).toEqual([0, cursor, beforeReadyVersion]);
            expect(Number(receiver.disk.getItem(cursorKey))).toBe(missedVersion);
            expect(recoveryReadyCounts).toEqual([1, previousReadyCount + 1]);
            // WAL processing may deliver an old version after rejoin, but row notifications
            // only record versions in this fixture and cannot trigger either recovery pull.

            const nextVersion = await write('復旧後');
            await expect.poll(() => receivedVersions, { timeout: 10000 }).toContain(nextVersion);
            expect(recoveryPulls).toHaveLength(2);
        } finally {
            await Promise.all([realtime.disconnect(), proxy.close(), Promise.allSettled(recoveryPulls)]);
        }
    }, 65000);

    it('Web→Mobile作成とMobile→Web編集が全タスク項目/サブタスクを維持して収束する', async () => {
        const web = await device(); const mobile = await device(); await start();
        web.network.offline = true;
        const id = crypto.randomUUID(); const child = crypto.randomUUID();
        await enqueue(web, 'upsert_task', { p_id: id, p_name: 'Webの作成', p_due_date: '2026-10-20',
            p_priority: 'high', p_recurrence: 'weekly', p_tags: ['仕事', 'web'] }, { trackEntityId: id });
        await enqueue(web, 'upsert_subtask', { p_id: child, p_task_id: id, p_name: '子タスク' }, { dependsOnEntityIds: [id] });
        await web.controller.getActiveOutbox()!.flush();
        expect(web.controller.getActiveOutbox()!.snapshot()).toHaveLength(2);
        web.network.offline = false; expect((await web.controller.retryPending()).retryablePending).toBe(false);
        await converge(web, mobile);
        expect(web.tasks()).toEqual(mobile.tasks());
        expect(mobile.tasks()[0]).toMatchObject({ id, name: 'Webの作成', dueDate: '2026-10-20', priority: 'high',
            recurrence: 'weekly', tags: ['仕事', 'web'], subtasks: [{ id: child, name: '子タスク' }] });

        mobile.network.offline = true;
        await enqueue(mobile, 'upsert_task', { p_id: id, p_name: 'Mobileで編集', p_due_date: '2026-10-21',
            p_priority: 'low', p_recurrence: 'daily', p_tags: ['mobile'] });
        await mobile.controller.getActiveOutbox()!.flush();
        mobile.network.offline = false; await mobile.controller.retryPending(); await converge(mobile, web);
        expect(web.tasks()).toEqual(mobile.tasks());
        expect(web.tasks()[0]).toMatchObject({ name: 'Mobileで編集', dueDate: '2026-10-21', priority: 'low',
            recurrence: 'daily', tags: ['mobile'], subtasks: [{ id: child }] });
    }, 30000);

    it('オフラインの習慣/メモ/休息日/設定を復帰後に反映し、逆方向の修正も収束する', async () => {
        const web = await device(); const mobile = await device(); await start();
        mobile.network.offline = true;
        const id = crypto.randomUUID(); const date = getTodayJst();
        await enqueue(mobile, 'upsert_habit', { p_id: id, p_name: '読書', p_category_id: 'growth' }, { trackEntityId: id });
        await enqueue(mobile, 'set_habit_log', { p_habit_id: id, p_date: date, p_completed: true, p_memo: '復帰前のメモ' }, { dependsOnEntityIds: [id] });
        await enqueue(mobile, 'set_rest_day', { p_date: date, p_active: true });
        await enqueue(mobile, 'upsert_user_settings', { p_settings: { themeMode: 'dark', motionMode: 'reduced',
            notificationsEnabled: false, habitReminderHour: 21 }, p_base_version: null });
        await mobile.controller.getActiveOutbox()!.flush(); expect(mobile.controller.getActiveOutbox()!.snapshot()).toHaveLength(4);
        mobile.network.offline = false; await mobile.controller.retryPending(); await converge(mobile, web);
        expect(web.habits()).toEqual(mobile.habits());
        expect(web.habits()).toMatchObject({ habits: [{ id, categoryId: 'growth' }], dailyRecords: [{ habitId: id, completed: true, memo: '復帰前のメモ' }],
            restDays: [{ date, isRest: true }] });
        expect(web.settings()).toEqual({ themeMode: 'dark', motionMode: 'reduced', notificationsEnabled: false, habitReminderHour: 21 });
        await enqueue(web, 'set_habit_log', { p_habit_id: id, p_date: date, p_completed: false, p_memo: 'Webで追記' });
        await web.controller.drainAndWait(); await converge(web, mobile);
        expect(web.habits()).toEqual(mobile.habits());
        expect(mobile.habits().dailyRecords[0]).toMatchObject({ completed: false, memo: 'Webで追記' });
    }, 30000);

    it('キャッシュ/カーソルと削除待ちキューを再起動相当で復元し、墓標を両側へ反映する', async () => {
        const web = await device(); const mobile = await device(); await start();
        const id = crypto.randomUUID();
        await enqueue(web, 'upsert_task', { p_id: id, p_name: '削除予定' }); await web.controller.drainAndWait();
        await converge(web, mobile);
        const savedCursor = Number(mobile.disk.getItem(cloudCursorKey(user.id)));
        expect(savedCursor).toBeGreaterThan(0);
        mobile.network.offline = true;
        await enqueue(mobile, 'delete_task', { p_id: id }); await mobile.controller.getActiveOutbox()!.flush();
        const pendingId = mobile.controller.getActiveOutbox()!.snapshot()[0].opId;
        await mobile.close(); devices = devices.filter((d) => d !== mobile);
        const restored = await device(mobile.disk, true); await start();
        expect(restored.tasks()).toEqual(web.tasks()); // No network pull or fixture reseeding.
        expect(restored.controller.getActiveOutbox()!.snapshot()[0].opId).toBe(pendingId);
        restored.network.offline = false; await restored.controller.retryPending(); await converge(restored, web);
        expect(restored.afterVersions[0]).toBe(savedCursor);
        expect(restored.tasks()).toEqual([]); expect(web.tasks()).toEqual([]);
        expect(restored.controller.getActiveOutbox()!.snapshot()).toEqual([]);
    }, 30000);

    it('SDKのトークン更新通知で認証待ちの再送と差分プルが復帰する', async () => {
        const recovering = await device();
        const peer = await device();
        await start();
        const baseline = crypto.randomUUID();
        await enqueue(peer, 'upsert_task', { p_id: baseline, p_name: '復帰前に取得済み' });
        await peer.controller.drainAndWait();
        await converge(recovering);
        const cursorKey = cloudCursorKey(user.id);
        const cursor = Number(recovering.disk.getItem(cursorKey));
        expect(cursor).toBeGreaterThan(0);

        const outgoing = crypto.randomUUID();
        const incoming = crypto.randomUUID();
        recovering.network.rejectSyncCredentials = true;
        await enqueue(recovering, 'upsert_task', { p_id: outgoing, p_name: '認証待ちの送信' });
        const outbox = recovering.controller.getActiveOutbox()!;
        await outbox.flush();
        const [blocked] = outbox.snapshot();
        expect(blocked).toMatchObject({ status: 'pending', failure: { kind: 'auth-required' } });
        await recovering.controller.retryPending();
        expect(recovering.network.taskWriteKeys).toEqual([blocked.opId]);

        await enqueue(peer, 'upsert_task', { p_id: incoming, p_name: '別端末からの変更' });
        await peer.controller.drainAndWait();
        await converge(peer);
        expect(peer.tasks().map((task) => task.id).sort()).toEqual([baseline, incoming].sort());
        await expect(recovering.pull.flush()).rejects.toThrow(CloudPullAuthError);
        expect(recovering.tasks().map((task) => task.id)).toEqual([baseline]);
        expect(Number(recovering.disk.getItem(cursorKey))).toBe(cursor);

        // The fixture connects the SDK event to the shared lifecycle and runs the
        // blocked pull after the production outbox hook. App listeners are tested separately.
        const unregisterPull = registerAuthLifecycleHooks({
            onTokenRefreshed: async () => { await recovering.pull.flush(); },
        });
        let recovery: Promise<void> | undefined;
        const { data: { subscription } } = recovering.client.auth.onAuthStateChange((event, session) => {
            if (event !== 'TOKEN_REFRESHED' || !session) return;
            recovering.network.rejectSyncCredentials = false;
            recovery = notifyTokenRefreshed(session.user.id);
        });
        try {
            const { data, error } = await recovering.client.auth.refreshSession();
            expect(error).toBeNull();
            expect(data.session?.user.id).toBe(user.id);
            expect(recovery).toBeDefined();
            await recovery;

            expect(outbox.snapshot()).toEqual([]);
            expect(recovering.network.taskWriteKeys).toEqual([blocked.opId, blocked.opId]);
            expect(recovering.afterVersions.slice(-2)).toEqual([cursor, cursor]);
            expect(Number(recovering.disk.getItem(cursorKey))).toBeGreaterThan(cursor);
            expect(recovering.tasks().map((task) => task.id).sort()).toEqual([baseline, incoming, outgoing].sort());
            await converge(peer);
            expect(peer.tasks()).toEqual(recovering.tasks());
        } finally {
            subscription.unsubscribe();
            unregisterPull();
        }
    }, 30000);

    it('サーバー確定後の応答喪失→復元再送でも同じopIdでXP/回数/宝箱/統計を重複させない', async () => {
        const web = await device(); const mobile = await device(); await start();
        // Reach an actual chest boundary via real task operations, not a seeded balance.
        for (let index = 0; index < 4; index++) {
            const previous = crypto.randomUUID();
            await enqueue(web, 'upsert_task', { p_id: previous, p_name: `宝箱の前提${index}` });
            await web.controller.drainAndWait();
            await enqueue(web, 'complete_task', { taskId: previous });
            await web.controller.drainAndWait();
        }
        expect(Number((await character()).gacha_count)).toBe(4);
        const id = crypto.randomUUID();
        await enqueue(web, 'upsert_task', { p_id: id, p_name: '応答喪失', p_priority: 'high' }); await web.controller.drainAndWait();
        mobile.network.loseNextCompletionResponse = true;
        await enqueue(mobile, 'complete_task', { taskId: id }); await mobile.controller.getActiveOutbox()!.flush();
        expect(mobile.network.lost).toBe(1);
        const opId = mobile.controller.getActiveOutbox()!.snapshot()[0].opId;
        expect(mobile.network.completionKeys).toEqual([opId]);
        await converge(web);
        const first = await character(); expect(Number(first.total_xp)).toBeGreaterThan(0); expect(Number(first.gacha_count)).toBe(5);
        const stats = web.stats(); const game = web.game();
        expect(game?.chestQueue).toHaveLength(1);
        expect(game?.chestQueue[0]).toMatchObject({ isStarterCharacter: true, opened: false });
        await mobile.close(); devices = devices.filter((d) => d !== mobile);
        const restored = await device(mobile.disk); await start(); await restored.controller.retryPending();
        expect(restored.controller.getActiveOutbox()!.snapshot()).toEqual([]);
        expect(restored.network.completionKeys.length).toBeGreaterThanOrEqual(1);
        expect(new Set(restored.network.completionKeys)).toEqual(new Set([opId]));
        await converge(restored, web);
        expect(await character()).toEqual(first);
        expect(restored.stats()).toEqual(stats); expect(web.stats()).toEqual(stats);
        expect(restored.game()).toEqual(game); expect(web.game()).toEqual(game);
        expect(web.tasks().find((task) => task.id === id)).toMatchObject({ completed: true }); expect(web.tasks()).toEqual(restored.tasks());
        const { count, error } = await admin.from('reward_transactions').select('*', { count: 'exact', head: true })
            .eq('user_id', user.id).eq('kind', 'task_complete').eq('source_id', id);
        expect(error).toBeNull(); expect(count).toBe(1);
    }, 30000);
});
