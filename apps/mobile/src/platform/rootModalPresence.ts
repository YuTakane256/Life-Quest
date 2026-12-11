// Layout effects register these overlays before a screen's passive announcements run.
const visibleRootModals = new Set<symbol>();

export function registerRootModal(): () => void {
    const modal = Symbol();
    visibleRootModals.add(modal);
    return () => { visibleRootModals.delete(modal); };
}

export function hasVisibleRootModal(): boolean {
    return visibleRootModals.size > 0;
}
