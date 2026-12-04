import { expect, test } from '@playwright/test';
import { createWebParityStorage, PARITY_FIXED_NOW } from '@life-quest/core/parityFixture';

for (const theme of ['light', 'dark'] as const) {
    test(`${theme}: login bonus closes at the visible label, not below the card`, async ({ page }) => {
        await page.emulateMedia({ colorScheme: theme });
        await page.goto('/settings');
        await expect(page.getByText('クラウド接続は未設定です。これまでどおり端末内のみで動作します。', { exact: true })).toBeVisible();
        const dialog = page.getByRole('dialog', { name: 'ログインボーナス' });
        await expect(dialog).toBeVisible();
        const close = dialog.getByRole('button', { name: 'ログインボーナスを閉じる', exact: true });
        const box = await close.boundingBox(); expect(box).not.toBeNull(); expect(box!.height).toBeGreaterThanOrEqual(44);
        // Click the text's own rectangle, not an assumed coordinate below it.
        await close.getByText('タップして閉じる', { exact: true }).click();
        await expect(dialog).toHaveCount(0);
        await expect(page.getByRole('heading', { name: '設定', exact: true })).toBeVisible();
    });
}

for (const theme of ['light', 'dark'] as const) {
    test(theme + ': a short enlarged viewport keeps the login bonus actions visible', async ({ page }, testInfo) => {
        const key = 'quest-board-login-bonus';
        const storage = createWebParityStorage(theme, 'rewards');
        const login = JSON.parse(storage[key]);
        login.state.anonymousState.streak = 6;
        storage[key] = JSON.stringify(login);
        await page.clock.install({ time: new Date(PARITY_FIXED_NOW) });
        await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
        await page.setViewportSize({ width: 320, height: 400 });
        await page.addInitScript((entries) => {
            for (const [name, value] of Object.entries(entries)) localStorage.setItem(name, value);
            document.addEventListener('DOMContentLoaded', () => { document.documentElement.style.fontSize = '32px'; });
        }, storage);
        await page.goto('/settings');

        const dialog = page.getByRole('dialog', { name: 'ログインボーナス' });
        const close = dialog.getByRole('button', { name: 'ログインボーナスを閉じる', exact: true });
        const corner = dialog.getByRole('button', { name: '閉じる', exact: true });
        const reward = dialog.getByText('7日連続ログイン記念の金の宝箱', { exact: true });
        await expect(reward).toBeAttached();
        await page.screenshot({ path: testInfo.outputPath('login-enlarged-top.png') });
        const initialClose = (await close.boundingBox())!;
        const initialCorner = (await corner.boundingBox())!;
        for (const box of [initialClose, initialCorner]) {
            expect(box.y).toBeGreaterThanOrEqual(0);
            expect(box.y + box.height).toBeLessThanOrEqual(400);
            expect(box.x).toBeGreaterThanOrEqual(0);
            expect(box.x + box.width).toBeLessThanOrEqual(320);
        }
        if (testInfo.project.use.isMobile) {
            await reward.scrollIntoViewIfNeeded();
        } else {
            const rewards = dialog.getByRole('region', { name: 'ログイン報酬', exact: true });
            await corner.focus();
            await page.keyboard.press('Tab');
            await expect(rewards).toBeFocused();
            await page.keyboard.press('End');
            await expect.poll(() => rewards.evaluate((area) => area.scrollHeight - area.clientHeight - area.scrollTop))
                .toBeLessThanOrEqual(1);
        }
        const rewardBox = (await reward.boundingBox())!;
        expect(rewardBox.y).toBeGreaterThanOrEqual(initialCorner.y + initialCorner.height);
        expect(rewardBox.y + rewardBox.height).toBeLessThanOrEqual(initialClose.y);
        expect((await close.boundingBox())?.y).toBe(initialClose.y);
        expect((await corner.boundingBox())?.y).toBe(initialCorner.y);
        await page.screenshot({ path: testInfo.outputPath('login-enlarged-reward.png') });
        const receipt = await page.evaluate((name) => localStorage.getItem(name), key);
        await close.click();
        await expect(dialog).toHaveCount(0);
        expect(await page.evaluate((name) => localStorage.getItem(name), key)).toBe(receipt);
    });
}
