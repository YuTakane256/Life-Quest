import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'vite';

// WebKit may upgrade subresource URLs under the app's CSP. Serve this isolated test over HTTPS.
const directory = mkdtempSync(join(tmpdir(), 'lifequest-web-security-'));
const keyFile = join(directory, 'key.pem');
const certFile = join(directory, 'cert.pem');
const https = (() => {
    try {
        execFileSync('openssl', [
            'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1',
            '-subj', '/CN=127.0.0.1', '-keyout', keyFile, '-out', certFile,
        ], { stdio: 'pipe' });
        return { key: readFileSync(keyFile), cert: readFileSync(certFile) };
    } finally {
        rmSync(directory, { recursive: true, force: true });
    }
})();

const server = await createServer({
    server: { host: '127.0.0.1', port: 4174, strictPort: true, https },
});
await server.listen();
