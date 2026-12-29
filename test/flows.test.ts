import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { createApi } from '../src/app/api.ts';
import { deleteAccounts, exportAccounts, listAccounts, listPeople, nestAccount, reassignAccounts } from '../src/app/accounts.ts';
import { closeUnfinished, mergeRecords } from '../src/app/merge.ts';
import { decidePair, findRecords, listPairs } from '../src/app/pairs.ts';
import { countLinks, readLinkedRecords } from '../src/app/records.ts';
import { restoreChange } from '../src/app/restore.ts';
import { runScan } from '../src/app/scan.ts';
import type { MergeRequest } from '../src/app/types.ts';
import { csvCell } from '../src/rules/csv.ts';
import { find, idOf, requestLikePage, rowsOf, startWorld, stateOf, type World } from './helpers.ts';

let world: World;
beforeEach(async () => { world = await startWorld(); });
afterEach(() => world.close());

const FAST = { lookAgainMs: 1 };
const names = (objectName: 'Account' | 'Contact') => listPairs(world.app, { objectName }).rows.map((pair) => [pair.first.name, pair.second.name].sort().join(' / '));
const lastLog = () => world.app.store.one('SELECT * FROM log ORDER BY id DESC LIMIT 1')!;
const wind = () => [idOf(world.org, 'Northwind Turbines, Inc.'), idOf(world.org, 'Northwind Turbines')] as const;

/** Asks for the merge of the two Northwind accounts, and sends one opportunity to a different account. */
async function windRequest(): Promise<MergeRequest> {
    const [master, removed] = wind();
    const opportunity = rowsOf(world.org, 'Opportunity').find((row) => row.AccountId === removed)!;
    return requestLikePage(world.app, 'Account', [master, removed], { Description: 'Typed <text> & "marks"' }, [
        { objectName: 'Opportunity', fieldName: 'AccountId', recordId: opportunity.Id as string, newParentId: idOf(world.org, 'Saltmarsh Robotics') }
    ]);
}

test('scan: finds the pairs, the grades and the counts', () => {
    assert.deepEqual(names('Account'), [
        'Northwind Turbines / Northwind Turbines, Inc.', 'Harbor & Pine Logistics / Harbor & Pine Logistics Hamburg GmbH', 'Quill Feather Labs LLC / Quillfeather Labs'
    ]);
    assert.equal(names('Contact').includes('Kate Ruiz / Katherine Ruiz'), true);
    assert.equal(names('Contact').includes('Amir Dahl / Amir Dahl'), true);
    const rows = listAccounts(world.app, {}).rows;
    assert.equal(rows.length, 11);
    assert.deepEqual([rows[0]!.grade, rows.at(-1)!.name, rows.at(-1)!.grade], ['F', 'Harbor & Pine Logistics', 'A']);
    assert.equal(rows.at(-1)!.contacts, 10);
    const pair = listPairs(world.app, { objectName: 'Account' }).rows.find((row) => row.isFamily)!;
    assert.match(pair.first.name + pair.second.name, /Hamburg/);
});

test('scan: keeps decisions, and opens a dismissed pair again only with more evidence', async () => {
    const pair = listPairs(world.app, { objectName: 'Account' }).rows[1]!;
    decidePair(world.app, pair.id, 'Dismissed');
    await runScan(world.app);
    assert.equal(listPairs(world.app, { objectName: 'Account' }).total, 2);
    world.org.get(pair.first.id)!.Phone = world.org.get(pair.second.id)!.Phone = '+49 40 555 0199';
    await runScan(world.app);
    assert.equal(listPairs(world.app, { objectName: 'Account' }).total, 3);
});

