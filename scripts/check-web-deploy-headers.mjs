import { pathToFileURL } from 'node:url';
import { WEB_RESPONSE_SECURITY_HEADERS } from '../src/config/webSecurityPolicy.ts';

const paths = ['/', '/tasks', '/settings'];
const usage = '使い方 npm run --silent web:check:headers -- https://配信先ホスト （ローカルpreviewはHTTP可）';

function parseOrigin(input) {
    try {
        const url = new URL(input);
        if (url.href !== url.origin + '/') return null;
        const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
        return url.protocol === 'https:' || (loopback && url.protocol === 'http:') ? url : null;
    } catch {
        return null;
    }
}

function hasFrameAncestorsPolicy(value, expected) {
    // Keep CSP's ASCII whitespace and first-directive semantics within each enforced policy.
    return value.split(',').some((policy) => {
        const directive = policy.split(';')
            .filter((part) => !/[^\p{ASCII}]/u.test(part))
            .map((part) => part.replace(/[ \t\n\f\r]+/g, ' ').replace(/^ | $/g, '').toLowerCase())
            .find((part) => part.split(' ')[0] === 'frame-ancestors');
        return directive === expected;
    });
}

function isSingleHtmlContentType(value) {
    // Reject combined Content-Type fields while allowing commas in quoted parameters.
    return /^text\/html(?:[ \t]*;(?:[^",]|"(?:[^"\\]|\\.)*")*)?$/i.test(value ?? '');
}

export async function runWebHeaderCheck(args, { fetchPage = globalThis.fetch, write = console.log } = {}) {
    if (args.length === 1 && args[0] === '--help') {
        write(usage);
        return 0;
    }
    const origin = args.length === 1 ? parseOrigin(args[0]) : null;
    if (!origin) {
        write(usage);
        return 2;
    }

    let failed = false;
    for (const path of paths) {
        let response;
        try {
            response = await fetchPage(new URL(path, origin), {
                redirect: 'manual',
                credentials: 'omit',
                headers: { Accept: 'text/html' },
                signal: AbortSignal.timeout(8_000),
            });
        } catch {
            failed = true;
            write(path + ' 接続できませんでした');
            continue;
        }
        // The response body may be large or contain private information. Only check headers.
        await response.body?.cancel().catch(() => {});
        if (response.status !== 200 || !isSingleHtmlContentType(response.headers.get('content-type'))) {
            failed = true;
            write(path + ' HTTP ' + response.status + ' — HTMLの200応答が必要です');
            continue;
        }

        const differences = [];
        for (const [name, expected] of Object.entries(WEB_RESPONSE_SECURITY_HEADERS)) {
            const actual = response.headers.get(name);
            if (actual === null) differences.push(name + '（未設定）');
            else if (name === 'Content-Security-Policy' ? !hasFrameAncestorsPolicy(actual, expected) : actual !== expected) {
                differences.push(name + '（設定差分）');
            }
        }
        if (differences.length > 0) {
            failed = true;
            write(path + ' 要確認 — ' + differences.join('、'));
        } else {
            write(path + ' OK');
        }
    }
    return failed ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    process.exitCode = await runWebHeaderCheck(process.argv.slice(2));
}
