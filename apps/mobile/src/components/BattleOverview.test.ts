import { act, createElement, StrictMode, useState, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createBattleEngineState, type BattleActors } from '@life-quest/core/battle';
import type { ActiveMobileBattle } from '../stores/useMobileGameStore';
import { BattleOverview } from './BattleOverview';

const dimensions = vi.hoisted(() => ({ width: 402, fontScale: 1 }));

vi.mock('react-native', async () => {
    const { createElement } = await import('react');
    type Props = { children?: ReactNode; accessibilityLabel?: string; disabled?: boolean; numberOfLines?: number; accessibilityRole?: string;
        onPress?: () => void; ref?: React.Ref<HTMLDivElement>;
        style?: TestStyle | ((state: { pressed: boolean }) => TestStyle) };
    type TestStyle = React.CSSProperties | (React.CSSProperties | false)[];
    const box = ({ children, accessibilityLabel, ref, style }: Props) => {
        const resolvedStyle = typeof style === 'function' ? style({ pressed: false }) : style;
        const { flexDirection, height } = Array.isArray(resolvedStyle) ? Object.assign({}, ...resolvedStyle) : resolvedStyle ?? {};
        return createElement('div', { 'aria-label': accessibilityLabel, ref, style: { flexDirection, height } }, children);
    };
    return { View: box, ScrollView: box, useWindowDimensions: () => dimensions, Text: ({ children, numberOfLines, accessibilityLabel, accessibilityRole }: Props) => createElement('span', { 'data-lines': numberOfLines, 'aria-label': accessibilityLabel, role: accessibilityRole === 'header' ? 'heading' : undefined }, children), Image: () => null,
        Pressable: ({ children, accessibilityLabel, disabled, onPress, style }: Props) => {
            const resolvedStyle = typeof style === 'function' ? style({ pressed: false }) : style;
            const { alignSelf } = Array.isArray(resolvedStyle) ? Object.assign({}, ...resolvedStyle) : resolvedStyle ?? {};
            return createElement('button', { 'aria-label': accessibilityLabel, disabled, onClick: onPress, style: { alignSelf } }, children);
        }, StyleSheet: { create: <T>(value: T) => value } };
});
vi.mock('lucide-react-native', () => ({ ChevronRight: () => null, RotateCcw: () => null, Skull: () => null, Trophy: () => null }));
vi.mock('../theme/usePalette', async () => {
    const { getMobileThemePalette } = await import('../theme/colors');
    return { usePalette: () => ({ palette: getMobileThemePalette('dark') }) };
});
let root: Root;
let host: HTMLDivElement;
const actors: BattleActors = { player: { attack: 20, defense: 10, maxHp: 100 }, playerLevel: 5, playerName: '勇者',
    enemy: { stage: 1, name: '敵', maxHp: 100, attack: 10, defense: 5, xpReward: 5 } };