test('scan: finds one person on two accounts that are duplicates, but not after you say that the accounts are different', async () => {
    const [first, second] = wind();
    world.org.add('Contact', { FirstName: 'Dana', LastName: 'Holt', AccountId: first, Email: 'dana.holt@northwindturbines.example' });
    world.org.add('Contact', { FirstName: 'Dana', LastName: 'Holt', AccountId: second, Email: 'dholt@mail.example' });
    await runScan(world.app);
    const pair = listPairs(world.app, { objectName: 'Contact', search: 'Dana' }).rows[0]!;
    assert.deepEqual(pair.reasons, ['Same name on two accounts that are possible duplicates']);
    decidePair(world.app, listPairs(world.app, { objectName: 'Account', search: 'Northwind' }).rows[0]!.id, 'Dismissed');
    await runScan(world.app);
    assert.equal(listPairs(world.app, { objectName: 'Contact', search: 'Dana' }).total, 0);
});

test('scan: an error keeps the results of the scan before', async () => {
    world.salesforce.faults = Array.from({ length: 9 }, () => ({ text: 'composite/sobjects/Contact', fault: 'lostBefore' as const }));
    await assert.rejects(runScan(world.app));
    assert.equal(world.app.scan!.isRunning, false);
    assert.match(world.app.scan!.error!, /did not answer/);
    assert.equal(listAccounts(world.app, {}).total, 11);
});

test('scan: keeps a change that you make during the scan', async () => {
    const [master, removed] = wind();
    const request = await requestLikePage(world.app, 'Account', [master, removed]);
    world.salesforce.delayMs = 10;
    const scan = runScan(world.app);
    while (world.app.scan!.step === 'Reading users' || world.app.scan!.step === 'Reading accounts') {
        await new Promise((resolve) => { setTimeout(resolve, 2); });
    }
    await mergeRecords(world.app, request);
    await scan;
    assert.equal(world.app.store.one('SELECT id FROM accounts WHERE id = ?', removed), undefined);
    assert.equal(names('Account').length, 2);
});

test('links: counts all objects, also custom objects and objects that refuse groups', async () => {
    const [master, removed] = wind();
    const links = await countLinks(world.app, 'Account', [master, removed]);
    const counts = Object.fromEntries(links.map((link) => [`${link.objectName}.${link.fieldName}`, link.counts]));
    assert.deepEqual(counts, {
        'AccountContactRelation.AccountId': [6, 2], 'Case.AccountId': [2, 0], 'Contact.AccountId': [6, 1], 'ContentDocumentLink.LinkedEntityId': [0, 1],
        'Opportunity.AccountId': [3, 1], 'Site_Visit__c.Client__c': [2, 0], 'Task.WhatId': [1, 1]
    });
    assert.equal(links.find((link) => link.objectName === 'ContentDocumentLink')!.canRedirect, false);
    assert.equal((await readLinkedRecords(world.app, 'Account', master, 'Site_Visit__c', 'Client__c'))[0]!.name, 'Visit 1 to Northwind Turbines, Inc.');
    await assert.rejects(readLinkedRecords(world.app, 'Account', master, 'User', 'Id FROM User'), /not available/);
});

test('merge: moves all links, saves the chosen values, and a restore puts everything back', async () => {
    const before = stateOf(world.org);
    const [master, removed] = wind();
    const outcome = await mergeRecords(world.app, await windRequest());
    assert.deepEqual(outcome, { status: 'Completed', notes: [], isMerged: true });
    const account = world.org.get(master)!;
    assert.deepEqual([account.Description, account.AnnualRevenue], ['Typed <text> & "marks"', 58_000_000]);
    assert.equal(world.org.get(removed), undefined);
    assert.equal(find(world.org, 'Contact', 'Kate Ruiz').AccountId, master);
    assert.equal(rowsOf(world.org, 'Opportunity').filter((row) => row.AccountId === idOf(world.org, 'Saltmarsh Robotics')).length, 1);
    assert.equal(rowsOf(world.org, 'AccountContactRelation').filter((row) => row.AccountId === master).length, 7);
    assert.equal(names('Account').length, 2);

    const restored = await restoreChange(world.app, lastLog().id);
    // Salesforce does not permit a change of the parent of a file link.
    assert.deepEqual(restored, { status: 'Check', notes: ['File Links: 1 stay on the surviving record. Salesforce does not let the app move them.'] });
    const after = stateOf(world.org);
    const files = after.ContentDocumentLink!;
    files[0]!.LinkedEntityId = removed;
    assert.deepEqual(after, before);
    await assert.rejects(restoreChange(world.app, lastLog().id), /cannot be restored/);
});

