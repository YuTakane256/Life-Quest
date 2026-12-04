import { expect, test } from '@playwright/test';
import { createWebParityStorage, PARITY_FIXED_NOW } from '@life-quest/core/parityFixture';

for (const theme of ['light', 'dark'] as const) {
    test(`${theme}: level-up stays readable and dismissible with enlarged text`, async ({ page }, testInfo) => {
        const storage = createWebParityStorage(theme);
        const gameKey = 'quest-board-game';
        const seededGame = JSON.parse(storage[gameKey]);
        seededGame.state.character.totalXp = 390;
        storage[gameKey] = JSON.stringify(seededGame);

        await page.clock.install({ time: new Date(PARITY_FIXED_NOW) });
        await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
        await page.setViewportSize({ width: 320, height: 360 });
        await page.addInitScript((entries) => {
            for (const [key, value] of Object.entries(entries)) localStorage.setItem(key, value);
            document.addEventListener('DOMContentLoaded', () => { document.documentElement.style.fontSize = '32px'; });
        }, storage);
        await page.goto('/tasks');
        await page.getByRole('button', { name: 'タスク「メールを返信する」を完了にする', exact: true }).click();
        await page.clock.runFor(5100);
        const dialog = page.getByRole('dialog', { name: 'LEVEL UP!', exact: true });
        await expect(dialog).toBeVisible();
        await page.screenshot({ path: testInfo.outputPath('level-up-start.png'), animations: 'disabled' });

        const close = dialog.getByRole('button', { name: 'タップして閉じる', exact: true });
        await expect(close).toBeVisible();
        const frame = (await close.boundingBox())!;
        expect(frame.height).toBeGreaterThanOrEqual(44);
        expect(frame.y).toBeGreaterThanOrEqual(0);
        expect(frame.y + frame.height).toBeLessThanOrEqual(360);
        expect(frame.x).toBeGreaterThanOrEqual(0);
        expect(frame.x + frame.width).toBeLessThanOrEqual(320);

        const details = dialog.getByRole('region', { name: 'レベルアップの内容' });
        await expect(details).toBeFocused();
        await expect(details).toContainText('Lv.5');
        await expect(details).toContainText('Lv.6');
        await expect(details).toContainText('攻撃');
        await expect(details).toContainText('防御');
        const hp = details.getByText('+10', { exact: true });
        await expect.poll(() => details.evaluate((node) => node.scrollHeight - node.clientHeight)).toBeGreaterThan(0);
        await page.clock.runFor(5000);
        await expect(dialog).toBeVisible();
        await page.keyboard.press('End');
        await expect(hp).toBeInViewport({ ratio: 1 });
        await expect(hp.locator('..')).toHaveCSS('opacity', '1');
        expect(await close.boundingBox()).toEqual(frame);
        await page.screenshot({ path: testInfo.outputPath('level-up-details.png'), animations: 'disabled' });

        await page.clock.runFor(5000);
        await expect(dialog).toBeVisible();
        await page.keyboard.press('Tab');
        await expect(close).toBeFocused();
        await page.keyboard.press('Tab');
        await expect(dialog.getByRole('button', { name: '閉じる', exact: true })).toBeFocused();
        await page.keyboard.press('Tab');
        await expect(details).toBeFocused();
        const readGame = () => page.evaluate((key) => JSON.parse(localStorage.getItem(key)!).state, gameKey);
        const earned = await readGame();
        expect(earned).toMatchObject({ character: { level: 6, totalXp: 410 } });
        if (theme === 'dark') {
            await page.keyboard.press('Tab');
            await expect(close).toBeFocused();
            await page.keyboard.press('Enter');
        } else {
            await close.getByText('タップして閉じる', { exact: true }).click();
        }
        await expect(dialog).toHaveCount(0);
        expect(await readGame()).toEqual(earned);
    });
}

test('Escape closes the level-up before the login bonus that granted the XP', async ({ page }) => {
    const storage = createWebParityStorage('light', 'rewards');
    const seededGame = JSON.parse(storage['quest-board-game']);
    seededGame.state.character.totalXp = 390;
    storage['quest-board-game'] = JSON.stringify(seededGame);
    await page.clock.install({ time: new Date(PARITY_FIXED_NOW) });
    await page.addInitScript((entries) => {
        for (const [key, value] of Object.entries(entries)) localStorage.setItem(key, value);
    }, storage);
    await page.goto('/tasks');

    const levelUp = page.getByRole('dialog', { name: 'LEVEL UP!', exact: true });
    const login = page.getByRole('dialog', { name: 'ログインボーナス', exact: true });
    await expect(levelUp.getByRole('region', { name: 'レベルアップの内容' })).toBeFocused();
    await expect(login).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(levelUp).toHaveCount(0);
    await expect(login.getByRole('region', { name: 'ログイン報酬' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(login).toHaveCount(0);
    await expect(page.getByRole('main')).toBeFocused();
});
