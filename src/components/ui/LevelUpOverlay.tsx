import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Sparkles, X } from 'lucide-react';
import { useGameStore } from '../../stores/useGameStore';
import { useModalEscape } from '../../hooks/useModalEscape';
import { useRewardEventTimers } from '../../hooks/useRewardEventTimers';
import { keepRewardDialogFocus } from './rewardDialogKeyboard';

const getLevelUpEvent = () => useGameStore.getState().levelUpEvent;

const SPARKLE_COUNT = 28;
const SPARKLE_EMOJIS = ['✨', '⭐', '🌟', '💫', '⚡'];

interface Sparkle {
    id: number;
    emoji: string;
    left: number;
    top: number;
    dx: number;
    dy: number;
    delay: number;
    size: number;
}

function generateSparkles(): Sparkle[] {
    return Array.from({ length: SPARKLE_COUNT }, (_, i) => ({
        id: i,
        emoji: SPARKLE_EMOJIS[Math.floor(Math.random() * SPARKLE_EMOJIS.length)],
        left: Math.random() * 100,
        top: 50 + Math.random() * 30,
        dx: (Math.random() - 0.5) * 200,
        dy: -150 - Math.random() * 200,
        delay: Math.random() * 0.8,
        size: 16 + Math.random() * 20,
    }));
}

