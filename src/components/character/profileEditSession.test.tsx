import { act, createElement, StrictMode, useEffect, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { notifyLogin, notifyLogout, resetAuthLifecycleHooks } from '@life-quest/core/authLifecycle';
import { PROFILE_CHANGED_MESSAGE } from '@life-quest/core/characterProfile';
import { LIGHT_THEME } from '@life-quest/core/designTokens';
import { createEquipmentFromTemplate } from '@life-quest/core/equipment';
import { EQUIPMENT_POOL } from '@life-quest/core/rewards';
import type { ProfileEditorProps } from './ProfileEditor';
import { useGameStore } from '../../stores/useGameStore';
import { useMobileGameStore } from '../../../apps/mobile/src/stores/useMobileGameStore';
import { useMobileTitleStore } from '../../../apps/mobile/src/stores/useMobileTitleStore';
import { CharacterPage } from '../../pages/CharacterPage';
const nativeModule = '../../../apps/mobile/src/components/CharacterOverview';
const { CharacterOverview } = await import(nativeModule);
const mocks = vi.hoisted(() => ({ enqueue: vi.fn(async () => true), editor: null as ProfileEditorProps | null,
    blur: new Set<() => void>(), focus: new Set<() => void>(),
    dimensions: { width: 402, height: 874, fontScale: 1 },
}));
vi.mock('../../platform/cloudOutbox', () => ({ enqueueCloudOperation: mocks.enqueue, isWebCloudOutboxActive: () => false }));
vi.mock('../../../apps/mobile/src/platform/cloudOutbox', () => ({ enqueueCloudOperation: mocks.enqueue, isCloudOutboxActive: () => false }));
vi.mock('@react-native-async-storage/async-storage', () => ({ default: { getItem: vi.fn(async () => null), setItem: vi.fn(async () => {}), removeItem: vi.fn(async () => {}) } }));
vi.mock('./InventorySection', () => ({ InventorySection: () => null }));
vi.mock('../../hooks/useChestOperations', () => ({ useChestOperations: () => ({ openingChestId: null, errorChestId: null, openChest: vi.fn(), retry: vi.fn() }) }));
vi.mock('./ProfileEditor', async (original) => {
    const { ProfileEditor } = await original<typeof import('./ProfileEditor')>();
    return { ProfileEditor: (props: ProfileEditorProps) => { mocks.editor = props; return createElement(ProfileEditor, props); } };
});
vi.mock('../../../apps/mobile/src/components/CharacterProfileEditor', async (original) => {
    const module = await original();
    return { CharacterProfileEditor: (props: ProfileEditorProps) => { mocks.editor = props; return createElement((module as { CharacterProfileEditor: typeof import('./ProfileEditor').ProfileEditor }).CharacterProfileEditor, props); } };
});
vi.mock('../../../apps/mobile/src/assets/images', () => ({ AVATAR_IMAGES: { female: 'female', male: 'male' }, getChestImage: () => null, getItemImage: () => null }));
vi.mock('../../../apps/mobile/src/theme/usePalette', async () => { const { LIGHT_THEME } = await import('@life-quest/core/designTokens'); return { usePalette: () => ({ palette: LIGHT_THEME }) }; });
vi.mock('lucide-react-native', () => import('lucide-react'));
vi.mock('expo-router', () => ({ useFocusEffect: (setup: () => void | (() => void)) => {
    useEffect(() => {
        let cleanup = setup(); const blur = () => { cleanup?.(); cleanup = undefined; }; const focus = () => { cleanup = setup(); };
        mocks.blur.add(blur); mocks.focus.add(focus);
        return () => { cleanup?.(); mocks.blur.delete(blur); mocks.focus.delete(focus); };
    }, [setup]);
} }));
vi.mock('react-native', () => {
    type Props = { children?: ReactNode; accessibilityLabel?: string; accessibilityRole?: string; onPress?: () => void; disabled?: boolean; style?: { flexDirection?: string } | { flexDirection?: string }[]; numberOfLines?: number };
    type ColorStyle = { color?: string };
    type TextProps = Omit<Props, 'style'> & { style?: ColorStyle | (ColorStyle | false)[] };
    const box = ({ children, accessibilityLabel, accessibilityRole, style }: Props) => createElement('div', {
        role: accessibilityRole, 'aria-label': accessibilityLabel, 'data-direction': Array.isArray(style) ? Object.assign({}, ...style).flexDirection : style?.flexDirection,
    }, children);
    return { View: box, ScrollView: box, KeyboardAvoidingView: box, useWindowDimensions: () => mocks.dimensions,
        Modal: ({ children }: Props) => createElement('div', { role: 'dialog' }, children),
        Image: () => null,
        Text: ({ children, numberOfLines, style }: TextProps) => {
            const color = Array.isArray(style) ? Object.assign({}, ...style).color : style?.color;
            return createElement('span', { 'data-lines': numberOfLines, 'data-color': color }, children);
        },
        Pressable: ({ children, accessibilityLabel, onPress, disabled }: Props) => createElement('button', { 'aria-label': accessibilityLabel, onClick: onPress, disabled }, children),
        TextInput: ({ value, accessibilityLabel, onChangeText }: { value: string; accessibilityLabel?: string; onChangeText: (text: string) => void }) => createElement('input', { value, 'aria-label': accessibilityLabel, onChange: (event) => onChangeText(event.target.value) }),
        Keyboard: { dismiss: vi.fn() }, Platform: { OS: 'ios' }, StyleSheet: { create: <T,>(value: T) => value },
    };
});
let root: Root | null; let host: HTMLDivElement;
const unmount = () => { if (root) act(() => { root!.unmount(); root = null; }); };
beforeEach(async () => {
    resetAuthLifecycleHooks(); await notifyLogin('a'); vi.clearAllMocks(); vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true); localStorage.clear(); mocks.editor = null;
    mocks.dimensions = { width: 402, height: 874, fontScale: 1 };
    useMobileTitleStore.setState({ activeTitle: null });
    useGameStore.setState({ ...useGameStore.getInitialState(), character: { ...useGameStore.getInitialState().character, name: '編集前', avatar: 'female' } });
    useMobileGameStore.setState({ ...useMobileGameStore.getInitialState(), hasHydrated: true, character: { ...useMobileGameStore.getInitialState().character, name: '編集前', avatar: 'female' } });
    host = document.createElement('div'); document.body.append(host); root = createRoot(host);
});
afterEach(() => { unmount(); host.remove(); resetAuthLifecycleHooks(); vi.unstubAllGlobals(); });
for (const mobile of [false, true]) describe(`profile edit mobile=${mobile}`, () => {
    const store = () => mobile ? useMobileGameStore.getState() : useGameStore.getState();
    const replace = (updates: Partial<ReturnType<typeof useGameStore.getState>['character']>) => {
        if (mobile) useMobileGameStore.setState({ character: { ...useMobileGameStore.getState().character, ...updates } });
        else useGameStore.setState({ character: { ...useGameStore.getState().character, ...updates } });
    };
    const unopenedChest = async () => ({ status: 'pending', equipment: null } as const);
    const mount = () => act(() => root!.render(createElement(StrictMode, null, createElement(MemoryRouter, null, mobile ? createElement(CharacterOverview, { openingChestId: null, errorChestId: null, onOpenChest: unopenedChest, onRetryChest: unopenedChest }) : createElement(CharacterPage)))));
    const open = () => act(() => host.querySelector<HTMLButtonElement>('[aria-label="プロフィールを編集"]')!.click());
    const editor = () => mocks.editor!;
    const loadoutItems = () => [0, 1].map((index) => ({ ...createEquipmentFromTemplate(`loadout-${index}`,
        EQUIPMENT_POOL.find((item) => item.id === 'wooden_sword')!), attackBonus: index + 1, equipped: index === 0 }));
    const setLoadout = (equipment = loadoutItems()) => {
        if (mobile) useMobileGameStore.setState({ equipment }); else useGameStore.setState({ equipment });
    };
    const control = (label: string) => host.querySelector<HTMLButtonElement>(`[aria-label="${label}"]`)!;
    if (mobile) {
        it.each([
            [402, 1, 'row'],
            [320, 1, 'column'],
            [402, 2, 'column'],
        ] as const)('shows the full profile at %s pt and font scale %s', (width, fontScale, direction) => {
            const longName = '星を巡る旅人の物語を紡ぐ月明かりの冒険者レイ';
            const longTitle = '古城の勝者と世界を巡る旅の記録を守り続ける者';
            mocks.dimensions = { width, height: 874, fontScale };
            replace({ name: longName, level: 12 });
            useMobileTitleStore.setState({ activeTitle: longTitle });
            mount();

            const name = [...host.querySelectorAll('span')].find((node) => node.textContent === longName);
            const title = [...host.querySelectorAll('span')].find((node) => node.textContent === longTitle);
            const nameRow = name?.closest('[data-direction]');
            expect(nameRow?.getAttribute('data-direction')).toBe(direction);
            expect(nameRow?.parentElement?.parentElement?.getAttribute('data-direction')).toBe(direction);
            expect(name?.getAttribute('data-lines')).toBeNull();
            expect(title?.getAttribute('data-lines')).toBeNull();
            expect(host.textContent).toContain('Lv.12');
            open();
            expect(editor().name).toBe(longName);
            expect(mocks.enqueue).not.toHaveBeenCalled();
        });

        it.each([
            [402, 1, 'row', 'column'],
            [320, 1, 'column', 'row'],
            [402, 3.2, 'column', 'row'],
        ] as const)('uses the full card width for equipped stats at %s pt and font scale %s', (width, fontScale, groupDirection, cellDirection) => {
            mocks.dimensions = { width, height: 874, fontScale };
            replace({ baseAttack: 123, baseDefense: 456, baseMaxHp: 1345 });
            const [equipped] = loadoutItems();
            setLoadout([{ ...equipped, attackBonus: 5, defenseBonus: 2, hpBonus: 12 }]);
            mount();

            const attack = host.querySelector('[aria-label="攻撃 128"]')!;
            const defense = host.querySelector('[aria-label="防御 458"]')!;
            const hp = host.querySelector('[aria-label="HP 1357"]')!;
            const group = attack.parentElement!;
            const name = [...host.querySelectorAll('span')].find((node) => node.textContent === '編集前');
            const profileRow = name?.parentElement?.parentElement?.parentElement;

            expect(group.parentElement).toBe(profileRow?.parentElement);
            expect(group.getAttribute('data-direction')).toBe(groupDirection);
            expect([...group.children]).toEqual([attack, defense, hp]);
            for (const stat of [attack, defense, hp]) {
                expect(stat.getAttribute('data-direction')).toBe(cellDirection);
                expect(stat.querySelector('span:last-child')?.getAttribute('data-lines')).toBeNull();
            }
            expect(hp.lastElementChild?.textContent).toBe('1357');
        });

        it.each([
            [402, 1, 'row', 'column'],
            [320, 1, 'column', 'row'],
            [402, 3.2, 'column', 'row'],
        ] as const)('keeps chest milestones readable at %s pt and font scale %s', (width, fontScale, groupDirection, entryDirection) => {
            mocks.dimensions = { width, height: 874, fontScale };
            useMobileGameStore.setState({ gachaCount: 998 });
            const character = useMobileGameStore.getState().character;
            mount();

            const count = host.querySelector('[aria-label="タスク消化数 998"]')!;
            const rainbow = host.querySelector('[aria-label="1000個目 虹色の宝箱まで残り2"]')!;
            const blue = host.querySelector('[aria-label="1005個目 青色の宝箱まで残り7"]')!;
            const wood = host.querySelector('[aria-label="1010個目 木の宝箱まで残り12"]')!;

            expect(count.getAttribute('data-direction')).toBe(groupDirection);
            expect(count.lastElementChild?.textContent).toBe('998');
            expect(rainbow.parentElement?.getAttribute('data-direction')).toBe(groupDirection);
            const highlightedLabel = [...rainbow.querySelectorAll('span')].find((span) => span.textContent?.includes('虹色の宝箱'));
            expect(highlightedLabel?.getAttribute('data-color')).toBe(
                groupDirection === 'column' ? LIGHT_THEME.text.secondary : LIGHT_THEME.accent.gold,
            );
            expect([...rainbow.parentElement!.querySelectorAll('[aria-label]')]).toEqual([rainbow, blue, wood]);
            for (const [milestone, remaining] of [[rainbow, '2'], [blue, '7'], [wood, '12']] as const) {
                expect(milestone.getAttribute('data-direction')).toBe(entryDirection);
                const info = [...milestone.querySelectorAll('span')].map((span) => span.textContent);
                expect(info).toHaveLength(2);
                expect(groupDirection === 'column' ? info.at(-1) : info[0]).toBe(`残り ${remaining}`);
            }
            expect(useMobileGameStore.getState().character).toBe(character);
            expect(useMobileGameStore.getState().gachaCount).toBe(998);
        });
    }
    describe('equipped controls', () => {
        if (mobile) {
            it.each([
                [402, 1, 'row', 'column'],
                [320, 1, 'column', 'row'],
                [402, 3.2, 'column', 'row'],
            ] as const)('keeps equipped details and controls readable at %s pt and font scale %s', (width, fontScale, layout, detailLayout) => {
                mocks.dimensions = { width, height: 874, fontScale };
                const [first, second] = loadoutItems();
                const name = '森の奥の遺跡で手に入れた冒険者の長い名前の剣';
                setLoadout([{ ...first, equipped: false }, { ...second, name, equipped: true }]);
                mount();

                const remove = control(`武器の${name}を外す`);
                const slot = remove.parentElement!;
                const details = slot.firstElementChild!;
                const empty = host.querySelector('[aria-label="防具、なし"]');
                const auto = control('最強装備を自動装着');
                expect(slot.parentElement?.getAttribute('data-direction')).toBe(layout);
                expect(auto.parentElement?.getAttribute('data-direction')).toBe(layout);
                expect(details.getAttribute('data-direction')).toBe(detailLayout);
                expect(details.getAttribute('aria-label')).toBe(`武器、${name}`);
                expect(details.textContent).toBe(`武器${name}`);
                expect(details.querySelector('span:last-child')?.getAttribute('data-color')).toBe(LIGHT_THEME.text.primary);
                expect(remove.firstElementChild?.getAttribute('data-color')).toBe(LIGHT_THEME.text.primary);
                expect(empty?.textContent).toBe('防具なし');
                act(() => remove.click());
                expect(host.querySelector('[aria-label="武器、なし"]')).not.toBeNull();
                act(() => control('最強装備を自動装着').click());
                expect(control(`武器の${name}を外す`)).toBeTruthy();
                expect(mocks.enqueue.mock.calls).toEqual([
                    ['set_equipped_items', { p_item_ids: [] }],
                    ['set_equipped_items', { p_item_ids: [second.id] }],
                ]);
            });
        }
        it('auto-equip and unequip each update only loadout and send once', () => {
            setLoadout(); mount(); const before = { ...store().character };
            const auto = control('最強装備を自動装着'); act(() => { auto.click(); auto.click(); });
            expect(store().equipment.filter((item) => item.equipped).map((item) => item.id)).toEqual(['loadout-1']);
            expect(mocks.enqueue).toHaveBeenCalledExactlyOnceWith('set_equipped_items', { p_item_ids: ['loadout-1'] });
            mocks.enqueue.mockClear(); const remove = control('武器の木の剣を外す'); act(() => { remove.click(); remove.click(); });
            expect(store().equipment.every((item) => !item.equipped)).toBe(true);
            expect(mocks.enqueue).toHaveBeenCalledExactlyOnceWith('set_equipped_items', { p_item_ids: [] });
            expect(store().character).toEqual(before);
        });
        it.each(['logout', 'switch', 'roundtrip', 'first-login'] as const)('rejects old auto-equip before rerender on %s', async (transition) => {
            if (transition === 'first-login') await notifyLogout();
            setLoadout(); mount(); const old = control('最強装備を自動装着');
            await act(async () => {
                if (transition === 'logout') await notifyLogout();
                else if (transition === 'switch' || transition === 'first-login') await notifyLogin('b');
                else { await notifyLogout(); await notifyLogin('a'); }
                setLoadout(); old.click();
            });
            expect(store().equipment).toEqual(loadoutItems()); expect(mocks.enqueue).not.toHaveBeenCalled();
        });
        it.each(['replace', 'remove', 'order'] as const)('rejects old unequip when inventory changes: %s', (change) => {
            setLoadout(); mount(); const old = control('武器の木の剣を外す');
            const next = loadoutItems();
            if (change === 'replace') next[0].name = '同期からの装備';
            else if (change === 'remove') next.shift(); else next.reverse();
            act(() => { setLoadout(next); old.click(); });
            expect(store().equipment).toEqual(next); expect(mocks.enqueue).not.toHaveBeenCalled();
        });
        it('accepts same-user / equal equipment pull / progression only', async () => {
            setLoadout(); mount(); const old = control('最強装備を自動装着');
            await act(async () => { await notifyLogin('a'); setLoadout(); replace({ totalXp: 500 }); old.click(); });
            expect(store().equipment[1].equipped).toBe(true); expect(store().character.totalXp).toBe(500); expect(mocks.enqueue).toHaveBeenCalledOnce();
        });
        if (mobile) {
            it('rejects retained controls on blur/refocus before rerender', () => {
                setLoadout(); mount(); const old = control('最強装備を自動装着');
                act(() => { mocks.blur.forEach((fn) => fn()); mocks.focus.forEach((fn) => fn()); old.click(); });
                expect(mocks.enqueue).not.toHaveBeenCalled();
                act(() => control('最強装備を自動装着').click()); expect(mocks.enqueue).toHaveBeenCalledOnce();
            });
            it('refuses a pre-render click before hydration, then fresh controls work', () => {
                setLoadout(); mount(); const old = control('最強装備を自動装着');
                act(() => { useMobileGameStore.setState({ hasHydrated: false }); old.click(); }); expect(mocks.enqueue).not.toHaveBeenCalled();
                act(() => { useMobileGameStore.setState({ hasHydrated: true }); });
                act(() => control('最強装備を自動装着').click()); expect(mocks.enqueue).toHaveBeenCalledOnce();
            });
        }
    });
    it('normal save changes only profile, sends once and ignores the same old callback', () => {
        mount(); open(); act(() => { editor().onNameChange('  保存した名前  '); editor().onAvatarChange('male'); });
        const before = { ...store().character }; const save = editor().onSave; act(() => { save(); save(); });
        expect(store().character).toEqual({ ...before, name: '保存した名前', avatar: 'male' }); expect(mocks.enqueue).toHaveBeenCalledOnce();
        expect(mocks.enqueue).toHaveBeenCalledWith('update_character_profile', { p_name: '保存した名前', p_avatar: 'male', p_base_version: null }); expect(host.querySelector('[role="dialog"]')).toBeNull();
    });
    it.each(['switch', 'logout', 'roundtrip', 'unmount'] as const)('%s invalidates old save and does not send', async (transition) => {
        mount(); open(); act(() => editor().onNameChange('古い入力')); const save = editor().onSave;
        await act(async () => {
            if (transition === 'switch') await notifyLogin('b'); if (transition === 'logout') await notifyLogout();
            if (transition === 'roundtrip') { await notifyLogout(); await notifyLogin('a'); } if (transition === 'unmount') unmount();
            replace({ name: '新アカウント' }); save();
        });
        expect(store().character.name).toBe('新アカウント'); expect(mocks.enqueue).not.toHaveBeenCalled(); expect(host.querySelector('[role="dialog"]')).toBeNull();
    });
    it('rejects save before a switch has committed a new render', async () => {
        mount(); open(); const save = editor().onSave;
        await act(async () => { const transition = notifyLogin('b'); save(); await transition; }); expect(mocks.enqueue).not.toHaveBeenCalled();
    });
    it('closes an anonymous draft on first sign-in', async () => {
        await notifyLogout(); mount(); open(); const save = editor().onSave;
        await act(async () => { await notifyLogin('a'); save(); }); expect(mocks.enqueue).not.toHaveBeenCalled(); expect(host.querySelector('[role="dialog"]')).toBeNull();
    });
    it('preserves equal pull / same-user notification and ignores XP or level changes', async () => {
        mount(); open(); act(() => editor().onNameChange('入力を維持'));
        await act(async () => { await notifyLogin('a'); replace({ totalXp: 500, level: 5 }); });
        expect(editor().name).toBe('入力を維持'); act(editor().onSave); expect(store().character).toMatchObject({ name: '入力を維持', totalXp: 500, level: 5 }); expect(mocks.enqueue).toHaveBeenCalledOnce();
    });
    it.each(['name', 'avatar'] as const)('keeps draft on changed %s and requires reopening', (field) => {
        mount(); open(); act(() => editor().onNameChange('残す下書き'));
        act(() => replace(field === 'name' ? { name: '同期の名前' } : { avatar: 'male' })); const changed = { ...store().character };
        act(editor().onSave); expect(editor().name).toBe('残す下書き'); expect(editor().error).toBe(PROFILE_CHANGED_MESSAGE); expect(store().character).toEqual(changed); expect(mocks.enqueue).not.toHaveBeenCalled();
        act(editor().onClose); open(); expect(editor().name).toBe(changed.name); act(editor().onSave); expect(mocks.enqueue).toHaveBeenCalledOnce();
    });
    it('old input, close and save cannot affect a reopened draft', () => {
        mount(); open(); const old = editor(); act(old.onClose); open(); act(() => editor().onNameChange('新しい入力'));
        act(() => { old.onNameChange('古い入力'); old.onAvatarChange('male'); old.onSave(); old.onClose(); });
        expect(editor().name).toBe('新しい入力'); expect(host.querySelector('[role="dialog"]')).not.toBeNull(); expect(mocks.enqueue).not.toHaveBeenCalled(); act(editor().onSave); expect(store().character.name).toBe('新しい入力');
    });
    if (mobile) {
        it('invalidates draft on blur even if refocused before old save', () => {
            mount(); open(); const save = editor().onSave;
            act(() => { mocks.blur.forEach((fn) => fn()); mocks.focus.forEach((fn) => fn()); save(); });
            expect(mocks.enqueue).not.toHaveBeenCalled(); expect(host.querySelector('[role="dialog"]')).toBeNull(); open(); expect(editor().name).toBe('編集前');
        });
        it('keeps input while hydration is incomplete, then saves normally', () => {
            mount(); open(); act(() => editor().onNameChange('読み込み待ち')); act(() => useMobileGameStore.setState({ hasHydrated: false })); act(editor().onSave);
            expect(editor().name).toBe('読み込み待ち'); expect(mocks.enqueue).not.toHaveBeenCalled(); act(() => useMobileGameStore.setState({ hasHydrated: true })); act(editor().onSave); expect(store().character.name).toBe('読み込み待ち');
        });
    }
});
