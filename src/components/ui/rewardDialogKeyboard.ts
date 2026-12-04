import type { KeyboardEvent } from 'react';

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
