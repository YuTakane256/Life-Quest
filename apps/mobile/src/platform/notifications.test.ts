/**
 * Mobile通知チェックのテスト。「見た目だけのトグル」への退行防止として、
 * トグルON+許可済みのときに実際にexpo-notificationsへ通知が渡ることを検証する。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@react-native-async-storage/async-storage', () => ({
    default: {
        getItem: vi.fn(async () => null),
        setItem: vi.fn(async () => undefined),
        removeItem: vi.fn(async () => undefined),
    },
}));

vi.mock('expo-secure-store', () => ({ getItemAsync: vi.fn() }));

const appStateListeners = vi.hoisted(() => new Set<(state: string) => void>());
vi.mock('react-native', () => ({
    AppState: {
        currentState: 'active',
        addEventListener: vi.fn((_event: string, listener: (state: string) => void) => {
            appStateListeners.add(listener);
            return { remove: () => appStateListeners.delete(listener) };
        }),
    },
}));

interface MockNotificationRequest {
    identifier: string;
    content: { title: string; body: string };
    trigger: null;
}

const { scheduleNotificationAsync, getPermissionsAsync, requestPermissionsAsync } = vi.hoisted(() => ({
    scheduleNotificationAsync: vi.fn(async (_request: MockNotificationRequest) => 'id'),
    getPermissionsAsync: vi.fn(async () => ({ granted: true, canAskAgain: true })),
    requestPermissionsAsync: vi.fn(async () => ({ granted: true, canAskAgain: true })),
}));

vi.mock('expo-notifications', () => ({
    setNotificationHandler: vi.fn(),
    getPermissionsAsync,
    requestPermissionsAsync,
    scheduleNotificationAsync,
}));

// 時刻依存を固定する（JST 2026-07-13 21時 = 既定リマインダー20時以降）
vi.mock('../utils/date', () => ({
    getTodayJst: () => '2026-07-13',
    getJstHour: () => 21,
}));

import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import { AppState } from 'react-native';
import {
    beginMobileCloudSessionCheck,
    checkMobileCloudSessionOwner,
    finishMobileCloudSessionCheck,
    MOBILE_CLOUD_DISPLAY_OWNER_KEY,
} from './cloudSessionRecovery';
import { notifyLogin, resetAuthLifecycleHooks } from '@life-quest/core/authLifecycle';
import type { Task } from '@life-quest/core/tasks';
import { ensureNotificationPermission, registerNotificationChecks, runMobileNotificationChecks } from './notifications';
import { getSecureSessionStorageState, retrySecureSessionStorage, secureStoreSessionAdapter } from './secureSessionStorage';
import { useMobileSettingsStore } from '../stores/useMobileSettingsStore';
import { useMobileTaskStore } from '../stores/useMobileTaskStore';
import { useMobileHabitStore } from '../stores/useMobileHabitStore';

function makeTask(id: string, overrides: Partial<Task> = {}): Task {
    return {
        id,
        name: `タスク${id}`,
        dueDate: null,
        priority: 'medium',
        tags: [],
        subtasks: [],
        recurrence: 'none',
        completed: false,
        completedAt: null,
        createdAt: '2026-07-01T00:00:00.000Z',
        ...overrides,
    };
}

describe('runMobileNotificationChecks', () => {
    let unregister: (() => void) | undefined;

    beforeEach(() => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-07-13T12:00:00.000Z'));
        vi.clearAllMocks();
        vi.mocked(AsyncStorage.getItem).mockResolvedValue(null);
        finishMobileCloudSessionCheck();
        useMobileSettingsStore.setState({
            hasHydrated: true,
            notificationsEnabled: true,
            habitReminderHour: 20,
            notifiedTaskIds: [],
            lastHabitReminderDate: null,
        });
        useMobileTaskStore.setState({ tasks: [], pendingCompletions: [], hasHydrated: true });
        useMobileHabitStore.setState({ habits: [], records: [], restDays: [], hasHydrated: true });
    });

    afterEach(() => {
        unregister?.();
        unregister = undefined;
        resetAuthLifecycleHooks();
        AppState.currentState = 'active';
        vi.useRealTimers();
    });

    it.each([
        ['設定', useMobileSettingsStore],
        ['タスク', useMobileTaskStore],
        ['習慣', useMobileHabitStore],
    ] as const)('%sの復元が最後でも起動時のチェックを行う', async (_name, store) => {
        store.getState().setHasHydrated(false);
        useMobileTaskStore.setState({ tasks: [makeTask('due', { dueDate: '2026-07-13' })] });
        unregister = registerNotificationChecks();
        await vi.advanceTimersByTimeAsync(0);
        expect(getPermissionsAsync).not.toHaveBeenCalled();

        store.getState().setHasHydrated(true);
        await vi.advanceTimersByTimeAsync(0);
        expect(scheduleNotificationAsync).toHaveBeenCalledTimes(1);
        expect(useMobileSettingsStore.getState().notifiedTaskIds).toEqual(['due']);
    });

    it('通知をONにしたら前景復帰や定期チェックを待たずに送信する', async () => {
        useMobileSettingsStore.setState({ notificationsEnabled: false });
        useMobileTaskStore.setState({ tasks: [makeTask('due', { dueDate: '2026-07-13' })] });
        unregister = registerNotificationChecks();
        await vi.advanceTimersByTimeAsync(0);
        expect(getPermissionsAsync).not.toHaveBeenCalled();

        useMobileSettingsStore.getState().setNotificationsEnabled(true);
        await vi.advanceTimersByTimeAsync(0);
        expect(scheduleNotificationAsync).toHaveBeenCalledTimes(1);
        expect(requestPermissionsAsync).not.toHaveBeenCalled();

        useMobileSettingsStore.setState({ notificationsEnabled: true });
        useMobileTaskStore.setState({ tasks: [makeTask('another', { dueDate: '2026-07-13' })] });
        await vi.advanceTimersByTimeAsync(0);
        expect(getPermissionsAsync).toHaveBeenCalledTimes(1);
        expect(scheduleNotificationAsync).toHaveBeenCalledTimes(1);
    });

    it('通知ONのまま時刻を変更すると当日分をすぐに判定し、重複送信しない', async () => {
        useMobileSettingsStore.setState({ habitReminderHour: 22 });
        useMobileHabitStore.setState({
            habits: [{ id: 'h1', name: '運動', categoryId: 'health', createdAt: '2026-07-01T00:00:00.000Z' }],
        });
        unregister = registerNotificationChecks();
        await vi.advanceTimersByTimeAsync(0);
        expect(scheduleNotificationAsync).not.toHaveBeenCalled();

        useMobileSettingsStore.getState().setHabitReminderHour(20);
        await vi.advanceTimersByTimeAsync(0);
        expect(scheduleNotificationAsync).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
            identifier: 'habit-reminder-2026-07-13',
        }));
        expect(useMobileSettingsStore.getState().lastHabitReminderDate).toBe('2026-07-13');

        useMobileSettingsStore.getState().setHabitReminderHour(12);
        await vi.advanceTimersByTimeAsync(0);
        expect(scheduleNotificationAsync).toHaveBeenCalledTimes(1);
        expect(requestPermissionsAsync).not.toHaveBeenCalled();
    });

    it('習慣通知のOS応答待ちに時刻を変えたら、最新時刻で再判定して送信済みの結果を使う', async () => {
        let completeDelivery!: (identifier: string) => void;
        scheduleNotificationAsync.mockReturnValueOnce(new Promise((resolve) => { completeDelivery = resolve; }));
        useMobileHabitStore.setState({
            habits: [{ id: 'h1', name: '運動', categoryId: 'health', createdAt: '2026-07-01T00:00:00.000Z' }],
        });
        unregister = registerNotificationChecks();
        await vi.advanceTimersByTimeAsync(0);
        expect(scheduleNotificationAsync).toHaveBeenCalledTimes(1);

        useMobileSettingsStore.getState().setHabitReminderHour(12);
        await vi.advanceTimersByTimeAsync(0);
        expect(useMobileSettingsStore.getState().lastHabitReminderDate).toBeNull();

        completeDelivery('habit-reminder-2026-07-13');
        await vi.advanceTimersByTimeAsync(0);
        expect(scheduleNotificationAsync).toHaveBeenCalledTimes(1);
        expect(useMobileSettingsStore.getState().lastHabitReminderDate).toBe('2026-07-13');
    });

    it.each([
        { completeHabit: false },
        { completeHabit: true },
    ])('時刻の先送り後に当日の習慣通知を再送しない（追加達成 $completeHabit ）', async ({ completeHabit }) => {
        let completeDelivery!: (identifier: string) => void;
        scheduleNotificationAsync.mockReturnValueOnce(new Promise((resolve) => { completeDelivery = resolve; }));
        useMobileHabitStore.setState({
            habits: [
                { id: 'h1', name: '運動', categoryId: 'health', createdAt: '2026-07-01T00:00:00.000Z' },
                { id: 'h2', name: '読書', categoryId: 'learning', createdAt: '2026-07-01T00:00:00.000Z' },
            ],
        });
        unregister = registerNotificationChecks();
        await vi.advanceTimersByTimeAsync(0);
        expect(scheduleNotificationAsync).toHaveBeenCalledTimes(1);

        useMobileSettingsStore.getState().setHabitReminderHour(22);
        completeDelivery('habit-reminder-2026-07-13');
        await vi.advanceTimersByTimeAsync(0);
        expect(useMobileSettingsStore.getState().lastHabitReminderDate).toBeNull();

        if (completeHabit) {
            useMobileHabitStore.setState({
                records: [{ habitId: 'h1', date: '2026-07-13', completed: true, memo: '' }],
            });
        }
        useMobileSettingsStore.getState().setHabitReminderHour(20);
        await vi.advanceTimersByTimeAsync(0);
        expect(scheduleNotificationAsync).toHaveBeenCalledTimes(1);
        expect(useMobileSettingsStore.getState().lastHabitReminderDate).toBe('2026-07-13');
    });

    it('OS応答待ちにタスク名が変わったら古い通知で記録せず、次の確認では新しい文面で送る', async () => {
        let completeDelivery!: (identifier: string) => void;
        scheduleNotificationAsync.mockReturnValueOnce(new Promise((resolve) => { completeDelivery = resolve; }));
        useMobileTaskStore.setState({ tasks: [makeTask('due', { dueDate: '2026-07-13' })] });
        const pending = runMobileNotificationChecks();
        await vi.advanceTimersByTimeAsync(0);
        expect(scheduleNotificationAsync).toHaveBeenCalledTimes(1);

        useMobileTaskStore.setState({ tasks: [makeTask('due', { dueDate: '2026-07-13', name: '更新後のタスク' })] });
        completeDelivery('task-deadline-due');
        await pending;
        expect(useMobileSettingsStore.getState().notifiedTaskIds).toEqual([]);

        await runMobileNotificationChecks();
        expect(scheduleNotificationAsync).toHaveBeenCalledTimes(2);
        expect(scheduleNotificationAsync).toHaveBeenLastCalledWith(expect.objectContaining({
            identifier: 'task-deadline-due',
            content: expect.objectContaining({ body: '「更新後のタスク」の期限が近づいています' }),
        }));
        expect(useMobileSettingsStore.getState().notifiedTaskIds).toEqual(['due']);
    });

    it('セッション保存領域の復帰を待ってから通知する', async () => {
        vi.mocked(SecureStore.getItemAsync).mockRejectedValueOnce(new Error('保存領域のロック')).mockResolvedValueOnce(null);
        const read = secureStoreSessionAdapter.getItem('test-notifications');
        await vi.advanceTimersByTimeAsync(0);
        expect(getSecureSessionStorageState()).toBe('blocked');
        useMobileTaskStore.setState({ tasks: [makeTask('due', { dueDate: '2026-07-13' })] });
        unregister = registerNotificationChecks();
        await vi.advanceTimersByTimeAsync(0);
        try {
            expect(getPermissionsAsync).not.toHaveBeenCalled();
            expect(scheduleNotificationAsync).not.toHaveBeenCalled();
        } finally {
            retrySecureSessionStorage();
            await read;
        }
        await vi.advanceTimersByTimeAsync(0);
        expect(scheduleNotificationAsync).toHaveBeenCalledTimes(1);
    });

    it('通知のOS応答を待っている間にOFF→ONにしても同じ内容を再送しない', async () => {
        let completeDelivery!: (identifier: string) => void;
        scheduleNotificationAsync.mockReturnValueOnce(new Promise((resolve) => { completeDelivery = resolve; }));
        useMobileTaskStore.setState({ tasks: [makeTask('due', { dueDate: '2026-07-13' })] });
        unregister = registerNotificationChecks();
        await vi.advanceTimersByTimeAsync(0);
        expect(scheduleNotificationAsync).toHaveBeenCalledTimes(1);

        let resolvePermissions!: (value: { granted: boolean; canAskAgain: boolean }) => void;
        getPermissionsAsync.mockReturnValueOnce(new Promise((resolve) => { resolvePermissions = resolve; }));
        useMobileSettingsStore.getState().setNotificationsEnabled(false);
        useMobileSettingsStore.getState().setNotificationsEnabled(true);
        await vi.advanceTimersByTimeAsync(0);
        expect(getPermissionsAsync).toHaveBeenCalledTimes(2);
        completeDelivery('task-deadline-due');
        await vi.advanceTimersByTimeAsync(0);
        expect(useMobileSettingsStore.getState().notifiedTaskIds).toEqual([]);

        resolvePermissions({ granted: true, canAskAgain: true });
        await vi.advanceTimersByTimeAsync(0);
        expect(scheduleNotificationAsync).toHaveBeenCalledTimes(1);
        expect(useMobileSettingsStore.getState().notifiedTaskIds).toEqual(['due']);
    });

    it.each(['再有効化前', '前景復帰前'])('%sに届いたOSの成功応答を利用して通知を再送しない', async (timing) => {
        let completeDelivery!: (identifier: string) => void;
        scheduleNotificationAsync.mockReturnValueOnce(new Promise((resolve) => { completeDelivery = resolve; }));
        useMobileTaskStore.setState({ tasks: [makeTask('due', { dueDate: '2026-07-13' })] });
        unregister = registerNotificationChecks();
        await vi.advanceTimersByTimeAsync(0);

        useMobileSettingsStore.getState().setNotificationsEnabled(false);
        if (timing === '前景復帰前') {
            AppState.currentState = 'background';
            appStateListeners.forEach((listener) => listener('background'));
            useMobileSettingsStore.getState().setNotificationsEnabled(true);
        }
        completeDelivery('task-deadline-due');
        await vi.advanceTimersByTimeAsync(0);
        expect(scheduleNotificationAsync).toHaveBeenCalledTimes(1);
        expect(useMobileSettingsStore.getState().notifiedTaskIds).toEqual([]);

        if (timing === '再有効化前') {
            useMobileSettingsStore.getState().setNotificationsEnabled(true);
        } else {
            AppState.currentState = 'active';
            appStateListeners.forEach((listener) => listener('active'));
        }
        await vi.advanceTimersByTimeAsync(0);
        expect(scheduleNotificationAsync).toHaveBeenCalledTimes(1);
        expect(useMobileSettingsStore.getState().notifiedTaskIds).toEqual(['due']);
    });

    it('別アカウントのOS送信待ちを、新しいアカウントの通知済みに使わない', async () => {
        await notifyLogin('first');
        let completeDelivery!: (identifier: string) => void;
        scheduleNotificationAsync.mockReturnValueOnce(new Promise((resolve) => { completeDelivery = resolve; }));
        useMobileTaskStore.setState({ tasks: [makeTask('due', { dueDate: '2026-07-13' })] });
        const firstCheck = runMobileNotificationChecks();
        await vi.advanceTimersByTimeAsync(0);
        expect(scheduleNotificationAsync).toHaveBeenCalledTimes(1);

        beginMobileCloudSessionCheck();
        await notifyLogin('second');
        finishMobileCloudSessionCheck();
        await runMobileNotificationChecks();
        expect(scheduleNotificationAsync).toHaveBeenCalledTimes(2);

        completeDelivery('task-deadline-due');
        await firstCheck;
        expect(useMobileSettingsStore.getState().notifiedTaskIds).toEqual(['due']);
    });

    it('バックグラウンドで復元されても通知を送信しない', async () => {
        AppState.currentState = 'background';
        useMobileTaskStore.setState({ hasHydrated: false, tasks: [makeTask('due', { dueDate: '2026-07-13' })] });
        unregister = registerNotificationChecks();
        useMobileTaskStore.getState().setHasHydrated(true);
        await vi.advanceTimersByTimeAsync(0);
        expect(getPermissionsAsync).not.toHaveBeenCalled();
        expect(scheduleNotificationAsync).not.toHaveBeenCalled();
    });

    it('保存タスクは所有者確認中・別アカウントでは通知せず、本人の確認後に通知する', async () => {
        beginMobileCloudSessionCheck();
        vi.mocked(AsyncStorage.getItem).mockImplementation(async (key) => key === MOBILE_CLOUD_DISPLAY_OWNER_KEY ? 'owner' : null);
        useMobileTaskStore.setState({ hasHydrated: false, tasks: [makeTask('due', { dueDate: '2026-07-13' })] });
        unregister = registerNotificationChecks();
        useMobileTaskStore.getState().setHasHydrated(true);
        await vi.advanceTimersByTimeAsync(0);
        expect(getPermissionsAsync).not.toHaveBeenCalled();
        expect(scheduleNotificationAsync).not.toHaveBeenCalled();

        expect(await checkMobileCloudSessionOwner('other')).toBe(false);
        await runMobileNotificationChecks();
        expect(getPermissionsAsync).not.toHaveBeenCalled();
        expect(scheduleNotificationAsync).not.toHaveBeenCalled();

        beginMobileCloudSessionCheck();
        expect(await checkMobileCloudSessionOwner('owner')).toBe(true);
        finishMobileCloudSessionCheck();
        await vi.advanceTimersByTimeAsync(0);
        expect(scheduleNotificationAsync).toHaveBeenCalledTimes(1);
        expect(useMobileSettingsStore.getState().notifiedTaskIds).toEqual(['due']);
    });

    it('許可確認が進行中に所有者確認が再開すると、古い許可結果は通知に使わない', async () => {
        let resolvePermissions!: (value: { granted: boolean; canAskAgain: boolean }) => void;
        getPermissionsAsync.mockReturnValueOnce(new Promise((resolve) => { resolvePermissions = resolve; }));
        useMobileTaskStore.setState({ tasks: [makeTask('old', { dueDate: '2026-07-13' })] });
        const first = runMobileNotificationChecks();
        await vi.advanceTimersByTimeAsync(0);
        expect(getPermissionsAsync).toHaveBeenCalledTimes(1);
        beginMobileCloudSessionCheck();
        finishMobileCloudSessionCheck();

        resolvePermissions({ granted: true, canAskAgain: true });
        await first;
        expect(scheduleNotificationAsync).not.toHaveBeenCalled();
        expect(useMobileSettingsStore.getState().notifiedTaskIds).toEqual([]);
    });

    it('復元完了直後に登録を解除すると、予約されたチェックは走らない', async () => {
        useMobileTaskStore.setState({ hasHydrated: false, tasks: [makeTask('due', { dueDate: '2026-07-13' })] });
        const stop = registerNotificationChecks();
        useMobileTaskStore.setState({ hasHydrated: true });
        stop();
        await vi.advanceTimersByTimeAsync(0);
        expect(getPermissionsAsync).not.toHaveBeenCalled();
        expect(scheduleNotificationAsync).not.toHaveBeenCalled();
    });

    it('トグルOFFなら何も通知しない', async () => {
        useMobileSettingsStore.setState({ notificationsEnabled: false });
        useMobileTaskStore.setState({ tasks: [makeTask('t1', { dueDate: '2026-07-13' })] });
        await runMobileNotificationChecks();
        expect(scheduleNotificationAsync).not.toHaveBeenCalled();
    });

    it('許可が無ければ何も通知しない', async () => {
        getPermissionsAsync.mockResolvedValueOnce({ granted: false, canAskAgain: true });
        useMobileTaskStore.setState({ tasks: [makeTask('t1', { dueDate: '2026-07-13' })] });
        await runMobileNotificationChecks();
        expect(scheduleNotificationAsync).not.toHaveBeenCalled();
    });

    it('期限が近いタスクをWebと同一文言で通知し、既通知として記録する（再実行で二重通知しない）', async () => {
        useMobileTaskStore.setState({
            tasks: [
                makeTask('due', { dueDate: '2026-07-13' }),
                makeTask('far', { dueDate: '2026-08-01' }),
            ],
        });

        await runMobileNotificationChecks();

        const taskCalls = scheduleNotificationAsync.mock.calls
            .map(([request]) => request as { identifier: string; content: { title: string; body: string } })
            .filter((request) => request.identifier.startsWith('task-deadline-'));
        expect(taskCalls).toHaveLength(1);
        expect(taskCalls[0]).toMatchObject({
            identifier: 'task-deadline-due',
            content: {
                title: 'タスクの期限が近づいています',
                body: '「タスクdue」の期限が近づいています',
            },
        });
        expect(useMobileSettingsStore.getState().notifiedTaskIds).toContain('due');

        scheduleNotificationAsync.mockClear();
        await runMobileNotificationChecks();
        expect(scheduleNotificationAsync.mock.calls.filter(
            ([request]) => (request as { identifier: string }).identifier.startsWith('task-deadline-'),
        )).toHaveLength(0);
    });

    it('リマインダー時刻以降・未完了の習慣があれば件数入りで通知し、本日分を記録する', async () => {
        useMobileHabitStore.setState({
            habits: [
                { id: 'h1', name: '運動', categoryId: 'health', createdAt: '2026-07-01T00:00:00.000Z' },
                { id: 'h2', name: '読書', categoryId: 'learning', createdAt: '2026-07-01T00:00:00.000Z' },
            ],
            records: [{ habitId: 'h1', date: '2026-07-13', completed: true, memo: '' }],
            restDays: [],
        });

        await runMobileNotificationChecks();

        const habitCall = scheduleNotificationAsync.mock.calls
            .map(([request]) => request as { identifier: string; content: { body: string } })
            .find((request) => request.identifier === 'habit-reminder-2026-07-13');
        expect(habitCall?.content.body).toBe('未完了の習慣が1件あります。寝る前に済ませましょう！');
        expect(useMobileSettingsStore.getState().lastHabitReminderDate).toBe('2026-07-13');
    });

    it('全習慣が完了済みなら習慣リマインダーは送らない', async () => {
        useMobileHabitStore.setState({
            habits: [{ id: 'h1', name: '運動', categoryId: 'health', createdAt: '2026-07-01T00:00:00.000Z' }],
            records: [{ habitId: 'h1', date: '2026-07-13', completed: true, memo: '' }],
            restDays: [],
        });
        await runMobileNotificationChecks();
        expect(scheduleNotificationAsync).not.toHaveBeenCalled();
        expect(useMobileSettingsStore.getState().lastHabitReminderDate).toBeNull();
    });

    it('通知の表示に失敗した場合は既通知として記録せず、次回に再試行できる', async () => {
        scheduleNotificationAsync.mockRejectedValueOnce(new Error('boom'));
        useMobileTaskStore.setState({ tasks: [makeTask('due', { dueDate: '2026-07-13' })] });
        await runMobileNotificationChecks();
        expect(useMobileSettingsStore.getState().notifiedTaskIds).not.toContain('due');
    });
});

describe('ensureNotificationPermission', () => {
    beforeEach(() => {
        vi.resetAllMocks();
        getPermissionsAsync.mockResolvedValue({ granted: true, canAskAgain: true });
    });

    it('許可状態の取得中に画面寿命を失ったらOSの許可要求を始めない', async () => {
        let resolve!: (value: { granted: boolean; canAskAgain: boolean }) => void;
        getPermissionsAsync.mockReturnValueOnce(new Promise((yes) => { resolve = yes; }));
        let active = true; const pending = ensureNotificationPermission(() => active); active = false;
        resolve({ granted: false, canAskAgain: true }); expect(await pending).toBe(false); expect(requestPermissionsAsync).not.toHaveBeenCalled();
    });

    it('既に許可済みなら再要求しない', async () => {
        getPermissionsAsync.mockResolvedValueOnce({ granted: true, canAskAgain: true });
        expect(await ensureNotificationPermission()).toBe(true);
        expect(requestPermissionsAsync).not.toHaveBeenCalled();
    });

    it('未確定なら要求し、拒否されたらfalse', async () => {
        getPermissionsAsync.mockResolvedValueOnce({ granted: false, canAskAgain: true });
        requestPermissionsAsync.mockResolvedValueOnce({ granted: false, canAskAgain: false });
        expect(await ensureNotificationPermission()).toBe(false);
    });

    it('再要求できない拒否状態ではダイアログを出さずfalse', async () => {
        getPermissionsAsync.mockResolvedValueOnce({ granted: false, canAskAgain: false });
        expect(await ensureNotificationPermission()).toBe(false);
        expect(requestPermissionsAsync).not.toHaveBeenCalled();
    });
});
