import { expect, test, type Locator } from '@playwright/test';
import { installWebParityState } from './fixtures/parity-state';

async function visibleButtonBox(button: Locator) {
    const box = await button.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.height).toBeGreaterThanOrEqual(44);
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.y).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(320);
    expect(box!.y + box!.height).toBeLessThanOrEqual(320);
    return box;
}

for (const theme of ['light', 'dark'] as const) {
    for (const chest of ['blue', 'wood'] as const) {
        test(`${theme} ${chest}: reward and actions fit at 320px and enlarged text`, async ({ page }, testInfo) => {
            await installWebParityState(page, theme, undefined, 'rewards');
            await page.setViewportSize({ width: 320, height: 320 });
            await page.addInitScript(() => {
                document.addEventListener('DOMContentLoaded', () => { document.documentElement.style.fontSize = '32px'; });
            });
            await page.goto('/character');
            await page.getByRole('button', { name: 'ログインボーナスを閉じる', exact: true }).click();
            await page.getByRole('button', { name: chest === 'blue' ? /青色の宝箱/ : /木の宝箱/ }).click();
            const open = page.getByRole('button', { name: 'タップして開ける', exact: true });
            await expect(open).toBeFocused();
            await page.keyboard.press('Tab');
            await expect(open).toBeFocused();
            await page.keyboard.press('Enter');

            const dialog = page.getByRole('dialog');
            const close = dialog.getByRole('button', { name: chest === 'blue' ? '閉じる' : 'インベントリに追加', exact: true });
            const battle = dialog.getByRole('button', { name: 'バトルへ', exact: false });
            await expect(close).toBeVisible();
            await page.screenshot({ path: testInfo.outputPath('result-start.png') });
            const closeBefore = await visibleButtonBox(close);
            const battleBefore = chest === 'blue' ? await visibleButtonBox(battle) : null;

            await expect(close).toBeEnabled();
            const corner = page.getByRole('button', { name: '宝箱の演出を閉じる', exact: true });
            const cornerBefore = await visibleButtonBox(corner);
            const reward = dialog.getByRole('region', { name: '宝箱の獲得内容' });
            await expect(reward).toBeFocused();
            await expect.poll(() => reward.evaluate((area) => area.scrollHeight - area.clientHeight)).toBeGreaterThan(0);
            await page.keyboard.press('End');
            await expect.poll(() => reward.evaluate((area) => area.scrollHeight - area.clientHeight - area.scrollTop))
                .toBeLessThanOrEqual(1);

            const details = chest === 'blue' ? reward.getByText('バトルが解放されました', { exact: true }) : reward.getByText(/^\+\d+$/).last();
            await expect(details).toBeInViewport({ ratio: 1 });
            expect(await close.boundingBox()).toEqual(closeBefore);
            expect(await corner.boundingBox()).toEqual(cornerBefore);
            if (chest === 'blue') expect(await battle.boundingBox()).toEqual(battleBefore);
            await page.screenshot({ path: testInfo.outputPath('result-reward.png') });
            await page.keyboard.press('Shift+Tab');
            await expect(corner).toBeFocused();
            await page.keyboard.press('Shift+Tab');
            await expect(close).toBeFocused();
            await page.keyboard.press('Tab');
            await expect(corner).toBeFocused();

            const receipt = await page.evaluate(() => localStorage.getItem('quest-board-game'));
            if (chest === 'blue' && theme === 'dark') {
                await battle.click();
                await expect(page).toHaveURL(/\/map$/);
            } else {
                await page.keyboard.press('Shift+Tab');
                await expect(close).toBeFocused();
                await page.keyboard.press('Enter');
            }
            await expect(dialog).toHaveCount(0);
            await expect(page.getByRole('main')).toBeFocused();
            expect(await page.evaluate(() => localStorage.getItem('quest-board-game'))).toBe(receipt);
        });
    }
}
