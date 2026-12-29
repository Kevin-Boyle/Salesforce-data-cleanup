import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { listAccounts, listLoads, listPeople, listSources } from '../src/app/accounts.ts';
import { decidePair, listPairs } from '../src/app/pairs.ts';
import { writeReport } from '../src/app/report.ts';
import { runScan } from '../src/app/scan.ts';
import { findLoads } from '../src/rules/loads.ts';
import { demoOrg } from '../src/simulated/data.ts';
import { rowsOf, startWorld, type World } from './helpers.ts';

let world: World;
const folder = mkdtempSync(join(tmpdir(), 'report-'));
before(async () => { world = await startWorld(demoOrg()); });
after(() => {
    world.close();
    rmSync(folder, { recursive: true });
});

test('imports: finds the accounts that came together, and the filter shows them', () => {
    const [load, ...others] = listLoads(world.app, null);
    assert.equal(others.length, 0);
    assert.deepEqual([load!.creator, load!.accounts, load!.poor], ['Jo Castell', 12, 12]);
    const rows = listAccounts(world.app, { creatorId: load!.creatorId, from: load!.from, to: load!.to });
    assert.equal(rows.total, 12);
    assert.equal(rows.rows.every((row) => row.name.endsWith('Supply')), true);
    assert.equal(listLoads(world.app, 7).length, 0);
});

test('imports: a long import is one group, and a pause or a different user makes a new group', () => {
    const at = (creatorId: string, seconds: number) => ({ creatorId, created: new Date(Date.UTC(2026, 0, 1) + seconds * 1000).toISOString() });
    const list = (creatorId: string, count: number, start: number, step: number) => Array.from({ length: count }, (_, i) => at(creatorId, start + i * step));
    const loads = findLoads([...list('a', 30, 0, 50), ...list('a', 10, 5000, 1), ...list('a', 9, 9000, 1), ...list('b', 10, 9010, 1)]);
    assert.deepEqual(loads.map((load) => [load.creatorId, load.records.length]), [['a', 30], ['a', 10], ['b', 10]]);
});

test('sources: counts the accounts and copies for each source', () => {
    assert.deepEqual(listSources(world.app, null).map((row) => [row.source, row.accounts, row.copies]), [[null, 15, 4], ['Purchased List', 12, 0], ['Trade Show', 1, 0], ['Web', 1, 0]]);
    assert.equal(listAccounts(world.app, { source: '-' }).total, 15);
    assert.equal(listAccounts(world.app, { source: 'Purchased List' }).total, 12);
});

test('people: counts a copy for the person who created the newer account, until someone decides about the pair', () => {
    const copies = () => Object.fromEntries(listPeople(world.app, null).map((person) => [person.name, person.createdCopies]));
    assert.deepEqual([copies()['Lee Marsh'], copies()['Sam Okoro']], [4, 0]);
    decidePair(world.app, listPairs(world.app, { objectName: 'Account', search: 'Vellum' }).rows[0]!.id, 'Dismissed');
    assert.equal(copies()['Lee Marsh'], 3);
});

test('report: the second report has only what is new since the first one', async () => {
    const file = writeReport(world.app, folder);
    const first = readFileSync(file, 'utf8');
    assert.match(first, /New pairs of accounts that are likely duplicates: 3/);
    assert.match(first, /Jo Castell/);
    if (process.platform !== 'win32') {
        assert.equal(statSync(file).mode & 0o777, 0o600);
    }
    // A scan in the app between two reports does not hide the pair from the next report.
    const owner = rowsOf(world.org, 'User')[0]!.Id as string;
    for (const name of ['<b>Osprey</b> Optics', '<b>Osprey</b> Optics Inc']) {
        world.org.add('Account', { Name: name, Website: 'ospreyoptics.example', OwnerId: owner, CreatedById: owner });
    }
    await new Promise((resolve) => { setTimeout(resolve, 1100); });
    await runScan(world.app);
    await runScan(world.app);
    const second = readFileSync(writeReport(world.app, folder), 'utf8');
    assert.match(second, /New pairs of accounts that are likely duplicates: 1/);
    assert.match(second, /At the last report/);
    assert.equal(second.includes('<b>Osprey'), false);
    assert.match(second, /&#60;b&#62;Osprey/);
});
