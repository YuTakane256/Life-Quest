/**
 * pull_sync_batch を消化するクライアント側の共有ロジック（ADR-008、#511）。
 *
 * - `has_more == false` になるまで繰り返し呼び、各バッチ適用後に
 *   カーソルを `next_cursor` にのみ前進させる（テーブル別の独立消化はしない）
 * - カーソルの保存はストレージ注入（user_id別namespace、ADR-009）
 * - 同時実行はコアレスされ、実行中の再要求は完了後にもう1周する
 */

export interface PullBatch {
    next_cursor: number;
    has_more: boolean;
    [table: string]: unknown;
}

function assertCloudCursor(value: unknown): asserts value is number {
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
        throw new Error('cloud pull cursor invalid');
    }
}

/** Validate only pagination controls; table contents remain unknown and are handled by the cache. */
function inspectPullEnvelope(value: unknown, afterVersion: number): { batch: PullBatch; nextCursor: number; hasMore: boolean } {
    let nextCursor: unknown;
    let hasMore: unknown;
    try {
        if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error();
        const next = Object.getOwnPropertyDescriptor(value, 'next_cursor');
        const more = Object.getOwnPropertyDescriptor(value, 'has_more');
        if (!next || !more || !Object.prototype.hasOwnProperty.call(next, 'value')
            || !Object.prototype.hasOwnProperty.call(more, 'value')) throw new Error();
        nextCursor = next.value;
        hasMore = more.value;
    } catch {
        throw new Error('cloud pull response invalid');
    }
    if (typeof nextCursor !== 'number' || !Number.isSafeInteger(nextCursor) || nextCursor < afterVersion
        || typeof hasMore !== 'boolean' || (hasMore && nextCursor === afterVersion)) {
        throw new Error('cloud pull response invalid');
    }
    return { batch: value as PullBatch, nextCursor, hasMore };
}

/** Fixed, non-sensitive signal for a pull that must wait for authentication. */
export class CloudPullAuthError extends Error {
    constructor(reason: 'account' | 'request') {
        super(reason === 'account' ? 'cloud pull account changed' : 'cloud pull authentication required');
        this.name = 'CloudPullAuthError';
    }
}

/** Sanitized failure from the receive request itself, eligible for a queued retry. */
export class CloudPullRequestError extends Error {
    constructor() {
        super('cloud pull request failed');
        this.name = 'CloudPullRequestError';
    }
}

export interface CloudPullSession {
    userId: string;
    accessToken: string;
}

export interface AccountBoundCloudPullDeps {
    expectedUserId: string;
    isActive: () => boolean;
    getSession: () => Promise<CloudPullSession | null>;
    call: (afterVersion: number, maxVersions: number, accessToken: string) => Promise<unknown>;
}

/** Bind each request to its owning account, even before auth lifecycle notifications arrive. */
export function createAccountBoundCloudPullFetcher(deps: AccountBoundCloudPullDeps): CloudPullDeps['fetchBatch'] {
    const assertActive = (): void => {
        if (!deps.isActive()) throw new Error('cloud pull session inactive');
    };
    const readOwnerSession = async (): Promise<CloudPullSession> => {
        assertActive();
        let session: CloudPullSession | null;
        try {
            session = await deps.getSession();
        } catch {
            assertActive();
            throw new Error('cloud pull authentication unavailable');
        }
        assertActive();
        if (!session || !session.accessToken || session.userId !== deps.expectedUserId) {
            throw new CloudPullAuthError('account');
        }
        return session;
    };
    return async (afterVersion, maxVersions) => {
        assertActive();
        assertCloudCursor(afterVersion);
        let { accessToken } = await readOwnerSession();
        for (let attempt = 0; ; attempt += 1) {
            assertActive();
            let batch: unknown;
            try {
                // Bind Authorization before the SDK can switch its default session.
                batch = await deps.call(afterVersion, maxVersions, accessToken);
            } catch (error) {
                assertActive();
                if (error instanceof CloudPullAuthError) {
                    const current = await readOwnerSession();
                    if (current.accessToken === accessToken) throw error;
                    // A refresh completed while this page was in flight. Retry it
                    // once with the replacement credential for the same owner.
                    if (attempt === 0) {
                        accessToken = current.accessToken;
                        continue;
                    }
                    // eslint-disable-next-line preserve-caught-error -- Keep authentication diagnostics out of the public error.
                    throw new Error('cloud pull request failed');
                }
                throw new CloudPullRequestError();
            }
            assertActive();
            // A same-owner token refresh is valid; a different owner must never seed this cache.
            await readOwnerSession();
            assertActive();
            return inspectPullEnvelope(batch, afterVersion).batch;
        }
    };
}

export interface CloudPullDeps {
    /** pull_sync_batch(after_version, max_versions) の呼び出し */
    fetchBatch: (afterVersion: number, maxVersions: number) => Promise<PullBatch>;
    /** バッチをストアへ適用する（テーブルごとの行配列を受ける） */
    applyBatch: (batch: PullBatch) => void | Promise<void>;
    /** カーソルの読み書き（user_id別namespaceキーに対して） */
    readCursor: () => Promise<number>;
    writeCursor: (cursor: number) => Promise<void>;
    /** False once the owning session stops/is superseded. Late results are discarded. */
    isActive?: () => boolean;
    maxVersionsPerBatch?: number;
}

