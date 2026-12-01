// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { build, createServer, preview, resolveConfig } from 'vite';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WEB_RESPONSE_SECURITY_HEADERS, staticSecurityHeaders, webSecurityHeadersPlugin } from './web-security-headers.ts';
import { runWebHeaderCheck } from './check-web-deploy-headers.mjs';

const fixture = mkdtempSync(join(tmpdir(), 'lifequest-web-headers-'));
const servers = {};
beforeAll(async () => {
    writeFileSync(join(fixture, 'index.html'), '<!doctype html><html><body>Header fixture</body></html>');
    const options = { configFile: false, root: fixture, logLevel: 'silent', plugins: [webSecurityHeadersPlugin()] };
    await build({ ...options, build: { outDir: join(fixture, 'dist') } });
    servers.dev = await createServer({ ...options, server: { host: '127.0.0.1', port: 0, strictPort: true } });
    await servers.dev.listen();
    servers.preview = await preview({ ...options, preview: { host: '127.0.0.1', port: 0, strictPort: true } });
}, 30_000);
afterAll(async () => {
    await servers.dev?.close();
    if (servers.preview) await new Promise((resolve, reject) => servers.preview.httpServer.close((error) => error ? reject(error) : resolve()));
    rmSync(fixture, { recursive: true, force: true });
});

describe.each(['dev', 'preview'])('%s actual response headers', (mode) => {
    it.each(['/', '/settings'])('%s receives the restrictive headers, including SPA fallback', async (path) => {
        const port = servers[mode].httpServer.address().port;
        const response = await fetch(`http://127.0.0.1:${port}${path}`);
        expect(response.status).toBe(200);
        for (const [name, value] of Object.entries(WEB_RESPONSE_SECURITY_HEADERS)) {
            expect(response.headers.get(name)).toBe(value);
        }
        expect(await response.text()).toContain('Header fixture');
    });
});
it('emits the same policy for static hosts without an environment value', () => {
    const output = readFileSync(join(fixture, 'dist/_headers'), 'utf8');
    expect(output).toBe(staticSecurityHeaders());
    expect(output.split('\n')[0]).toBe('/*');
    for (const [name, value] of Object.entries(WEB_RESPONSE_SECURITY_HEADERS)) expect(output).toContain(`  ${name}: ${value}\n`);
    expect(output).not.toMatch(/supabase|token|secret/i);
});
it.each(['vite.config.ts', 'vite.staging.config.ts'])('%s wires both development and preview protection', async (name) => {
    const config = await resolveConfig({ configFile: fileURLToPath(new URL(`../${name}`, import.meta.url)), envDir: false, logLevel: 'silent' }, 'serve');
    expect(config.server.headers).toMatchObject(WEB_RESPONSE_SECURITY_HEADERS);
    expect(config.preview.headers).toMatchObject(WEB_RESPONSE_SECURITY_HEADERS);
});

describe('deployment header check', () => {
    it('verifies the actual HTTP responses from a built preview, including both SPA routes', async () => {
        const write = vi.fn();
        const port = servers.preview.httpServer.address().port;
        expect(await runWebHeaderCheck([`http://127.0.0.1:${port}`], { write })).toBe(0);
        expect(write.mock.calls.flat().join('\n')).toMatch(/\/tasks.*OK/);
        expect(write.mock.calls.flat().join('\n')).toMatch(/\/settings.*OK/);
    });

    it('accepts an additional CSP policy and flags missing or conflicting headers by route', async () => {
        const secret = 'header-value-fixture';
        const fetchPage = vi.fn(async (url, options) => {
            expect(options).toMatchObject({ redirect: 'manual', credentials: 'omit', signal: expect.any(AbortSignal) });
            expect(new Headers(options.headers).has('Authorization')).toBe(false);
            expect(new Headers(options.headers).has('Cookie')).toBe(false);
            const headers = new Headers({
                ...WEB_RESPONSE_SECURITY_HEADERS,
                'Content-Type': 'text/html; charset="utf-8"; profile="example,fixture"',
                'Content-Security-Policy': "default-src 'self', script-src 'self'; frame-ancestors 'none'",
            });
            if (url.pathname === '/settings') {
                headers.delete('Permissions-Policy');
                headers.set('X-Frame-Options', secret);
            }
            return new Response('<html></html>', { headers });
        });
        const write = vi.fn();
        expect(await runWebHeaderCheck(['https://deploy-fixture.test'], { fetchPage, write })).toBe(1);
        expect(fetchPage.mock.calls.map(([url]) => url.pathname)).toEqual(['/', '/tasks', '/settings']);
        const output = write.mock.calls.flat().join('\n');
        expect(output).toContain('/tasks OK');
        expect(output).toMatch(/\/settings.*Permissions-Policy/);
        expect(output).toMatch(/\/settings.*X-Frame-Options/);
        expect(output).not.toContain(secret);
    });

    it.each([
        ["frame-ancestors 'self'; frame-ancestors 'none'", 'text/html'],
        ["frame-ancestors\u00a0'none'", 'text/html'],
        ["frame-ancestors 'none'", 'application/json'],
        ["frame-ancestors 'none'", 'text/html; charset=utf-8, application/json'],
    ])('rejects an ineffective CSP directive or a non-HTML response', async (csp, contentType) => {
        const fetchPage = vi.fn(async () => new Response(null, {
            headers: { ...WEB_RESPONSE_SECURITY_HEADERS, 'Content-Security-Policy': csp, 'Content-Type': contentType },
        }));
        expect(await runWebHeaderCheck(['https://deploy-fixture.test'], { fetchPage, write: vi.fn() })).toBe(1);
    });

    it('reports redirects and connection failures without printing destination URLs or errors', async () => {
        const secret = 'diagnostic-fixture';
        const fetchPage = vi.fn()
            .mockResolvedValueOnce(new Response(null, { status: 302, headers: { location: `https://${secret}.test/` } }))
            .mockRejectedValueOnce(new Error(secret))
            .mockResolvedValueOnce(new Response(null, { status: 404 }));
        const write = vi.fn();
        expect(await runWebHeaderCheck(['https://deploy-fixture.test'], { fetchPage, write })).toBe(1);
        const output = write.mock.calls.flat().join('\n');
        expect(output).toMatch(/\/ HTTP 302/);
        expect(output).toContain('/tasks');
        expect(output).toMatch(/\/settings HTTP 404/);
        expect(output).not.toContain(secret);
    });

    it.each([
        [], ['http://deploy-fixture.test'], ['https://user:pass@deploy-fixture.test'], ['https://deploy-fixture.test/?secret=x'],
        ['https://deploy-fixture.test/#fragment'], ['https://deploy-fixture.test/not-an-origin'], ['https://deploy-fixture.test', 'extra'],
    ].map((args) => [args]))('rejects invalid arguments before making requests', async (args) => {
        const fetchPage = vi.fn();
        const write = vi.fn();
        expect(await runWebHeaderCheck(args, { fetchPage, write })).toBe(2);
        expect(fetchPage).not.toHaveBeenCalled();
        expect(write.mock.calls.flat().join('\n')).not.toMatch(/deploy-fixture|user:pass|secret=x/);
    });
});
