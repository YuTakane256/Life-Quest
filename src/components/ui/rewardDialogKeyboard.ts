import { useEffect, useLayoutEffect, type KeyboardEvent, type RefObject } from 'react';
import { shouldHandleModalEscape } from '../../hooks/useModalEscape';

const rewardDialogOrder = ['chest', 'level-up', 'login-bonus'] as const;
type RewardDialogName = (typeof rewardDialogOrder)[number];
const rewardDialogOpeners = new WeakMap<HTMLElement, Element | null>();

function frontRewardDialog(exclude?: HTMLElement | null) {
    for (const name of rewardDialogOrder) {
        const dialog = document.querySelector<HTMLElement>(`[data-reward-dialog="${name}"]`);
        if (dialog && dialog !== exclude) return dialog;
    }
    return null;
}

export function isFrontRewardDialog(dialog: HTMLElement | null): boolean {
    return dialog !== null && frontRewardDialog() === dialog;
}

export function useRewardDialogEscape(name: RewardDialogName, open: boolean, onClose?: () => void) {
    useEffect(() => {
        if (!open) return;
        const onKeyDown = (event: globalThis.KeyboardEvent) => {
            if (!shouldHandleModalEscape(event) || frontRewardDialog()?.dataset.rewardDialog !== name) return;
            event.preventDefault();
            if (!event.repeat) onClose?.();
        };
        // Claim Escape before the general page-modal listeners run.
        window.addEventListener('keydown', onKeyDown, true);
        return () => { window.removeEventListener('keydown', onKeyDown, true); };
    }, [name, open, onClose]);
}

export function useRewardDialogFocusReturn(dialog: RefObject<HTMLDivElement | null>, open: boolean) {
    useLayoutEffect(() => {
        if (!open) return;
        const closing = dialog.current;
        if (!closing) return;
        const focused = document.activeElement;
        const openingDialog = focused?.closest<HTMLElement>('[data-reward-dialog]');
        // A dialog mounting behind a sibling can see that sibling's newly focused content.
        const opener = openingDialog ? rewardDialogOpeners.get(openingDialog) ?? null : focused;
        rewardDialogOpeners.set(closing, opener);
        return () => {
            const focused = document.activeElement;
            if (focused !== document.body && !closing.contains(focused)) return;
            const next = frontRewardDialog(closing);
            if (next) {
                (next.querySelector<HTMLElement>('[data-reward-focus]') ?? next).focus({ preventScroll: true });
                return;
            }
            if (opener instanceof HTMLElement && opener !== document.body && opener.isConnected) {
                opener.focus({ preventScroll: true });
            }
            if (document.activeElement === document.body || closing.contains(document.activeElement)) {
                document.querySelector<HTMLElement>('main[tabindex="-1"]')?.focus({ preventScroll: true });
            }
        };
    }, [dialog, open]);
}

export function keepRewardDialogFocus(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key !== 'Tab' || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    const items = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled), [tabindex="0"]'));
    if (items.length === 0) return;
    const current = items.findIndex((item) => item === document.activeElement);
    const direction = event.shiftKey ? -1 : 1;
    const next = current === -1 ? (event.shiftKey ? items.length - 1 : 0) : (current + direction + items.length) % items.length;
    items[next]?.focus({ preventScroll: true });
}