test('merge: a refused merge changes nothing', async () => {
    const request = await windRequest();
    const before = stateOf(world.org);
    // An invalid parent passes the checks of the app, but Salesforce refuses it in the merge.
    request.values.ParentId = '001000000000999AAA';
    const outcome = await mergeRecords(world.app, request, FAST);
    assert.equal(outcome.status, 'Failed');
    assert.match(outcome.notes[0]!, /^Nothing was changed\. /);
    assert.deepEqual(stateOf(world.org), before);
    assert.equal(lastLog().status, 'Failed');
});

test('merge: a refused redirect changes nothing', async () => {
    const request = await windRequest();
    const before = stateOf(world.org);
    request.redirects[0]!.newParentId = '001000000000999AAA';
    assert.equal((await mergeRecords(world.app, request, FAST)).status, 'Failed');
    assert.deepEqual(stateOf(world.org), before);
});

test('merge: finds the result if the answer of Salesforce is lost', async () => {
    const request = await windRequest();
    world.salesforce.faults = [{ text: '<merge>', fault: 'lostAfter' }];
    assert.equal((await mergeRecords(world.app, request, FAST)).status, 'Completed');
    assert.equal(world.org.get(request.removeIds[0]!), undefined);
});

test('merge: puts the steps back if the request is lost before Salesforce gets it', async () => {
    const request = await windRequest();
    const before = stateOf(world.org);
    for (const text of ['<merge>', 'composite/sobjects?ids=']) {
        world.salesforce.faults = [{ text, fault: 'lostBefore' }];
        const outcome = await mergeRecords(world.app, request, FAST);
        assert.equal(outcome.status, 'Check', text);
        assert.equal(outcome.isMerged, false);
        assert.deepEqual(stateOf(world.org), before);
    }
});

test('merge: stops if a record changed after the page opened', async () => {
    const request = await windRequest();
    const [master] = wind();
    world.org.update([{ attributes: { type: 'Account' }, Id: master, Phone: '1' }], true);
    await assert.rejects(mergeRecords(world.app, request), /changed after you opened this page/);
    assert.equal(lastLog(), undefined);
});

test('merge: stops for requests that are not safe', async () => {
    const request = await windRequest();
    const [master, removed] = wind();
    await assert.rejects(mergeRecords(world.app, { ...request, removeIds: [] }), /one or two/);
    await assert.rejects(mergeRecords(world.app, { ...request, removeIds: [master] }), /only one time/);
    await assert.rejects(mergeRecords(world.app, { ...request, values: { CreatedDate: '2020-01-01' } }), /cannot change this field/);
    await assert.rejects(mergeRecords(world.app, { ...request, values: { NumberOfEmployees: 'many' } }), /Enter a number/);
    await assert.rejects(mergeRecords(world.app, { ...request, values: { ParentId: removed } }), /points to a record in this merge/);
    await assert.rejects(mergeRecords(world.app, request, { maxLinked: 2 }), /more than 2 linked records/);
    world.app.store.saveSettings({ ...world.app.store.settings(), changesEnabled: false });
    await assert.rejects(mergeRecords(world.app, request), /turned off/);
    assert.equal(lastLog(), undefined);
});