let battle: ActiveMobileBattle;
const action = vi.fn(); const map = vi.fn(); const start = vi.fn(); const resend = vi.fn();
function TestBattleOverview({ busy, resolveState }: { busy: boolean; resolveState: 'idle' | 'syncing' | 'done' | 'error' }) {
    const [expandedLogStart, onLogStartChange] = useState<number | null>(null);
    return createElement(BattleOverview, {
        battle, avatar: 'female', busy, resolveState, granted: null, expandedLogStart, onLogStartChange,
        onAction: action, onMap: map, onStart: start, onRetryResolve: resend,
    });
}
function render(busy = false, resolveState: 'idle' | 'syncing' | 'done' | 'error' = 'idle') {
    act(() => root.render(createElement(StrictMode, {}, createElement(TestBattleOverview, { busy, resolveState }))));
}
const button = (label: string) => host.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true); vi.clearAllMocks();
    dimensions.width = 402; dimensions.fontScale = 1;
    host = document.createElement('div'); document.body.append(host); root = createRoot(host);
    battle = { stage: 1, actors, state: createBattleEngineState(actors), actions: [], battleAttemptId: null, rewardMode: 'local' };
});
afterEach(() => { act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

describe('Mobile戦闘中の操作をWebに揃える', () => {
    it('手動攻撃/途中終了はなく、解放済みスキルを選べる', () => {
        render(); expect(button('通常攻撃')).toBeNull(); expect(button('戦闘を閉じる')).toBeNull();
        act(() => button('強撃')!.click()); expect(action).toHaveBeenCalledWith({ type: 'skill', skillId: 'power_strike' });
        act(() => button('応急手当')!.click()); expect(action).toHaveBeenCalledWith({ type: 'skill', skillId: 'first_aid' });
        act(() => button('防御態勢')!.click()); expect(action).toHaveBeenCalledWith({ type: 'skill', skillId: 'guard_stance' });
    });
    it('クールダウン/開始中はスキルを実行しない', () => {
        battle.state.skillCooldowns.power_strike = 2; render();
        expect(button('強撃 クールダウン2')?.disabled).toBe(true);
        act(() => button('強撃 クールダウン2')!.click()); expect(action).not.toHaveBeenCalled();
        render(true); expect(button('防御態勢')?.disabled).toBe(true);
    });
    it.each([
        [402, 1, 'row', 'row', '1'],
        [320, 1, 'column', 'column', null],
        [390, 1.6, 'column', 'column', null],
        [390, 2.8, 'column', 'column', null],
    ])('lays out skills and HP at %d pt and font scale %d', (width, fontScale, skillsDirection, hpDirection, nameLines) => {
        dimensions.width = width; dimensions.fontScale = fontScale;
        battle.actors = { ...actors, playerName: '星を巡る旅団の見習い冒険者' };
        battle.state.skillCooldowns.first_aid = 2;
        render();
        const attack = button('強撃')!;
        const hp = host.querySelector('[aria-label="星を巡る旅団の見習い冒険者 のHP"]')!.parentElement!;
        expect(attack.parentElement?.style.flexDirection).toBe(skillsDirection);
        expect(hp.style.flexDirection).toBe(hpDirection);
        expect(hp.previousElementSibling?.getAttribute('data-lines')).toBe(nameLines);
        expect(button('応急手当 クールダウン2')?.disabled).toBe(true);
        act(() => button('防御態勢')!.click());
        expect(action).toHaveBeenCalledExactlyOnceWith({ type: 'skill', skillId: 'guard_stance' });
    });
    it('レベルに応じて解放されるスキルだけ表示する', () => {
        battle.actors = { ...actors, playerLevel: 1 }; render();
        expect(button('強撃')).not.toBeNull(); expect(button('応急手当')).toBeNull(); expect(button('防御態勢')).toBeNull();
    });
    it.each(['victory', 'defeat'] as const)('%sではスキルを消し、結果後の移動を維持する', (outcome) => {
        battle.state.outcome = outcome; render(); expect(button('強撃')).toBeNull();
        act(() => button(outcome === 'victory' ? '次へ' : 'リトライ')!.click());
        expect(start).toHaveBeenCalledWith(outcome === 'victory' ? 2 : 1);
        act(() => button('マップへ')!.click()); expect(map).toHaveBeenCalledTimes(1);
    });
    it.each([
        [402, 1, 'row'],
        [320, 1, 'column'],
        [390, 1.6, 'column'],
    ])('uses %s pt at font scale %s for the result actions', (width, fontScale, direction) => {
        dimensions.width = width; dimensions.fontScale = fontScale;
        battle.state.outcome = 'defeat'; render();
        const retry = button('リトライ')!;
        expect(retry.parentElement?.style.flexDirection).toBe(direction);
        act(() => retry.click()); expect(start).toHaveBeenCalledWith(1);
        act(() => button('マップへ')!.click()); expect(map).toHaveBeenCalledTimes(1);
    });
    it('未同期の勝利では次戦/マップを止め、同じ結果の再送を維持する', () => {
        battle.state.outcome = 'victory'; battle.rewardMode = 'cloud'; battle.battleAttemptId = 'attempt'; render(false, 'error');
        expect(button('次へ')?.disabled).toBe(true); expect(button('マップへ')?.disabled).toBe(true);
        act(() => button('バトル結果の同期を再送する')!.click()); expect(resend).toHaveBeenCalledTimes(1);
    });
});

describe('Mobile battle log layout', () => {
    function entry(turn: number) {
        return { turn, message: `ターン${turn}の戦闘記録`, playerHp: 100 - turn, enemyHp: 100 - turn };
    }
    const logLabels = () => Array.from(host.querySelectorAll('[aria-label^="ターン "]'), (row) => row.getAttribute('aria-label'));

    it('keeps the full scrolling log at standard width before and after battle', () => {
        battle.state.logs = [entry(1), entry(2)];
        render();
        expect(host.querySelector<HTMLElement>('[aria-label="バトルログ"]')?.style.height).toBe('208px');
        expect(logLabels()).toEqual(['ターン 1: ターン1の戦闘記録', 'ターン 2: ターン2の戦闘記録']);
        expect(button('以前のバトルログを表示')).toBeNull();
        battle.state.outcome = 'victory';
        render();
        expect(host.querySelector<HTMLElement>('[aria-label="バトルログ"]')?.style.height).toBe('128px');
    });

    it.each([[320, 1], [402, 3.2]])('keeps compact logs readable at %d pt and font scale %s', (width, fontScale) => {
        dimensions.width = width; dimensions.fontScale = fontScale;
        battle.state.logs = Array.from({ length: 12 }, (_, index) => entry(index + 1));
        render();
        expect(host.querySelector('[aria-label="バトルログ"]')).toBeNull();
        expect(logLabels()).toEqual(['ターン 12: ターン12の戦闘記録']);
        act(() => button('以前のバトルログを表示')!.click());
        expect(logLabels()).toHaveLength(9);
        expect(logLabels()[0]).toBe('ターン 4: ターン4の戦闘記録');

        battle.state.logs = [...battle.state.logs, entry(13)];
        render();
        expect(logLabels()).toHaveLength(10);
        expect(logLabels()[0]).toBe('ターン 4: ターン4の戦闘記録');
        expect(logLabels().at(-1)).toBe('ターン 13: ターン13の戦闘記録');
        act(() => button('以前のバトルログを表示')!.click());
        expect(logLabels()).toHaveLength(13);
        expect(logLabels()[0]).toBe('ターン 1: ターン1の戦闘記録');
        expect(button('以前のバトルログを表示')).toBeNull();

        act(() => button('最新のバトルログだけ表示')!.click());
        expect(logLabels()).toEqual(['ターン 13: ターン13の戦闘記録']);
        expect(button('最新のバトルログだけ表示')).toBeNull();
    });

    it('puts the result actions ahead of expanded compact logs', () => {
        dimensions.fontScale = 3.2;
        battle.state.outcome = 'victory';
        battle.state.logs = [entry(1), entry(2)];
        render();
        const previous = button('以前のバトルログを表示')!;
        expect(button('マップへ')!.compareDocumentPosition(previous) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        act(() => previous.click());
        expect(logLabels()).toHaveLength(2);
        act(() => button('マップへ')!.click());
        expect(map).toHaveBeenCalledOnce();
    });
});

describe('Mobile battle result reading order', () => {
    const headings = () => [...host.querySelectorAll('[role="heading"]')].map((heading) => heading.textContent);

    it.each([
        [320, 1, 'defeat', '敗北...', 'リトライ', 1],
        [402, 3.2, 'victory', '勝利！', '次へ', 2],
    ] as const)('puts %s pt and font scale %s results before stage details', (width, fontScale, outcome, title, actionLabel, stage) => {
        dimensions.width = width;
        dimensions.fontScale = fontScale;
        battle.state.outcome = outcome;
        render();

        const resultAction = button(actionLabel)!;
        const hp = host.querySelector('[aria-label="勇者 のHP"]')!;
        expect(headings()[0]).toBe(title);
        expect(headings()[1]).toContain('ステージ 1');
        expect(resultAction.compareDocumentPosition(hp) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        expect(resultAction.closest('div')?.parentElement?.textContent).toContain('ステージ 1');
        act(() => resultAction.click());
        expect(start).toHaveBeenCalledExactlyOnceWith(stage);
        expect(button('マップへ')!.compareDocumentPosition(hp) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it('keeps the stage and HP first at standard size', () => {
        render();
        expect(headings()[0]).toContain('ステージ 1');
        expect(button('次へ')).toBeNull();
        expect(button('強撃')).not.toBeNull();

        battle.state.outcome = 'victory';
        render();
        expect(headings()[0]).toContain('ステージ 1');
        expect(headings()[1]).toBe('勝利！');
        const log = host.querySelector('[aria-label="バトルログ"]')!;
        expect(log.compareDocumentPosition(button('次へ')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it('keeps the cloud result locked until sync and makes resend a full-width action', () => {
        dimensions.fontScale = 3.2;
        battle.state.outcome = 'victory'; battle.rewardMode = 'cloud'; battle.battleAttemptId = 'attempt';
        render(false, 'syncing');
        expect(headings()[0]).toBe('勝利！');
        expect(host.textContent).toContain('報酬を同期中');
        expect(button('バトル結果の同期を再送する')).toBeNull();
        expect(button('次へ')?.disabled).toBe(true);
        expect(button('マップへ')?.disabled).toBe(true);

        render(false, 'error');
        const resendButton = button('バトル結果の同期を再送する')!;
        expect(resendButton.style.alignSelf).toBe('stretch');
        expect(resendButton.compareDocumentPosition(button('次へ')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        act(() => resendButton.click());
        expect(resend).toHaveBeenCalledOnce();
        act(() => { button('次へ')!.click(); button('マップへ')!.click(); });
        expect(start).not.toHaveBeenCalled();
        expect(map).not.toHaveBeenCalled();

        battle.battleAttemptId = null;
        render(false, 'done');
        expect(button('次へ')?.disabled).toBe(false);
        expect(button('マップへ')?.disabled).toBe(false);
        expect(button('バトル結果の同期を再送する')).toBeNull();
    });
});

describe('Mobile skill controls reading order', () => {
    it.each([[320, 1], [402, 3.2]])('shows skills and current HP first at %d pt and font scale %s', (width, fontScale) => {
        dimensions.width = width;
        dimensions.fontScale = fontScale;
        battle.state.playerHp = 76;
        battle.state.guardTurnsRemaining = 1;
        battle.state.skillCooldowns.first_aid = 2;
        render();

        const stage = [...host.querySelectorAll('[role="heading"]')].find((heading) => heading.textContent?.includes('ステージ 1'))!;
        const playerHealth = host.querySelector('[aria-label="自分のHP 76 / 100"]')!;
        const guard = button('防御態勢')!;
        const heal = button('応急手当 クールダウン2')!;
        expect(host.querySelector('[role="heading"]')?.textContent).toBe('スキル');
        expect(playerHealth.textContent).toBe('HP 76 / 100');
        expect(host.textContent).toContain('防御 1T');
        expect(guard.compareDocumentPosition(stage) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        expect(host.querySelector('[aria-label="勇者 のHP"]')).not.toBeNull();
        expect(host.querySelector('[aria-label="敵 のHP"]')).not.toBeNull();

        expect(heal.disabled).toBe(true);
        act(() => { heal.click(); guard.click(); });
        expect(action).toHaveBeenCalledExactlyOnceWith({ type: 'skill', skillId: 'guard_stance' });

        battle.state.playerHp = 51;
        render(true);
        expect(host.querySelector('[aria-label="自分のHP 51 / 100"]')).not.toBeNull();
        expect(button('防御態勢')?.disabled).toBe(true);
        battle.state.outcome = 'defeat';
        render();
        expect(host.querySelector('[role="heading"]')?.textContent).toBe('敗北...');
        expect(host.querySelector('[aria-label^="自分のHP"]')).toBeNull();
        expect(button('防御態勢')).toBeNull();
        expect(button('リトライ')).not.toBeNull();
    });

    it('keeps the standard player and enemy cards before skills with no extra HP text', () => {
        render();
        const playerHealth = host.querySelector('[aria-label="勇者 のHP"]')!;
        const enemyHealth = host.querySelector('[aria-label="敵 のHP"]')!;
        const guard = button('防御態勢')!;
        expect(playerHealth.compareDocumentPosition(guard) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        expect(enemyHealth.compareDocumentPosition(guard) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        expect(host.querySelector('[aria-label^="自分のHP"]')).toBeNull();
    });
});
