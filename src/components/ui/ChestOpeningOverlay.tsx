import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { X, Swords } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useGameStore } from '../../stores/useGameStore';
import { CHEST_IMAGES, CHEST_FALLBACK_IMAGE, ITEM_IMAGES, RARITY_COLORS, RARITY_LABELS } from '../../config/equipmentAssets';
import type { Rarity, EquipmentSlot } from '../../types';
import heroImg from '@life-quest/assets/images/hero.png';
import heroMaleImg from '@life-quest/assets/images/hero_male.png';
import { useModalEscape } from '../../hooks/useModalEscape';
import { useRewardEventTimers } from '../../hooks/useRewardEventTimers';

const getChestReveal = () => useGameStore.getState().pendingChestReveal;

type Phase = 'idle' | 'revealing' | 'revealed';

const SPARKLE_EMOJIS = ['✨', '⭐', '🌟', '💫', '⚡'];
const PARTICLE_COUNT_BY_RARITY: Record<Rarity, number> = {
    common: 8,
    uncommon: 12,
    rare: 18,
    epic: 24,
    legendary: 36,
};
const STARTER_PARTICLE_COUNT = 36;

const SLOT_LABELS: Record<EquipmentSlot, string> = { weapon: '武器', armor: '防具', accessory: 'アクセサリー' };

const REVEALING_DURATION_MS = 900;
const DISMISS_GUARD_MS = 1500;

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

function generateSparkles(count: number): Sparkle[] {
    return Array.from({ length: count }, (_, i) => ({
        id: i,
        emoji: SPARKLE_EMOJIS[Math.floor(Math.random() * SPARKLE_EMOJIS.length)],
        left: Math.random() * 100,
        top: 40 + Math.random() * 30,
        dx: (Math.random() - 0.5) * 240,
        dy: -160 - Math.random() * 220,
        delay: Math.random() * 0.5,
        size: 16 + Math.random() * 24,
    }));
}