export interface CloudPullRunner {
    /** 差分プルを1周（has_moreが尽きるまで）実行する。多重要求はコアレスされる。 */
    requestPull: () => void;
    /** 実行中のプルが終わるまで待つ（テスト・明示フラッシュ用） */
    flush: () => Promise<void>;
}

export function createCloudPullRunner(deps: CloudPullDeps): CloudPullRunner {
    const maxVersions = deps.maxVersionsPerBatch ?? 200;
    const isActive = deps.isActive ?? (() => true);
    let running: Promise<void> | null = null;
    let dirty = false;

    const pullLoop = async (): Promise<void> => {
        if (!isActive()) return;
        let cursor = await deps.readCursor();
        if (!isActive()) return;
        assertCloudCursor(cursor);
        while (isActive()) {
            let batch: unknown;
            try {
                batch = await deps.fetchBatch(cursor, maxVersions);
            } catch (error) {
                if (!isActive()) return;
                throw error;
            }
            if (!isActive()) return;
            const checked = inspectPullEnvelope(batch, cursor);
            await deps.applyBatch(checked.batch);
            if (!isActive()) return;
            // カーソルは「実際に返って適用したバッチのnext_cursor」にのみ前進させる
            //（ADR-005: 独立クエリでの前進は取りこぼしの温床になるため禁止）
            if (checked.nextCursor > cursor) {
                cursor = checked.nextCursor;
                await deps.writeCursor(cursor);
            }
            if (!checked.hasMore) break;
        }
    };

    const run = (): Promise<void> => {
        if (!isActive()) return Promise.resolve();
        if (running) {
            dirty = true;
            return running;
        }
        running = (async () => {
            try {
                let retriedAfterFailure = false;
                do {
                    dirty = false;
                    try {
                        await pullLoop();
                        retriedAfterFailure = false;
                    } catch (error) {
                        // A newer trigger can arrive before the stale request fails.
                        if (!dirty || !isActive() || retriedAfterFailure || !(error instanceof CloudPullRequestError)) throw error;
                        retriedAfterFailure = true;
                    }
                } while (dirty && isActive());
            } finally {
                running = null;
            }
        })();
        return running;
    };

    return {
        requestPull: () => { void run(); },
        flush: () => run(),
    };
}

/** Reconcile missed changes after an interruption or a pull that started before initial readiness. */
export function createRealtimeReconnectHandler(recover: () => void, hasStartedPull: () => boolean) {
    let interrupted = false;
    let readyOnce = false;

    return {
        onSubscriptionStatus(status: string): void {
            if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
                interrupted = true;
            }
        },
        onSystemStatus(payload: { extension: string; status: string }): void {
            if (payload.extension !== 'postgres_changes') return;
            if (payload.status === 'error' || payload.status === 'timeout') {
                interrupted = true;
                return;
            }
            if (payload.status !== 'ok') return;
            // A request made before the first readiness signal may have missed a later commit.
            const needsCatchUp = interrupted || (!readyOnce && hasStartedPull());
            interrupted = false;
            readyOnce = true;
            if (needsCatchUp) recover();
        },
    };
}

export interface InsurancePullScheduler {
    /** 定期タイマーを開始する（既に開始済みなら何もしない） */
    start: () => void;
    /** 定期タイマーを停止する（バックグラウンド移行時など） */
    stop: () => void;
    /** トリガ発火（起動・フォアグラウンド復帰・再接続・定期）。短時間の重複は1回にまとめる */
    trigger: (reason: string) => void;
}

export interface InsurancePullOptions {
    requestPull: () => void;
    /** 定期間隔（既定5分） */
    intervalMs?: number;
    /** この時間内の重複トリガは無視する（既定3秒） */
    debounceMs?: number;
    now?: () => number;
    setIntervalFn?: (handler: () => void, ms: number) => unknown;
    clearIntervalFn?: (handle: unknown) => void;
}

/**
 * 保険プルの発火管理（#504、レビュー指摘#10）。
 * Realtime通知だけに依存せず、起動・フォアグラウンド復帰・再接続・定期の
 * 4トリガでプルを起動する。トリガの購読（イベント登録）はプラットフォーム側が行い、
 * ここはデバウンスと定期タイマーだけを持つ。
 */
export function createInsurancePullScheduler(options: InsurancePullOptions): InsurancePullScheduler {
    const intervalMs = options.intervalMs ?? 5 * 60_000;
    const debounceMs = options.debounceMs ?? 3_000;
    const now = options.now ?? (() => Date.now());
    const setIntervalFn = options.setIntervalFn ?? ((handler, ms) => setInterval(handler, ms));
    const clearIntervalFn = options.clearIntervalFn ?? ((handle) => clearInterval(handle as ReturnType<typeof setInterval>));

    let timer: unknown = null;
    let lastFiredAt = -Infinity;

    const trigger = (): void => {
        const at = now();
        if (at - lastFiredAt < debounceMs) return;
        lastFiredAt = at;
        options.requestPull();
    };

    return {
        start: () => {
            if (timer !== null) return;
            timer = setIntervalFn(trigger, intervalMs);
        },
        stop: () => {
            if (timer === null) return;
            clearIntervalFn(timer);
            timer = null;
        },
        trigger,
    };
}

/** user_id別namespaceのキー（ADR-009） */
export function cloudCursorKey(userId: string): string {
    return `life-quest:cloud:${userId}:cursor:v1`;
}

export function cloudOutboxKey(userId: string): string {
    return `life-quest:cloud:${userId}:outbox:v1`;
}