test('merge: contacts keep an opt-out, and one merge can remove two contacts', async () => {
    const [kate, short] = [find(world.org, 'Contact', 'Katherine Ruiz').Id as string, find(world.org, 'Contact', 'Kate Ruiz').Id as string];
    const third = find(world.org, 'Contact', 'Ada Brook', { AccountId: wind()[0] }).Id as string;
    const outcome = await mergeRecords(world.app, await requestLikePage(world.app, 'Contact', [kate, short, third]));
    assert.equal(outcome.status, 'Completed');
    assert.equal(world.org.get(kate)!.HasOptedOutOfEmail, true);
    assert.equal(rowsOf(world.org, 'Task').filter((row) => row.WhoId === kate).length, 2);
    await restoreChange(world.app, lastLog().id);
    assert.equal(world.org.get(kate)!.HasOptedOutOfEmail, false);
    assert.equal(rowsOf(world.org, 'Task').filter((row) => row.WhoId === short).length, 1);
});

test('restore: keeps a change that a person made after the merge', async () => {
    const [master] = wind();
    await mergeRecords(world.app, await windRequest());
    world.org.update([{ attributes: { type: 'Account' }, Id: master, Description: 'A later change' }], true);
    const restored = await restoreChange(world.app, lastLog().id);
    assert.equal(restored.notes.some((note) => note.includes('Account Description')), true);
    assert.equal(world.org.get(master)!.Description, 'A later change');
    assert.equal(world.org.get(master)!.AnnualRevenue, null);
});

test('restore: changes nothing if the record is not in the Recycle Bin', async () => {
    await mergeRecords(world.app, await windRequest());
    const id = lastLog().id;
    world.org.table('Account').bin.clear();
    await assert.rejects(restoreChange(world.app, id), /Nothing was changed/);
    assert.equal(world.app.store.one('SELECT status FROM log WHERE id = ?', id)!.status, 'Completed');
});

test('start: marks a merge that did not finish', () => {
    world.app.store.addLog('Merge', 'Started', 'Account', null, 'Merge A into B', 'Robin', { notes: [] });
    closeUnfinished(world.app.store);
    assert.equal(lastLog().status, 'Check');
});

test('change log: removes the saved copies of the records when the restore period ended', async () => {
    await mergeRecords(world.app, await windRequest());
    const { id } = lastLog();
    const DAY = 86_400_000;
    assert.equal(world.app.store.endOldRestores(Date.now() + 14 * DAY), 0);
    assert.equal(JSON.parse(lastLog().details).merge.records.length, 2);
    assert.equal(world.app.store.endOldRestores(Date.now() + 16 * DAY), 1);
    const details = JSON.parse(lastLog().details);
    assert.equal(details.merge, undefined);
    assert.match(details.notes.at(-1), /restore period of 15 days ended/);
    assert.equal(lastLog().summary.startsWith('Merge Northwind Turbines'), true);
    await assert.rejects(restoreChange(world.app, id), /cannot be restored/);
    assert.equal(world.app.store.endOldRestores(Date.now() + 16 * DAY), 0);
});

test('change log: makes a file of all entries, and clears all entries except a change in progress', async () => {
    const api = createApi(world.app, undefined as never, undefined as never);
    await mergeRecords(world.app, await windRequest());
    world.app.store.addLog('Merge', 'Started', 'Account', null, '=Merge A into B', 'Robin', { notes: [] });
    const lines = (await api.exportLog()).trimEnd().split('\r\n');
    assert.equal(lines[0], '\uFEFFTime,Action,Result,Object,Record ID,Change,Notes,Person');
    assert.equal(lines.length, 3);
    assert.match(lines[1]!, /Merge,Completed,Account,001\w+,"Merge Northwind Turbines into Northwind Turbines, Inc\."/);
    assert.equal(lines[2]!.includes("'=Merge A into B"), true);
    assert.equal(lines.join('').includes('northwindturbines.example'), false, 'The file must not have copies of records');
    assert.equal(await api.clearLog(), 1);
    assert.deepEqual(world.app.store.all('SELECT status FROM log').map((row) => row.status), ['Started']);
    assert.equal(await api.clearLog(), 0);
});

