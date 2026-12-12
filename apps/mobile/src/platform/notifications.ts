/**
 * Mobile通知（expo-notifications）。
 *
 * 「いつ・何を通知するか」の判定と文言は @life-quest/core/notifications の
 * 共有ルールを使い、Webと同一セマンティクス（アプリがフォアグラウンドの間に
 * 条件をチェックして発火。バックグラウンド配信は行わない）を保つ。
 * 定時のバックグラウンド通知は「全習慣達成済みでも固定文言が届く」虚偽通知に
 * なるため意図的に採用していない。
 *
 * expo-notifications / react-native をimportするため、既存の慣例に従い
 * platform配下に分離している（ストア・coreはこのモジュールに依存しない）。
 */
import { AppState, type AppStateStatus } from 'react-native';
import * as Notifications from 'expo-notifications';
import {
    buildHabitReminderNotification,
    buildTaskDeadlineNotification,
    NOTIFICATION_CONFIG,
    selectDueSoonTasks,
    shouldSendHabitReminder,
    type NotificationContent,
} from '@life-quest/core/notifications';
import { areAllHabitsComplete, isRestDayOn } from '@life-quest/core/habits';
import { getJstHour, getTodayJst } from '../utils/date';
import { useMobileHabitStore } from '../stores/useMobileHabitStore';
import { useMobileSettingsStore } from '../stores/useMobileSettingsStore';
import { useMobileTaskStore } from '../stores/useMobileTaskStore';
import { captureTaskEdit } from '@life-quest/core/tasks';
import { createNotificationCheckGate } from '@life-quest/core/notificationCheckScope';
import { captureAuthSessionGuard, waitForAuthLifecycleSettled } from '@life-quest/core/authLifecycle';
import { getMobileCloudRecoveryState, subscribeMobileCloudRecovery } from './cloudSessionRecovery';
import { getSecureSessionStorageState, subscribeSecureSessionStorage } from './secureSessionStorage';

const checks = createNotificationCheckGate();

interface PendingNotificationDelivery {
    isCurrentSession: () => boolean;
    result: Promise<boolean>;
}
const pendingDeliveries = new Map<string, PendingNotificationDelivery>();

/** フォアグラウンドでも通知バナーを表示する（既定は非表示）。起動時に一度呼ぶ。 */
export function configureNotificationHandler(): void {
    Notifications.setNotificationHandler({
        handleNotification: async () => ({
            shouldShowBanner: true,
            shouldShowList: true,
            shouldPlaySound: false,
            shouldSetBadge: false,
        }),
    });
}

/** 通知許可を確認し、未確定なら要求する。granted なら true。 */
export async function ensureNotificationPermission(isCurrent: () => boolean = () => true): Promise<boolean> {
    try {
        if (!isCurrent()) return false;
        const current = await Notifications.getPermissionsAsync();
        if (!isCurrent()) return false;
        if (current.granted) return true;
        if (!current.canAskAgain) return false;
        const requested = await Notifications.requestPermissionsAsync();
        return isCurrent() && requested.granted;
    } catch {
        return false;
    }
}

async function hasNotificationPermission(): Promise<boolean> {
    try {
        return (await Notifications.getPermissionsAsync()).granted;
    } catch {
        return false;
    }
}

async function scheduleNotification(content: NotificationContent): Promise<boolean> {
    try {
        await Notifications.scheduleNotificationAsync({
            identifier: content.tag, // 同一タグは上書きされ、重複表示を防ぐ
            content: { title: content.title, body: content.body },
            trigger: null, // 即時表示
        });
        return true;
    } catch {
        // 失敗時は既通知マークを付けず、次回チェックで再試行させる
        return false;
    }
}

async function presentNotification(
    content: NotificationContent, pendingAtTrigger: ReadonlyMap<string, PendingNotificationDelivery>,
): Promise<boolean> {
    const key = JSON.stringify([content.tag, content.title, content.body]);
    const existing = pendingDeliveries.get(key) ?? pendingAtTrigger.get(key);
    if (existing?.isCurrentSession()) return existing.result;

    const delivery = {
        isCurrentSession: captureAuthSessionGuard(),
        result: scheduleNotification(content),
    };
    pendingDeliveries.set(key, delivery);
    try {
        return await delivery.result;
    } finally {
        if (pendingDeliveries.get(key) === delivery) pendingDeliveries.delete(key);
    }
}

/** 指定日に未完了の習慣の件数を返す（Web countIncompleteHabits と同一計算）。 */
function countIncompleteHabits(date: string): number {
    const { habits, records } = useMobileHabitStore.getState();
    return habits.filter(
        (habit) => !records.some((r) => r.habitId === habit.id && r.date === date && r.completed)
    ).length;
}

function isMobileNotificationReady(): boolean {
    const settings = useMobileSettingsStore.getState();
    return settings.notificationsEnabled && settings.hasHydrated
        && useMobileTaskStore.getState().hasHydrated && useMobileHabitStore.getState().hasHydrated
        && getMobileCloudRecoveryState() === 'ready' && getSecureSessionStorageState() === 'ready';
}

function subscribeNotificationReadiness(onChange: () => void): () => void {
    const unsubscribeSettings = useMobileSettingsStore.subscribe((state, previous) => {
        if (state.hasHydrated !== previous.hasHydrated || state.notificationsEnabled !== previous.notificationsEnabled) {
            onChange();
        }
    });
    const unsubscribeTasks = useMobileTaskStore.subscribe((state, previous) => {
        if (state.hasHydrated !== previous.hasHydrated) onChange();
    });
    const unsubscribeHabits = useMobileHabitStore.subscribe((state, previous) => {
        if (state.hasHydrated !== previous.hasHydrated) onChange();
    });
    const unsubscribeOwner = subscribeMobileCloudRecovery(onChange);
    const unsubscribeStorage = subscribeSecureSessionStorage(onChange);

    return () => {
        unsubscribeSettings();
        unsubscribeTasks();
        unsubscribeHabits();
        unsubscribeOwner();
        unsubscribeStorage();
    };
}

