import { act, createContext, createElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QuestTabBar } from './QuestTabBar';

const mocks = vi.hoisted(() => ({ battleUnlocked: false, emit: vi.fn(), navigateToTab: vi.fn() }));

vi.mock('expo-router/js-tabs', () => ({ BottomTabBarHeightCallbackContext: createContext(undefined) }));
vi.mock('lucide-react-native', () => ({
    CheckSquare: () => null, Repeat: () => null, BarChart3: () => null,
    User: () => null, Map: () => null, Settings: () => null, LockKeyhole: () => null,
}));
vi.mock('../stores/useMobileGameStore', () => ({
    useMobileGameStore: (selector: (state: { battleProgress: { battleUnlocked: boolean } }) => unknown) =>
        selector({ battleProgress: { battleUnlocked: mocks.battleUnlocked } }),
}));
vi.mock('../stores/useMobileTaskStore', () => ({
    useMobileTaskStore: (selector: (state: { tasks: { completed: boolean }[] }) => unknown) =>
        selector({ tasks: [{ completed: false }, { completed: false }, { completed: true }] }),
}));
vi.mock('../theme/usePalette', async () => {
    const { getMobileThemePalette } = await import('../theme/colors');
    return { usePalette: () => ({ palette: getMobileThemePalette('light') }) };
});
vi.mock('./LoginBonusNotice', () => ({ LoginBonusNotice: () => null }));
vi.mock('react-native', () => ({
    View: ({ children }: { children?: ReactNode }) => createElement('div', {}, children),
    Text: ({ children, maxFontSizeMultiplier, numberOfLines, adjustsFontSizeToFit, allowFontScaling }: {
        children?: ReactNode; maxFontSizeMultiplier?: number; numberOfLines?: number;
        adjustsFontSizeToFit?: boolean; allowFontScaling?: boolean;
    }) => createElement('span', {
        'data-font-cap': maxFontSizeMultiplier, 'data-lines': numberOfLines,
        'data-fit': adjustsFontSizeToFit, 'data-font-scaling': allowFontScaling,
    }, children),
    Pressable: ({ children, accessibilityLabel, accessibilityHint, accessibilityState, disabled, onPress }: {
        children?: ReactNode; accessibilityLabel?: string; accessibilityHint?: string;
        accessibilityState?: { selected: boolean }; disabled?: boolean; onPress?: () => void;
    }) => createElement('button', {
        role: 'tab', 'aria-label': accessibilityLabel, 'aria-description': accessibilityHint,
        'aria-selected': accessibilityState?.selected, disabled, onClick: onPress,
    }, children),
    StyleSheet: { create: <T>(style: T) => style },
}));

const routes = ['index', 'habits', 'stats', 'character', 'map', 'settings'].map((name) => ({ name, key: `tab-${name}` }));
let host: HTMLDivElement;
let root: Root;

function render(index = 0) {
    act(() => root.render(createElement(QuestTabBar, {
        state: { index, routes }, descriptors: {}, emitter: { emit: mocks.emit },
        navigateToTab: mocks.navigateToTab, insets: { top: 0, right: 2, bottom: 20, left: 2 },
    })));
}

const tab = (name: string) => host.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`)!;

beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    mocks.battleUnlocked = false;
    mocks.emit.mockReset().mockReturnValue({ defaultPrevented: false });
    mocks.navigateToTab.mockClear();
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
});

afterEach(() => {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
});

describe('Mobileの下部ナビ', () => {
    it('6つのラベルは文字拡大を許しながら、幅に収まる1行にする', () => {
        render();
        const names = ['タスク', '習慣', '統計', 'キャラ', 'マップ（未解放）', '設定'];
        expect([...host.querySelectorAll('[role=tab]')].map((node) => node.getAttribute('aria-label'))).toEqual(names);
        for (const name of names) {
            const text = tab(name).querySelector(':scope > span')!;
            expect(text.textContent).toBe(name === 'マップ（未解放）' ? 'マップ' : name);
            expect(text.getAttribute('data-lines')).toBe('1');
            expect(text.getAttribute('data-font-cap')).toBe('1.6');
            expect(text.getAttribute('data-fit')).toBe('true');
            expect(text.getAttribute('data-font-scaling')).not.toBe('false');
        }
    });

    it('選択、未解放、タスク件数と、選べるタブへの遷移を維持する', () => {
        render();
        expect(tab('タスク').getAttribute('aria-selected')).toBe('true');
        expect(tab('タスク').getAttribute('aria-description')).toBe('未完了タスク2件');
        expect(tab('マップ（未解放）').disabled).toBe(true);
        act(() => tab('マップ（未解放）').click());
        expect(mocks.navigateToTab).not.toHaveBeenCalled();

        mocks.battleUnlocked = true;
        render(1);
        expect(tab('習慣').getAttribute('aria-selected')).toBe('true');
        act(() => tab('マップ').click());
        expect(mocks.emit).toHaveBeenCalledWith({ type: 'tabPress', target: 'tab-map', canPreventDefault: true });
        expect(mocks.navigateToTab).toHaveBeenCalledExactlyOnceWith('tab-map');
    });
});
