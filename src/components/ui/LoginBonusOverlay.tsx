import { useCallback, useEffect, useRef, useState } from 'react';
import { Gift, Flame, X } from 'lucide-react';
import { useLoginBonusStore } from '../../stores/useLoginBonusStore';
import { useRewardEventTimers } from '../../hooks/useRewardEventTimers';
import { isFrontRewardDialog, keepRewardDialogFocus, useRewardDialogEscape, useRewardDialogFocusReturn } from './rewardDialogKeyboard';

const getPendingBonus = () => useLoginBonusStore.getState().pendingBonus;

export function LoginBonusOverlay() {
    const pendingBonus = useLoginBonusStore((s) => s.pendingBonus);
    const clearPendingBonus = useLoginBonusStore((s) => s.clearPendingBonus);
    const claimMessage = useLoginBonusStore((s) => s.claimMessage);
    const claimStatus = useLoginBonusStore((s) => s.claimStatus);
    const retryDailyLogin = useLoginBonusStore((s) => s.retryDailyLogin);
    const [visible, setVisible] = useState(false);
    const { schedule, isCurrent, active } = useRewardEventTimers(pendingBonus, getPendingBonus);
    const dialog = useRef<HTMLDivElement>(null);
    const open = Boolean(pendingBonus && visible && active);

    const handleDismiss = useCallback(() => {
        if (!isCurrent()) return;
        setVisible(false);
        schedule(clearPendingBonus, 300);
    }, [clearPendingBonus, schedule, isCurrent]);

    useRewardDialogEscape('login-bonus', open, handleDismiss);
    useRewardDialogFocusReturn(dialog, open);

    useEffect(() => {
        if (pendingBonus) setVisible(true);
    }, [pendingBonus]);

    const retryable = claimStatus === 'retryable-error' || claimStatus === 'unavailable' || claimStatus === 'rejected';
    const banner = claimMessage ? (
        <div
            role="status"
            className="fixed left-4 right-4 z-[295] flex items-center justify-between gap-3 rounded-lg border px-3 py-2 text-sm"
            style={{
                bottom: 'calc(64px + env(safe-area-inset-bottom, 0px) + 12px)',
                backgroundColor: 'var(--color-bg-card)',
                borderColor: 'var(--color-border-default)',
                color: 'var(--color-text-secondary)',
            }}
        >
            <span>{claimMessage}</span>
            {retryable && (
                <button
                    type="button"
                    onClick={() => void retryDailyLogin()}
                    className="shrink-0 rounded-md px-2 py-1 text-xs font-bold"
                    style={{ color: 'var(--color-accent-primary)' }}
                >
                    再試行
                </button>
            )}
        </div>
    ) : null;

    if (!pendingBonus || !open) return banner;

    const titleId = 'login-bonus-overlay-title';

    const rewardRowClass = 'flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 rounded-xl px-[12px] py-[10px] [overflow-wrap:anywhere]';

    return (
        <>
            {banner}
            <div
                className="fixed inset-0 z-[290] flex h-dvh w-dvw items-center justify-center px-[16px] animate-levelup-overlay"
                style={{
                    backgroundColor: 'rgba(0, 0, 0, 0.7)',
                    paddingTop: 'max(16px, env(safe-area-inset-top))',
                    paddingBottom: 'max(16px, env(safe-area-inset-bottom))',
                }}
                onClick={handleDismiss}
            >
                <div
                    ref={dialog}
                    data-reward-dialog="login-bonus"
                    role="dialog"
                    aria-modal="true"
                    aria-labelledby={titleId}
                    className="flex max-h-full w-full max-w-sm flex-col overflow-hidden rounded-3xl text-center"
                    style={{
                        backgroundColor: 'var(--color-bg-card)',
                        border: '2px solid var(--color-accent-gold)',
                        boxShadow: '0 0 60px rgba(245, 158, 11, 0.4)',
                    }}
                    onClick={(event) => event.stopPropagation()}
                    onKeyDown={(event) => { if (isFrontRewardDialog(dialog.current)) keepRewardDialogFocus(event); }}
                >
                    <div className="flex shrink-0 justify-end px-[12px] pt-[12px]">
                        <button
                            type="button"
                            onClick={handleDismiss}
                            className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg opacity-60 transition-opacity hover:opacity-100"
                            style={{ color: 'var(--color-text-muted)' }}
                            aria-label="閉じる"
                        >
                            <X size={18} />
                        </button>
                    </div>

                    <div
                        key={pendingBonus.date}
                        data-reward-focus
                        role="region"
                        aria-label="ログイン報酬"
                        tabIndex={0}
                        className="min-h-0 overflow-y-auto overscroll-contain px-[16px] pb-[8px] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--color-accent-gold)] sm:px-8"
                    >
                        <div className="mb-3 flex justify-center">
                            <Gift size={40} style={{ color: 'var(--color-accent-gold)' }} />
                        </div>

                        <h2
                            id={titleId}
                            className="mb-2 text-3xl font-black [overflow-wrap:anywhere]"
                            style={{ color: 'var(--color-accent-gold)', letterSpacing: '0.04em' }}
                        >
                            ログインボーナス
                        </h2>

                        <div
                            className="mb-5 flex items-center justify-center gap-1.5"
                            style={{ color: 'var(--color-text-secondary)' }}
                        >
                            <Flame size={18} className="shrink-0" style={{ color: 'var(--color-priority-high)' }} />
                            <span className="min-w-0 [overflow-wrap:anywhere]">
                                連続ログイン
                                <span className="mx-1 font-bold" style={{ color: 'var(--color-accent-gold)' }}>
                                    {pendingBonus.streak}
                                </span>
                                日目
                            </span>
                        </div>

                        <div className="flex flex-col gap-2">
                            <div className={rewardRowClass} style={{ backgroundColor: 'var(--color-bg-secondary)' }}>
                                <span className="text-sm" style={{ color: 'var(--color-text-secondary)' }}>
                                    ⭐ 経験値
                                </span>
                                <span className="text-base font-bold" style={{ color: 'var(--color-accent-emerald)' }}>
                                    +{pendingBonus.xp} XP
                                </span>
                            </div>

                            {pendingBonus.chestLabel && (
                                <div className={rewardRowClass} style={{ backgroundColor: 'var(--color-bg-secondary)' }}>
                                    <span className="text-sm" style={{ color: 'var(--color-text-secondary)' }}>
                                        🎁 特別報酬
                                    </span>
                                    <span className="min-w-0 text-sm font-bold" style={{ color: 'var(--color-accent-gold)' }}>
                                        {pendingBonus.chestLabel}
                                    </span>
                                </div>
                            )}
                        </div>
                    </div>

                    <div className="shrink-0 px-[16px] pb-[16px] pt-[8px] sm:px-8">
                        <button
                            type="button"
                            onClick={handleDismiss}
                            aria-label="ログインボーナスを閉じる"
                            className="min-h-[44px] w-full rounded-xl px-[12px] py-[8px] text-sm"
                            style={{ color: 'var(--color-text-secondary)', backgroundColor: 'var(--color-bg-secondary)' }}
                        >
                            タップして閉じる
                        </button>
                    </div>
                </div>
            </div>
        </>
    );
}
