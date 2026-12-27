import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import type { Api } from '../src/app/api.ts';
import { AppServer } from '../src/app/server.ts';
import { Store } from '../src/app/store.ts';
import { UserError } from '../src/salesforce/errors.ts';

const folder = mkdtempSync(join(tmpdir(), 'cleanup-'));
const pages = join(folder, 'pages');
let server: AppServer;
let port = 0;
let key = '';

const api = {
    summary: async (...values: unknown[]) => values,
    listLog: async () => { throw new UserError('A message for the user.'); },
    listRuns: async () => { throw new Error('secret detail'); }
} as unknown as Api;

before(async () => {
    mkdirSync(pages);
    writeFileSync(join(pages, 'index.html'), 'the page');
    writeFileSync(join(folder, 'secret.html'), 'secret');
    server = new AppServer(api, pages);
    const url = new URL(await server.start(0));
    port = Number(url.port);
    key = url.searchParams.get('key')!;
});
after(() => {
    server.stop();
    rmSync(folder, { recursive: true });
});

function send(path: string, headers: Record<string, string> = {}, body?: string): Promise<{ status: number; text: string; headers: Record<string, unknown> }> {
    return new Promise((resolve, reject) => {
        const call = request({ host: '127.0.0.1', port, path, method: body === undefined ? 'GET' : 'POST', headers }, async (response) => {
            const parts: Buffer[] = [];
            for await (const part of response) {
                parts.push(part as Buffer);
            }
            resolve({ status: response.statusCode!, text: Buffer.concat(parts).toString(), headers: response.headers });
        });
        call.on('error', reject);
        call.end(body);
    });
}
const good = () => ({ cookie: `cleanup_${port}=${key}`, origin: `http://127.0.0.1:${port}`, 'content-type': 'application/json' });

test('the address with the key gives a cookie, and other addresses are refused', async () => {
    const first = await send(`/?key=${key}`);
    assert.equal(first.status, 303);
    assert.match(String(first.headers['set-cookie']), /HttpOnly; SameSite=Strict/);
    assert.equal((await send('/', { cookie: good().cookie })).text, 'the page');
    assert.equal((await send('/')).status, 403);
    assert.equal((await send('/?key=wrong')).status, 403);
});

test('refuses requests from other websites', async () => {
    assert.deepEqual(JSON.parse((await send('/api/summary', good(), '[1,"a"]')).text), [1, 'a']);
    assert.equal((await send('/api/summary', { ...good(), origin: 'https://evil.example' }, '[]')).status, 403);
    assert.equal((await send('/api/summary', { ...good(), 'content-type': 'text/plain' }, '[]')).status, 403);
    assert.equal((await send('/api/summary', { ...good(), host: 'evil.example' }, '[]')).status, 403);
    assert.equal((await send('/api/summary', { ...good(), cookie: '' }, '[]')).status, 403);
    assert.equal((await send('/api/summary', { cookie: good().cookie })).status, 403);
    assert.equal((await send('/api/constructor', good(), '[]')).status, 403);
});

test('shows errors for the user, and hides the details of other errors', async (context) => {
    context.mock.method(console, 'error', () => undefined);
    assert.deepEqual(await send('/api/listLog', good(), '[]').then(({ status, text }) => [status, JSON.parse(text).error]), [400, 'A message for the user.']);
    const hidden = await send('/api/listRuns', good(), '[]');
    assert.equal(hidden.status, 500);
    assert.equal(hidden.text.includes('secret'), false);
});

test('gives only files from the folder of the pages', async () => {
    for (const path of ['/../secret.html', '/%2e%2e/secret.html', '/..%2fsecret.html', '/package.json', '/none.js']) {
        assert.equal((await send(path, { cookie: good().cookie })).status, 404, path);
    }
});

test('the data file is private, and it keeps the data', () => {
    const file = join(folder, 'data', 'org.sqlite');
    const store = new Store(file);
    store.saveSettings({ ...store.settings(), activeDays: 30 });
    store.close();
    if (process.platform !== 'win32') {
        assert.equal(statSync(file).mode & 0o777, 0o600);
    }
    const again = new Store(file);
    assert.equal(again.settings().activeDays, 30);
    again.close();
});