export function ChestOpeningOverlay() {
    const pendingChestReveal = useGameStore((s) => s.pendingChestReveal);
    const clearPendingChestReveal = useGameStore((s) => s.clearPendingChestReveal);
    const characterAvatar = useGameStore((s) => s.character.avatar);
    const navigate = useNavigate();

    const [phase, setPhase] = useState<Phase>('idle');
    const [canDismiss, setCanDismiss] = useState(false);
    const [visible, setVisible] = useState(false);
    const { schedule, isCurrent, active } = useRewardEventTimers(pendingChestReveal, getChestReveal);
    const overlay = useRef<HTMLDivElement>(null);
    const openButton = useRef<HTMLButtonElement>(null);
    const rewardContent = useRef<HTMLDivElement>(null);
    const isOpen = Boolean(pendingChestReveal && visible && active);

    // 装備のレアリティ（starter なら legendary 相当の派手さで扱う）
    const effectiveRarity: Rarity | null = pendingChestReveal?.equipment?.rarity ?? null;

    // 演出色: 装備があればそのレアリティ色、青宝箱なら宝箱ブルー
    const accentColor = useMemo(() => {
        if (!pendingChestReveal) return 'var(--color-rarity-common)';
        if (effectiveRarity) return RARITY_COLORS[effectiveRarity];
        if (pendingChestReveal.isStarterCharacter) return 'var(--color-chest-blue)';
        return 'var(--color-rarity-common)';
    }, [pendingChestReveal, effectiveRarity]);

    const particleCount = useMemo(() => {
        if (!pendingChestReveal) return 0;
        if (effectiveRarity) return PARTICLE_COUNT_BY_RARITY[effectiveRarity];
        if (pendingChestReveal.isStarterCharacter) return STARTER_PARTICLE_COUNT;
        return 0;
    }, [pendingChestReveal, effectiveRarity]);

    const sparkles = useMemo(
        () => (pendingChestReveal ? generateSparkles(particleCount) : []),
        // 新しい reveal イベントごとにパーティクルを再生成
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [pendingChestReveal?.id, particleCount]
    );

    // 新しい reveal イベントが来たら状態をリセット
    useEffect(() => {
        if (pendingChestReveal) {
            setPhase('idle');
            setCanDismiss(false);
            setVisible(true);
        }
    }, [pendingChestReveal]);

    // phase 'revealing' から 'revealed' への自動遷移
    useEffect(() => {
        if (phase !== 'revealing') return;
        return schedule(() => setPhase('revealed'), REVEALING_DURATION_MS);
    }, [phase, schedule]);

    // phase 'revealed' 突入後の誤閉じ防止ガード
    useEffect(() => {
        if (phase !== 'revealed') return;
        return schedule(() => setCanDismiss(true), DISMISS_GUARD_MS);
    }, [phase, schedule]);

    const handleDismiss = useCallback(() => {
        if (!isCurrent()) return;
        setVisible(false);
        schedule(clearPendingChestReveal, 300);
    }, [clearPendingChestReveal, schedule, isCurrent]);

    const handleAdvance = useCallback(() => {
        if (!isCurrent()) return;
        if (phase === 'idle') {
            setPhase('revealing');
        } else if (phase === 'revealed' && canDismiss) {
            handleDismiss();
        }
    }, [canDismiss, handleDismiss, phase, isCurrent]);

    const handleGoToBattle = useCallback(() => {
        handleDismiss();
        // 閉じる演出と被らないよう少し遅延させる
        schedule(() => navigate('/map'), 100);
    }, [handleDismiss, navigate, schedule]);

    useModalEscape(isOpen && phase === 'revealed' && canDismiss, handleDismiss);

    useLayoutEffect(() => {
        if (!isOpen) return;
        const opener = document.activeElement;
        const currentOverlay = overlay.current;
        return () => {
            const focused = document.activeElement;
            if (focused !== document.body && !currentOverlay?.contains(focused)) return;
            const target = opener instanceof HTMLElement && opener !== document.body && opener.isConnected
                ? opener
                : document.querySelector<HTMLElement>('main[tabindex="-1"]');
            target?.focus({ preventScroll: true });
        };
    }, [isOpen]);

    useLayoutEffect(() => {
        if (!isOpen) return;
        const target = phase === 'idle' ? openButton.current : phase === 'revealed' ? rewardContent.current : overlay.current;
        target?.focus({ preventScroll: true });
    }, [isOpen, phase]);

    if (!pendingChestReveal || !isOpen) return null;

    const { equipment, label, chestType, isStarterCharacter } = pendingChestReveal;
    const titleId = 'chest-opening-overlay-title';
    const starter = isStarterCharacter && equipment === null;
    const actionClass = 'min-h-[44px] w-full rounded-xl px-[12px] py-[8px] [overflow-wrap:anywhere] disabled:opacity-50';

    const chestImage = CHEST_IMAGES[chestType] || CHEST_FALLBACK_IMAGE;
    const heroAvatar = characterAvatar === 'male' ? heroMaleImg : heroImg;

    return (
        <div
            ref={overlay}
            tabIndex={-1}
            role={phase === 'revealed' ? undefined : 'dialog'}
            aria-label={phase === 'revealed' ? undefined : label}
            aria-modal={phase === 'revealed' ? undefined : true}
            aria-busy={phase === 'revealing' || undefined}
            className="fixed inset-0 z-[310] flex h-dvh w-dvw items-center justify-center px-[16px] outline-none animate-levelup-overlay"
            style={{
                backgroundColor: 'rgba(0, 0, 0, 0.82)',
                paddingTop: 'max(12px, env(safe-area-inset-top))',
                paddingBottom: 'max(12px, env(safe-area-inset-bottom))',
            }}
            onClick={handleAdvance}
            onKeyDown={keepChestFocus}
        >
            {/* 背後の放射状ライト（revealing/revealed フェーズ） */}
            {phase !== 'idle' && (
                <div
                    className="absolute pointer-events-none animate-light-beam"
                    style={{
                        width: '90vmin',
                        height: '90vmin',
                        background: `radial-gradient(circle, ${accentColor}cc 0%, ${accentColor}33 35%, transparent 70%)`,
                        animationIterationCount: phase === 'revealed' ? 'infinite' : 1,
                        animationDuration: phase === 'revealed' ? '3s' : '0.9s',
                    }}
                />
            )}

            {/* パーティクル（revealing/revealed フェーズ） */}
            {phase !== 'idle' && (
                <div className="absolute inset-0 overflow-hidden pointer-events-none">
                    {sparkles.map((s) => (
                        <div
                            key={s.id}
                            className="absolute animate-sparkle"
                            style={{
                                left: `${s.left}%`,
                                top: `${s.top}%`,
                                fontSize: `${s.size}px`,
                                animationDelay: `${s.delay}s`,
                                color: accentColor,
                                textShadow: `0 0 12px ${accentColor}`,
                                ['--dx' as string]: `${s.dx}px`,
                                ['--dy' as string]: `${s.dy}px`,
                            } as React.CSSProperties}
                        >
                            {s.emoji}
                        </div>
                    ))}
                </div>
            )}

            {/* Phase 1: idle — 揺れる宝箱とプロンプト */}
            {phase === 'idle' && (
                <div className="relative flex w-full max-w-sm flex-col items-center text-center">
                    <div
                        className="absolute inset-0 -m-12 rounded-full pointer-events-none"
                        style={{
                            background: `radial-gradient(circle, ${accentColor}55 0%, transparent 70%)`,
                            filter: 'blur(20px)',
                        }}
                    />
                    <img
                        src={chestImage}
                        alt={label}
                        className="relative size-[min(192px,40dvh)] object-contain animate-chest-idle animate-pulse-glow"
                        draggable={false}
                    />
                    <p
                        className="mt-[min(32px,4dvh)] text-lg font-bold [overflow-wrap:anywhere] animate-fade-in"
                        style={{ color: '#f1f5f9', textShadow: `0 0 16px ${accentColor}` }}
                    >
                        {label}
                    </p>
                    <button
                        ref={openButton}
                        type="button"
                        className="mt-[4px] min-h-[44px] rounded-xl px-[12px] text-sm [overflow-wrap:anywhere] focus-visible:outline-2 focus-visible:outline-[#f1f5f9] animate-fade-in"
                        style={{ color: '#cbd5e1' }}
                        onClick={(event) => { event.stopPropagation(); handleAdvance(); }}
                    >
                        タップして開ける
                    </button>
                </div>
            )}

            {/* Phase 2: revealing — 宝箱が爆発光と共に消える */}
            {phase === 'revealing' && (
                <div className="relative">
                    <img
                        src={chestImage}
                        alt={label}
                        className="size-[min(192px,40dvh)] object-contain animate-chest-burst"
                        draggable={false}
                    />
                </div>
            )}

            {/* Phase 3: revealed — アイテム / キャラ表示 */}
            {phase === 'revealed' && (
                <div
                    role="dialog"
                    aria-modal="true"
                    aria-labelledby={titleId}
                    className="relative flex max-h-full w-full max-w-sm flex-col overflow-hidden rounded-3xl text-center animate-item-reveal"
                    style={{
                        backgroundColor: 'var(--color-bg-card)',
                        border: `2px solid ${accentColor}`,
                        boxShadow: `0 0 60px ${accentColor}66`,
                    }}
                    onClick={(event) => event.stopPropagation()}
                >
                    <div className="flex shrink-0 justify-end px-[12px] pt-[8px]">
                        <button
                            type="button"
                            disabled={!canDismiss}
                            onClick={handleDismiss}
                            className={`flex size-[44px] items-center justify-center rounded-lg text-[var(--color-text-secondary)] hover:bg-[var(--color-bg-secondary)] ${!canDismiss ? 'invisible' : ''}`}
                            aria-label="宝箱の演出を閉じる"
                        >
                            <X size={20} />
                        </button>
                    </div>
                    <div
                        ref={rewardContent}
                        role="region"
                        aria-label="宝箱の獲得内容"
                        tabIndex={0}
                        className="min-h-0 overflow-y-auto overscroll-contain px-[16px] pb-[8px] [overflow-wrap:anywhere] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--color-accent-gold)] sm:px-7"
                    >
                        {starter && (
                            <>
                                <div className="mb-3 flex justify-center">
                                    <div
                                        className="size-[96px] overflow-hidden rounded-xl"
                                        style={{ background: 'linear-gradient(135deg, var(--color-accent-primary), var(--color-accent-secondary))' }}
                                    >
                                        <img src={heroAvatar} alt="解放したキャラクター" className="size-full object-cover" />
                                    </div>
                                </div>
                                <h2
                                    id={titleId}
                                    className="mb-1 text-2xl font-black"
                                    style={{ color: accentColor, textShadow: `0 0 12px ${accentColor}` }}
                                >
                                    キャラクター解放！
                                </h2>
                                <p className="text-sm" style={{ color: 'var(--color-text-secondary)' }}>
                                    バトルが解放されました
                                </p>
                            </>
                        )}
                        {equipment && (
                            <>
                                <div className="mb-3 flex justify-center">
                                    <div
                                        className="flex size-[96px] items-center justify-center rounded-xl"
                                        style={{ backgroundColor: `${accentColor}22`, border: `1px solid ${accentColor}66` }}
                                    >
                                        {ITEM_IMAGES[equipment.templateId] ? (
                                            <img
                                                src={ITEM_IMAGES[equipment.templateId]}
                                                alt={equipment.name}
                                                className="size-[80px] object-contain drop-shadow"
                                            />
                                        ) : (
                                            <span className="text-4xl">⚔️</span>
                                        )}
                                    </div>
                                </div>
                                <div
                                    className="mb-2 inline-block rounded-full px-3 py-0.5 text-xs font-semibold"
                                    style={{ backgroundColor: `${accentColor}22`, color: accentColor, border: `1px solid ${accentColor}66` }}
                                >
                                    {RARITY_LABELS[equipment.rarity]} · {SLOT_LABELS[equipment.slot]}
                                </div>
                                <h2
                                    id={titleId}
                                    className="mb-4 text-2xl font-black"
                                    style={{ color: accentColor, textShadow: `0 0 12px ${accentColor}` }}
                                >
                                    {equipment.name}
                                </h2>
                                <div className="flex flex-col gap-2">
                                    {equipment.attackBonus > 0 && <StatRow icon="⚔️" label="攻撃" value={`+${equipment.attackBonus}`} />}
                                    {equipment.defenseBonus > 0 && <StatRow icon="🛡️" label="防御" value={`+${equipment.defenseBonus}`} />}
                                    {equipment.hpBonus > 0 && <StatRow icon="❤️" label="HP" value={`+${equipment.hpBonus}`} />}
                                </div>
                            </>
                        )}
                        {!equipment && !starter && (
                            <h2 id={titleId} className="text-xl font-bold" style={{ color: 'var(--color-text-muted)' }}>
                                ハズレ…
                            </h2>
                        )}
                    </div>
                    <div className="flex shrink-0 flex-col gap-[8px] px-[16px] pb-[12px] pt-[8px] sm:px-7">
                        {starter && (
                            <button
                                type="button"
                                onClick={handleGoToBattle}
                                className={`${actionClass} flex items-center justify-center gap-2 text-base font-bold`}
                                style={{ backgroundColor: 'var(--color-accent-primary)', color: 'white' }}
                            >
                                <Swords size={18} className="shrink-0" aria-hidden="true" />
                                <span>バトルへ</span>
                            </button>
                        )}
                        <button
                            type="button"
                            onClick={handleDismiss}
                            disabled={(starter || Boolean(equipment)) && !canDismiss}
                            className={`${actionClass} ${equipment ? 'text-base font-bold' : 'text-sm'}`}
                            style={{
                                backgroundColor: equipment ? 'var(--color-accent-primary)' : 'var(--color-bg-secondary)',
                                color: equipment ? 'white' : 'var(--color-text-secondary)',
                            }}
                        >
                            {equipment ? 'インベントリに追加' : '閉じる'}
                        </button>
                    </div>
                </div>
            )}
        </div>
    );
}

function keepChestFocus(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key !== 'Tab' || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    const items = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled), [tabindex="0"]'));
    if (items.length === 0) return;
    const current = items.findIndex((item) => item === document.activeElement);
    const direction = event.shiftKey ? -1 : 1;
    const next = current === -1 ? (event.shiftKey ? items.length - 1 : 0) : (current + direction + items.length) % items.length;
    items[next]?.focus({ preventScroll: true });
}

function StatRow({ icon, label, value }: { icon: string; label: string; value: string }) {
    return (
        <div
            className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 rounded-xl px-[12px] py-[8px]"
            style={{ backgroundColor: 'var(--color-bg-secondary)' }}
        >
            <span className="text-sm" style={{ color: 'var(--color-text-secondary)' }}>
                {icon} {label}
            </span>
            <span className="text-base font-bold" style={{ color: 'var(--color-accent-emerald)' }}>
                {value}
            </span>
        </div>
    );
}