/** 通知すべき条件をチェックして、該当すれば通知を出す。 */
export async function runMobileNotificationChecks(
    pendingAtTrigger: ReadonlyMap<string, PendingNotificationDelivery> = new Map(pendingDeliveries),
): Promise<void> {
    const check = checks.begin(
        () => isMobileNotificationReady() && AppState.currentState === 'active',
        (invalidate) => {
            const unsubscribe = subscribeNotificationReadiness(invalidate);
            const subscription = AppState.addEventListener('change', (state) => { if (state !== 'active') invalidate(); });
            return () => { unsubscribe(); subscription.remove(); };
        },
    );
    if (!check) return;

    try {
        await waitForAuthLifecycleSettled();
        if (!check.isCurrent()) return;
        const settings = useMobileSettingsStore.getState();
        if (!settings.notificationsEnabled) return;
        if (!(await hasNotificationPermission())) return;
        if (!check.isCurrent()) return;

        const tasks = useMobileTaskStore.getState().tasks;
        // 削除済みタスクのIDを通知履歴から掃除
        settings.pruneNotifiedTasks(tasks.map((task) => task.id));

        // ── タスク期限の通知（期限の24時間前以降、未完了、未通知のもの）──
        const dueSoonTasks = selectDueSoonTasks(tasks, {
            nowMs: Date.now(),
            notifiedTaskIds: useMobileSettingsStore.getState().notifiedTaskIds,
        });
        for (const task of dueSoonTasks) {
            const accepts = captureTaskEdit(task);
            const canSend = () => {
                const latest = useMobileTaskStore.getState().tasks.find((candidate) => candidate.id === task.id);
                return check.isCurrent() && accepts(latest) && latest !== undefined && selectDueSoonTasks([latest], {
                    nowMs: Date.now(), notifiedTaskIds: useMobileSettingsStore.getState().notifiedTaskIds,
                }).length > 0;
            };
            if (!check.isCurrent()) return;
            if (!canSend()) continue;
            const delivered = await presentNotification(buildTaskDeadlineNotification(task), pendingAtTrigger);
            if (delivered && canSend()) useMobileSettingsStore.getState().markTaskNotified(task.id);
        }

        // ── 習慣リマインダー（指定時刻以降、未完了の習慣がある、本日未通知）──
        const today = getTodayJst();
        const send = shouldSendHabitReminder({
            today,
            lastReminderDate: useMobileSettingsStore.getState().lastHabitReminderDate,
            currentHour: getJstHour(),
            reminderHour: useMobileSettingsStore.getState().habitReminderHour,
        });
        if (send) {
            const { habits, records, restDays } = useMobileHabitStore.getState();
            if (
                habits.length > 0 &&
                !isRestDayOn(restDays, today) &&
                !areAllHabitsComplete(habits, records, today)
            ) {
                const incompleteCount = countIncompleteHabits(today);
                const hour = useMobileSettingsStore.getState().habitReminderHour;
                const fingerprint = () => { const state = useMobileHabitStore.getState(); return JSON.stringify([state.habits, state.records, state.restDays]); };
                const original = fingerprint();
                const canSend = () => check.isCurrent() && getTodayJst() === today && fingerprint() === original
                    && useMobileSettingsStore.getState().habitReminderHour === hour
                    && shouldSendHabitReminder({ today, lastReminderDate: useMobileSettingsStore.getState().lastHabitReminderDate, currentHour: getJstHour(), reminderHour: hour });
                if (!canSend()) return;
                const delivered = await presentNotification(
                    buildHabitReminderNotification(incompleteCount, today), pendingAtTrigger,
                );
                if (delivered && canSend()) useMobileSettingsStore.getState().markHabitReminded(today);
            }
        }
    } finally {
        check.finish();
    }
}

/**
 * 通知チェックの定期実行を開始する。アプリ起動時に一度だけ呼ぶ。
 * 起動時、保存データの復元・利用者確認・通知ONが揃った時、前景復帰時、一定間隔でチェックする。
 * 戻り値で解除できる。
 */
export function registerNotificationChecks(): () => void {
    configureNotificationHandler();
    let stopped = false;
    const check = (pendingAtTrigger?: ReadonlyMap<string, PendingNotificationDelivery>): void => {
        if (!stopped) void runMobileNotificationChecks(pendingAtTrigger);
    };

    let ready = isMobileNotificationReady();
    const unsubscribeReadiness = subscribeNotificationReadiness(() => {
        const wasReady = ready;
        ready = isMobileNotificationReady();
        if (ready && !wasReady) {
            // 既存のOS送信は、次の許可確認中に完了しても同じセッションで共有する。
            const pendingAtTrigger = new Map(pendingDeliveries);
            // Zustandの購読通知が終わってから、新しいチェックの無効化リスナーを登録する。
            queueMicrotask(() => check(pendingAtTrigger));
        }
    });

    check();
    const interval = setInterval(check, NOTIFICATION_CONFIG.CHECK_INTERVAL_MS);
    const onChange = (state: AppStateStatus): void => {
        if (state === 'active') check();
    };
    const subscription = AppState.addEventListener('change', onChange);

    return () => {
        stopped = true;
        checks.cancel();
        clearInterval(interval);
        subscription.remove();
        unsubscribeReadiness();
    };
}
