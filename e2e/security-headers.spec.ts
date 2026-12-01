import { test, expect } from '@playwright/test';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

test('security headers cover app navigation and deep links', async ({ page, request }) => {
    for (const path of ['/tasks', '/settings']) {
        const response = await request.get(path);
        expect(response.ok()).toBe(true);
        expect(response.headers()['content-security-policy']).toBe("frame-ancestors 'none'");
        expect(response.headers()['x-frame-options']).toBe('DENY');
        expect(response.headers()['x-content-type-options']).toBe('nosniff');
        expect(response.headers()['referrer-policy']).toBe('strict-origin-when-cross-origin');
        expect(response.headers()['permissions-policy']).toContain('camera=()');
        expect(response.headers()['permissions-policy']).toContain('clipboard-write=(self)');
    }
    await page.goto('/tasks');
    await expect(page.locator('#root')).not.toBeEmpty();
});

test.describe('Chromium Permissions-Policy API', () => {
    test.skip(({ browserName }) => browserName !== 'chromium', 'This test uses the Chromium featurePolicy API.');

    test('Chromium limits camera, microphone and location permissions on the app page', async ({ page }) => {
        await page.goto('/tasks');
        const features = await page.evaluate(() => {
            const policy = (document as Document & {
                featurePolicy?: { allowsFeature: (name: string) => boolean };
            }).featurePolicy;
            return {
                camera: policy?.allowsFeature('camera'),
                microphone: policy?.allowsFeature('microphone'),
                geolocation: policy?.allowsFeature('geolocation'),
                clipboardWrite: policy?.allowsFeature('clipboard-write'),
            };
        });
        expect(features).toEqual({ camera: false, microphone: false, geolocation: false, clipboardWrite: true });
    });
});

test('the app CSP refuses embedding from another origin', async ({ page, baseURL }) => {
    const target = new URL('/settings', baseURL).href;
    // A second loopback port creates a separate origin without relying on Private Network Access.
    const parent = createServer((_req, response) => {
        response.writeHead(200, { 'Content-Type': 'text/html', 'Cache-Control': 'no-store' });
        response.end(`<!doctype html><html><body><iframe id="target" src="${target}"></iframe></body></html>`);
    });
    await new Promise<void>((resolve) => parent.listen(0, '127.0.0.1', resolve));
    try {
        let protectFrame = false;
        const deliveredPolicies: Array<string | undefined> = [];
        await page.route(target, async (route) => {
            const appResponse = await route.fetch();
            const headers = appResponse.headers();
            // Exercise the CSP on the real app HTML independently of the X-Frame-Options fallback.
            delete headers['x-frame-options'];
            if (!protectFrame) delete headers['content-security-policy'];
            await route.fulfill({ response: appResponse, headers: { ...headers, 'cache-control': 'no-store' } });
            deliveredPolicies.push(headers['content-security-policy']);
        });

        const embeddedApp = page.frameLocator('#target').locator('#root');
        await page.goto(`http://127.0.0.1:${(parent.address() as AddressInfo).port}/`);
        await expect(embeddedApp).toHaveCount(1);

        protectFrame = true;
        // Firefox may keep the blocked frame inaccessible to Playwright, so wait for the
        // browser's CSP diagnostic instead of querying the blocked document.
        await Promise.all([
            page.waitForEvent('console', (message) => {
                const text = message.text();
                return /frame-ancestors/i.test(text) && /blocked|refused|violat/i.test(text);
            }),
            page.reload(),
        ]);
        await expect.poll(() => deliveredPolicies).toEqual([undefined, "frame-ancestors 'none'"]);
    } finally {
        await new Promise<void>((resolve, reject) => parent.close((error) => error ? reject(error) : resolve()));
    }
});