test('nest: puts an account under a different account, but not in a circle', async () => {
    const parent = idOf(world.org, 'Harbor & Pine Logistics');
    const child = idOf(world.org, 'Harbor & Pine Logistics Hamburg GmbH');
    await nestAccount(world.app, child, parent, null);
    assert.equal(world.org.get(child)!.ParentId, parent);
    assert.equal(listPairs(world.app, { objectName: 'Account', status: 'Nested' }).total, 1);
    await assert.rejects(nestAccount(world.app, parent, child, null), /cannot be its own parent/);
    await assert.rejects(nestAccount(world.app, child, wind()[0], null), /parent changed/);
    await restoreChange(world.app, 1);
    assert.equal(world.org.get(child)!.ParentId, null);
});

test('owner: gives accounts to an active user, and can put the old owners back', async () => {
    const ids = [idOf(world.org, 'TBD'), idOf(world.org, 'Quillfeather Labs')];
    const [, sam, lee, jo] = rowsOf(world.org, 'User').map((row) => row.Id as string);
    await assert.rejects(reassignAccounts(world.app, ids, lee!), /active user/);
    assert.deepEqual(await reassignAccounts(world.app, ids, sam!), { changed: 2, notes: [] });
    assert.equal(world.org.get(ids[0]!)!.OwnerId, sam);
    assert.equal(listAccounts(world.app, { ownerId: sam }).total, 4);
    const restored = await restoreChange(world.app, lastLog().id);
    assert.equal(world.org.get(ids[1]!)!.OwnerId, jo);
    // The old owner of the first account is not active now, so Salesforce refuses it.
    assert.match(restored.notes[0]!, /1 records could not be changed back/);
    assert.equal(world.org.get(ids[0]!)!.OwnerId, sam);
});

test('delete: deletes only accounts that have no linked records', async () => {
    const ids = [idOf(world.org, 'asdf test'), idOf(world.org, 'Saltmarsh Robotics')];
    const result = await deleteAccounts(world.app, ids);
    assert.equal(result.changed, 1);
    assert.match(result.notes[0]!, /Saltmarsh Robotics was not deleted\. .*Contacts \(Account ID\): 1/);
    assert.equal(world.org.get(ids[0]!), undefined);
    assert.equal(listAccounts(world.app, {}).total, 10);
    await restoreChange(world.app, lastLog().id);
    assert.equal(listAccounts(world.app, { search: 'asdf' }).total, 1);
});

test('delete: keeps an account if the app cannot check an object', async () => {
    world.org.table('Case').counting = 'none';
    const result = await deleteAccounts(world.app, [idOf(world.org, 'asdf test')]);
    assert.equal(result.changed, 0);
    assert.match(result.notes[0]!, /could not check Cases/);
});

test('lists: filters accounts, people and records', () => {
    const lee = rowsOf(world.org, 'User')[2]!.Id as string;
    assert.equal(listAccounts(world.app, { grade: 'D,F', creatorId: lee, createdDays: 7 }).total, 4);
    assert.equal(listAccounts(world.app, { inactiveOwner: true }).total, 5);
    assert.equal(listAccounts(world.app, { search: '100%' }).total, 0);
    const people = listPeople(world.app, 7);
    assert.deepEqual([people[0]!.name, people[0]!.created, people[0]!.createdPoor, people[0]!.isActive], ['Lee Marsh', 4, 4, false]);
    assert.equal(people.find((person) => person.name === 'Robin Vale')!.created, 0);
    assert.equal(findRecords(world.app, 'Contact', 'ruiz').length, 2);
});

test('file for a spreadsheet: has all rows, and no cell runs as a formula', () => {
    const lines = exportAccounts(world.app, { grade: 'F' }).trimEnd().split('\r\n');
    assert.equal(lines.length, 1 + listAccounts(world.app, { grade: 'F' }).total);
    assert.equal(csvCell('=HYPERLINK("x")'), `"'=HYPERLINK(""x"")"`);
    assert.equal(csvCell(-5), '-5');
});