export function LevelUpOverlay() {
    const levelUpEvent = useGameStore((s) => s.levelUpEvent);
    const clearLevelUpEvent = useGameStore((s) => s.clearLevelUpEvent);
    const hasChestReveal = useGameStore((s) => s.pendingChestReveal !== null);
    const [visible, setVisible] = useState(false);
    const { schedule, isCurrent, active } = useRewardEventTimers(levelUpEvent, getLevelUpEvent);
    const dialog = useRef<HTMLDivElement>(null);
    const details = useRef<HTMLDivElement>(null);
    const cancelAutoDismiss = useRef<(() => void) | null>(null);
    const open = Boolean(levelUpEvent && visible && active);

    const sparkles = useMemo(() => (levelUpEvent ? generateSparkles() : []), [levelUpEvent]);
    const handleDismiss = useCallback(() => {
        if (!isCurrent()) return;
        setVisible(false);
        schedule(clearLevelUpEvent, 300);
    }, [clearLevelUpEvent, schedule, isCurrent]);

    const keepOpen = () => {
        if (isCurrent()) cancelAutoDismiss.current?.();
    };

    useModalEscape(open && !hasChestReveal, handleDismiss);

    useEffect(() => {
        if (levelUpEvent) setVisible(true);
    }, [levelUpEvent]);

    useEffect(() => {
        const region = details.current;
        if (!open || !region) return;
        const cancel = schedule(() => {
            if (region.scrollHeight <= region.clientHeight) handleDismiss();
        }, 4500);
        cancelAutoDismiss.current = cancel;
        return () => {
            cancel();
            cancelAutoDismiss.current = null;
        };
    }, [open, handleDismiss, schedule]);

    useLayoutEffect(() => {
        if (!open) return;
        const opener = document.activeElement;
        const currentDialog = dialog.current;
        return () => {
            const focused = document.activeElement;
            if (focused !== document.body && !currentDialog?.contains(focused)) return;
            const target = opener instanceof HTMLElement && opener !== document.body && opener.isConnected
                ? opener
                : document.querySelector<HTMLElement>('main[tabindex="-1"]');
            target?.focus({ preventScroll: true });
        };
    }, [open]);

    useLayoutEffect(() => {
        if (open && details.current) details.current.scrollTop = 0;
    }, [open, levelUpEvent]);

    useLayoutEffect(() => {
        if (open && !hasChestReveal) details.current?.focus({ preventScroll: true });
    }, [open, hasChestReveal, levelUpEvent]);

    if (!levelUpEvent || !open) return null;

    const titleId = 'level-up-overlay-title';

    return (
        <div
            className="fixed inset-0 z-[300] flex h-dvh w-dvw items-center justify-center px-[16px] animate-levelup-overlay"
            style={{
                backgroundColor: 'rgba(0, 0, 0, 0.7)',
                paddingTop: 'max(12px, env(safe-area-inset-top))',
                paddingBottom: 'max(12px, env(safe-area-inset-bottom))',
            }}
            onClick={handleDismiss}
        >
            {/* キラキラパーティクル */}
            <div className="absolute inset-0 overflow-hidden pointer-events-none" aria-hidden="true">
                {sparkles.map((s) => (
                    <div
                        key={s.id}
                        className="absolute animate-sparkle"
                        style={{
                            left: `${s.left}%`,
                            top: `${s.top}%`,
                            fontSize: `${s.size}px`,
                            animationDelay: `${s.delay}s`,
                            // CSS変数でアニメーション方向を制御
                            ['--dx' as string]: `${s.dx}px`,
                            ['--dy' as string]: `${s.dy}px`,
                        } as React.CSSProperties}
                    >
                        {s.emoji}
                    </div>
                ))}
            </div>

            <div
                ref={dialog}
                role="dialog"
                aria-modal="true"
                aria-labelledby={titleId}
                className="relative flex max-h-full w-full max-w-sm flex-col overflow-hidden rounded-3xl text-center"
                style={{
                    backgroundColor: 'var(--color-bg-card)',
                    border: '2px solid var(--color-accent-gold)',
                    boxShadow: '0 0 60px rgba(245, 158, 11, 0.4)',
                }}
                onClick={(event) => event.stopPropagation()}
                onKeyDown={(event) => {
                    if (hasChestReveal || event.ctrlKey || event.metaKey) return;
                    if (['Tab', 'ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '].includes(event.key)) keepOpen();
                    keepRewardDialogFocus(event);
                }}
            >
                <div className="flex shrink-0 justify-end px-[12px] pt-[8px]">
                    <button
                        type="button"
                        onClick={handleDismiss}
                        className="flex size-[44px] items-center justify-center rounded-lg hover:bg-[var(--color-bg-secondary)]"
                        style={{ color: 'var(--color-text-secondary)' }}
                        aria-label="閉じる"
                    >
                        <X size={18} />
                    </button>
                </div>

                <div
                    ref={details}
                    role="region"
                    aria-label="レベルアップの内容"
                    tabIndex={0}
                    className="min-h-0 overflow-y-auto overscroll-contain px-[16px] pb-[8px] [overflow-wrap:anywhere] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--color-accent-gold)] sm:px-8"
                    onScroll={(event) => { if (event.currentTarget.scrollTop > 0) keepOpen(); }}
                    onPointerDown={keepOpen}
                >
                    <div className="mb-3 flex justify-center" aria-hidden="true">
                        <Sparkles size={36} style={{ color: 'var(--color-accent-gold)' }} />
                    </div>

                    <h2
                        id={titleId}
                        className="animate-levelup-title mb-2 text-[min(3rem,15vw)] font-black"
                        style={{ color: 'var(--color-accent-gold)', letterSpacing: '0.04em' }}
                    >
                        LEVEL UP!
                    </h2>

                    <div
                        className="mb-5 flex flex-wrap justify-center gap-x-2 text-base"
                        style={{ color: 'var(--color-text-secondary)' }}
                    >
                        <span>Lv.{levelUpEvent.fromLevel}</span>
                        <span style={{ color: 'var(--color-text-muted)' }}>→</span>
                        <span style={{ color: 'var(--color-accent-gold)', fontWeight: 700 }}>
                            Lv.{levelUpEvent.toLevel}
                        </span>
                    </div>

                    <div className="flex flex-col gap-2">
                        <StatRow icon="⚔️" label="攻撃" gain={levelUpEvent.attackGain} delay={0.6} />
                        <StatRow icon="🛡️" label="防御" gain={levelUpEvent.defenseGain} delay={0.8} />
                        <StatRow icon="❤️" label="HP" gain={levelUpEvent.hpGain} delay={1.0} />
                    </div>
                </div>

                <div className="shrink-0 px-[16px] pb-[12px] pt-[8px] sm:px-8">
                    <button
                        type="button"
                        onClick={handleDismiss}
                        aria-label="レベルアップを閉じる"
                        className="min-h-[44px] w-full rounded-xl px-[12px] py-[8px] text-sm [overflow-wrap:anywhere]"
                        style={{ color: 'var(--color-text-secondary)', backgroundColor: 'var(--color-bg-secondary)' }}
                    >
                        タップして閉じる
                    </button>
                </div>
            </div>
        </div>
    );
}

function StatRow({ icon, label, gain, delay }: { icon: string; label: string; gain: number; delay: number }) {
    return (
        <div
            className="animate-stat-slide flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 rounded-xl px-[12px] py-[8px]"
            style={{
                backgroundColor: 'var(--color-bg-secondary)',
                animationDelay: `${delay}s`,
            }}
        >
            <span className="text-sm" style={{ color: 'var(--color-text-secondary)' }}>
                {icon} {label}
            </span>
            <span
                className="text-base font-bold"
                style={{ color: 'var(--color-accent-emerald)' }}
            >
                +{gain}
            </span>
        </div>
    );
}
