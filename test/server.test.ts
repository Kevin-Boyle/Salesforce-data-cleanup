import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import type { Api } from '../src/app/api.ts';
import { AppServer } from '../src/app/server.ts';
import { Store, UPGRADES } from '../src/app/store.ts';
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

test('the address that the browser gets works one time', async () => {
    const { pathname, search } = new URL(server.addressForBrowser());
    assert.equal(search.includes(key), false);
    const first = await send(pathname + search);
    assert.equal(first.status, 303);
    assert.equal(String(first.headers['set-cookie']).startsWith(good().cookie), true);
    assert.equal((await send(pathname + search)).status, 403);
    assert.equal((await send(`/?key=${key}`)).status, 303, 'The address in the terminal must continue to work');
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

for (const version of [1, 2]) test(`the data file of version ${version} gets the new tables and keeps its data`, () => {
    const file = join(folder, 'data', `old-${version}.sqlite`);
    mkdirSync(join(folder, 'data'), { recursive: true });
    // Make the file with the steps that the old version had.
    const old = new DatabaseSync(file);
    old.exec(`${UPGRADES.slice(0, version).join('')} PRAGMA user_version = ${version};
        INSERT INTO settings (name, value) VALUES ('activeDays', '45');
        INSERT INTO accounts (id, name, created, score, letter, missing, contacts, opportunities) VALUES ('001', 'Old account', '2026-01-01T00:00:00.000Z', 10, 'F', '', 0, 0);
        INSERT INTO pairs (id, object_name, first_id, second_id, score, strength, reasons, is_family, status) VALUES ('p', 'Account', '001', '002', 90, 'Likely', 'Same name', 0, 'Dismissed');
        INSERT INTO log (at, person, action, object_name, summary, status, details) VALUES ('2026-01-01T00:00:00.000Z', 'Robin', 'Merge', 'Account', 'Merge A into B', 'Completed', '{"notes":[]}');`);
    old.close();

    const store = new Store(file);
    assert.equal(store.settings().activeDays, 45);
    const entry = store.one('SELECT summary, restore_ended FROM log')!;
    assert.deepEqual([entry.summary, entry.restore_ended], ['Merge A into B', 0]);
    assert.deepEqual({ ...store.one('SELECT status, is_exact, found FROM pairs')! }, { status: 'Dismissed', is_exact: 0, found: '' });
    assert.equal(store.one('SELECT source FROM accounts')!.source, null);
    assert.equal(store.lastReport, null);
    store.close();
    // The copy has the data from before the upgrade.
    assert.equal(existsSync(`${file}.version-${version}`), true);
    const copy = new DatabaseSync(`${file}.version-${version}`);
    assert.equal(copy.prepare('PRAGMA user_version').get()!.user_version, version);
    copy.close();
    if (process.platform !== 'win32') {
        assert.equal(statSync(`${file}.version-${version}`).mode & 0o777, 0o600);
    }
});

test('removed copies of records are not in any file', () => {
    const data = join(folder, 'erased');
    const file = join(data, 'org.sqlite');
    const store = new Store(file);
    const contents = () => readdirSync(data).map((name) => readFileSync(join(data, name), 'latin1')).join('');
    const add = () => store.addLog('Merge', 'Completed', 'Account', null, 'Merge A into B', 'Robin', { notes: [], sources: { text: 'private-value' } });
    const copy = `${file}.version-1`;

    add();
    assert.equal(contents().includes('private-value'), true);
    writeFileSync(copy, 'private-value');
    store.endOldRestores();
    assert.equal(existsSync(copy), true, 'A new copy must stay');
    const old = new Date(Date.now() - 16 * 86_400_000);
    utimesSync(copy, old, old);
    store.run('UPDATE log SET at = ?', old.toISOString());
    assert.equal(store.endOldRestores(), 1);
    assert.equal(contents().includes('private-value'), false);

    add();
    writeFileSync(copy, 'private-value');
    writeFileSync(join(data, 'other.sqlite.version-1'), 'a different org');
    assert.equal(store.clearLog(), 2);
    assert.equal(contents().includes('private-value'), false);
    assert.equal(existsSync(join(data, 'other.sqlite.version-1')), true);
    store.close();
});

test('the data files are private in a folder that other users can read', { skip: process.platform === 'win32' }, () => {
    const data = join(folder, 'shared');
    mkdirSync(data);
    chmodSync(data, 0o755);
    const store = new Store(join(data, 'org.sqlite'));
    store.saveSettings(store.settings());
    const names = readdirSync(data);
    assert.equal(names.length, 3);
    names.forEach((name) => assert.equal(statSync(join(data, name)).mode & 0o777, 0o600, name));
    store.close();
});

test('refuses the data file of a newer version, and does not change it', () => {
    const file = join(folder, 'data', 'new.sqlite');
    new Store(file).close();
    const newer = new DatabaseSync(file);
    newer.exec('PRAGMA user_version = 99;');
    newer.close();
    assert.throws(() => new Store(file), /newer version of this app/);
    const after = new DatabaseSync(file);
    assert.equal(after.prepare('PRAGMA user_version').get()!.user_version, 99);
    after.close();
});
