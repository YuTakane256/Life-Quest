import { lazy, Suspense, useEffect } from 'react';
import { BrowserRouter, Routes, Route, Navigate, useNavigate, useLocation } from 'react-router-dom';
import { HelpCircle } from 'lucide-react';
import { BattleStartProvider } from './components/battle/BattleStartProvider';
import { BattleResultProvider } from './components/battle/BattleResultProvider';
import { ChestOperationsProvider } from './components/character/ChestOperationsProvider';
import { InventoryOperationsProvider } from './components/character/InventoryOperationsProvider';
import { BottomNav } from './components/layout/BottomNav';
import { SnackbarProvider } from './components/ui/SnackbarProvider';
import { LevelUpOverlay } from './components/ui/LevelUpOverlay';
import { LoginBonusOverlay } from './components/ui/LoginBonusOverlay';
import { ChestOpeningOverlay } from './components/ui/ChestOpeningOverlay';
import { CompletionRewardNotice } from './components/ui/CompletionRewardNotice';
import { ThemeController } from './components/ui/ThemeController';
import { ErrorBoundary } from './components/ui/ErrorBoundary';
import { useLoginBonusStore } from './stores/useLoginBonusStore';
import { useNotificationStore } from './stores/useNotificationStore';
import { cancelNotificationChecks, resolveHabitReminderHour, runNotificationChecks } from './utils/notifications';
import { NOTIFICATION_CONFIG } from './config/gameConfig';
import './App.css';

const TasksPage = lazy(() => import('./pages/TasksPage').then((module) => ({ default: module.TasksPage })));
const HabitsPage = lazy(() => import('./pages/HabitsPage').then((module) => ({ default: module.HabitsPage })));
const CharacterPage = lazy(() => import('./pages/CharacterPage').then((module) => ({ default: module.CharacterPage })));
const InventoryPage = lazy(() => import('./pages/CharacterPage').then((module) => ({ default: module.InventoryPage })));
const MapBattlePage = lazy(() => import('./pages/MapBattlePage').then((module) => ({ default: module.MapBattlePage })));
const StatsPage = lazy(() => import('./pages/StatsPage').then((module) => ({ default: module.StatsPage })));
const SettingsPage = lazy(() => import('./pages/SettingsPage').then((module) => ({ default: module.SettingsPage })));
const HelpPage = lazy(() => import('./pages/HelpPage').then((module) => ({ default: module.HelpPage })));
const NotFoundPage = lazy(() => import('./pages/NotFoundPage').then((module) => ({ default: module.NotFoundPage })));

function RouteLoading() {
    return (
        <div
            role="status"
            aria-live="polite"
            className="min-h-[50dvh] flex items-center justify-center px-5"
            style={{ color: 'var(--color-text-secondary)' }}
        >
            <span className="text-sm font-medium">画面を読み込んでいます...</span>
        </div>
    );
}

/** 各画面の右下に表示する使い方ボタン。ヘルプ導線がある画面では非表示。 */
function HelpFloatingButton() {
    const navigate = useNavigate();
    const location = useLocation();
    if (location.pathname === '/help' || location.pathname === '/settings' || location.pathname === '/tasks') return null;
    return (
        <button
            onClick={() => navigate('/help')}
            className="app-floating-button fixed right-4 z-40 w-11 h-11 rounded-full flex items-center justify-center transition-all hover:scale-110"
            style={{
                bottom: 'calc(64px + env(safe-area-inset-bottom, 0px) + 12px)',
                backgroundColor: 'var(--color-bg-card)',
                color: 'var(--color-accent-primary)',
                border: '1px solid var(--color-border-default)',
                boxShadow: '0 4px 12px rgba(0,0,0,0.3)',
            }}
            aria-label="使い方"
            title="使い方"
        >
            <HelpCircle size={20} />
        </button>
    );
}

function App() {
    // アプリ起動時にデイリーログインボーナスの判定を行う
    useEffect(() => {
        useLoginBonusStore.getState().checkDailyLogin();
    }, []);

    // 起動時、一定間隔、通知ONでのリマインダー時刻変更時に通知条件をチェックする。
    useEffect(() => {
        let disposed = false;
        const check = () => { if (!disposed) void runNotificationChecks(); };
        const unsubscribe = useNotificationStore.subscribe((state, previous) => {
            if (state.enabled && previous.enabled
                && resolveHabitReminderHour(state.habitReminderHour) !== resolveHabitReminderHour(previous.habitReminderHour)) {
                queueMicrotask(check);
            }
        });
        check();
        const intervalId = window.setInterval(check, NOTIFICATION_CONFIG.CHECK_INTERVAL_MS);
        return () => {
            disposed = true;
            window.clearInterval(intervalId);
            unsubscribe();
            cancelNotificationChecks();
        };
    }, []);

    return (
        <ErrorBoundary>
            <BrowserRouter>
                <SnackbarProvider>
                    <InventoryOperationsProvider>
                        <ChestOperationsProvider>
                            <BattleResultProvider>
                                <BattleStartProvider>
                                    <ThemeController />
                                    <div className="app-shell flex flex-col relative">
                                        <main tabIndex={-1} className="app-main flex-1 focus:outline-none">
                                            <Suspense fallback={<RouteLoading />}>
                                                <Routes>
                                                    <Route path="/" element={<Navigate to="/tasks" replace />} />
                                                    <Route path="/tasks" element={<TasksPage />} />
                                                    <Route path="/habits" element={<HabitsPage />} />
                                                    <Route path="/character" element={<CharacterPage />} />
                                                    <Route path="/character/inventory" element={<InventoryPage />} />
                                                    <Route path="/map" element={<MapBattlePage />} />
                                                    <Route path="/stats" element={<StatsPage />} />
                                                    <Route path="/settings" element={<SettingsPage />} />
                                                    <Route path="/help" element={<HelpPage />} />
                                                    <Route path="*" element={<NotFoundPage />} />
                                                </Routes>
                                            </Suspense>
                                        </main>
                                        <HelpFloatingButton />
                                        <BottomNav />
                                        <LevelUpOverlay />
                                        <LoginBonusOverlay />
                                        <ChestOpeningOverlay />
                                        <CompletionRewardNotice />
                                    </div>
                                </BattleStartProvider>
                            </BattleResultProvider>
                        </ChestOperationsProvider>
                    </InventoryOperationsProvider>
                </SnackbarProvider>
            </BrowserRouter>
        </ErrorBoundary>
    );
}

export default App;
