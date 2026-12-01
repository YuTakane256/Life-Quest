import { defineConfig, devices } from '@playwright/test';

const isWebParityRun = process.env.RUN_WEB_PARITY === '1';
const isWebSecurityRun = process.env.RUN_WEB_SECURITY === '1';
const baseURL = isWebSecurityRun ? 'https://127.0.0.1:4174' : 'http://127.0.0.1:4174';

export default defineConfig({
    testDir: './e2e',
    fullyParallel: true,
    forbidOnly: Boolean(process.env.CI),
    retries: process.env.CI ? 1 : 0,
    workers: process.env.CI ? 1 : undefined,
    reporter: process.env.CI ? 'line' : 'html',
    use: {
        baseURL,
        trace: 'retain-on-failure',
        screenshot: 'only-on-failure',
    },
    projects: [
        ...(isWebSecurityRun ? [
            {
                name: 'security-firefox',
                use: { ...devices['Desktop Firefox'], ignoreHTTPSErrors: true },
                testMatch: /security-headers\.spec\.ts$/,
            },
            {
                name: 'security-webkit',
                use: { ...devices['Desktop Safari'], ignoreHTTPSErrors: true },
                testMatch: /security-headers\.spec\.ts$/,
            },
        ] : []),
        {
            name: 'desktop-chromium',
            use: { ...devices['Desktop Chrome'] },
            testIgnore: /visual-parity\/.*\.spec\.ts/,
        },
        {
            name: 'mobile-chromium',
            use: { ...devices['Pixel 7'] },
            testIgnore: /visual-parity\/.*\.spec\.ts/,
        },
        {
            name: 'web-parity-390x844',
            testMatch: /visual-parity\/((tasks|remaining-pages)-web|web-spacing)\.spec\.ts/,
            testIgnore: process.env.RUN_WEB_PARITY === '1' ? undefined : /visual-parity\/.*\.spec\.ts/,
            use: {
                browserName: 'chromium',
                viewport: { width: 390, height: 844 },
                deviceScaleFactor: 1,
                colorScheme: 'dark',
                reducedMotion: 'reduce',
                timezoneId: 'Asia/Tokyo',
            },
        },
        {
            name: 'web-reference-402x874',
            testMatch: /visual-parity\/(paired-reference-web|battle-reference-web|rewards-reference-web)\.spec\.ts/,
            testIgnore: isWebParityRun ? undefined : /visual-parity\/.*\.spec\.ts/,
            use: {
                browserName: 'chromium',
                viewport: { width: 402, height: 874 },
                deviceScaleFactor: 1,
                reducedMotion: 'reduce',
                timezoneId: 'Asia/Tokyo',
            },
        },
        {
            name: 'web-responsive-showcase',
            testMatch: /visual-parity\/responsive-showcase-web\.spec\.ts/,
            testIgnore: isWebParityRun ? undefined : /visual-parity\/.*\.spec\.ts/,
            use: {
                browserName: 'chromium',
                deviceScaleFactor: 1,
                reducedMotion: 'reduce',
                timezoneId: 'Asia/Tokyo',
            },
        },
    ],
    webServer: {
        command: isWebSecurityRun
            ? 'node scripts/serve-web-security-test.mjs'
            : 'npm run dev -- --host 127.0.0.1 --port 4174',
        // Parity captures and security checks use the logged-out local experience,
        // regardless of credentials in a developer's shell or .env files.
        env: isWebParityRun || isWebSecurityRun
            ? { VITE_SUPABASE_URL: '', VITE_SUPABASE_ANON_KEY: '' }
            : undefined,
        url: new URL('/tasks', baseURL).href,
        ignoreHTTPSErrors: isWebSecurityRun,
        reuseExistingServer: !process.env.CI && !isWebParityRun && !isWebSecurityRun,
        timeout: 120_000,
        stdout: 'ignore',
        stderr: 'pipe',
    },
});
