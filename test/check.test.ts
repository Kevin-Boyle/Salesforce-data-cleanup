import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { checkRows, MAX_ROWS } from '../src/app/check.ts';
import { mergeRecords } from '../src/app/merge.ts';
import { decodeText, guessColumns, makeCsv, parseCsv } from '../src/rules/csv.ts';
import { demoOrg } from '../src/simulated/data.ts';
import { idOf, requestLikePage, startWorld, type World } from './helpers.ts';

let world: World;
before(async () => { world = await startWorld(demoOrg()); });
after(() => world.close());

test('companies: finds existing accounts, and rows that are the same company', async () => {
    const results = await checkRows(world.app, 'Account', [
        { company: 'Pebblecrest Dairy LLC', website: 'https://www.pebblecrest.example/about' },
        { company: 'Quill Feather Labs' },
        { company: 'Brand New Company', website: 'brandnew.example' },
        { company: 'Brand New Company Inc', website: 'www.brandnew.example' }
    ]);
    assert.deepEqual(results.map((result) => [result.status, result.sameAs]), [['Likely', null], ['Possible', null], ['New', null], ['New', 2]]);
    assert.deepEqual(results[0]!.matches.map((match) => match.record.name).sort(), ['Pebblecrest Dairy', 'Pebblecrest Dairy, Inc.']);
});

test('people: looks in contacts and leads, and finds the account of the company', async () => {
    const [kate, milo, unknown] = await checkRows(world.app, 'Person', [
        { fullName: 'Kate Ruiz', email: 'KRuiz@northwindturbines.example' },
        { firstName: 'Milo', lastName: 'Trent', email: 'milo.trent@copperline.example' },
        { fullName: 'Una Vance', email: 'una@pebblecrest.example', company: 'Pebblecrest' }
    ]);
    assert.equal(kate!.status, 'Likely');
    assert.equal(kate!.matches.some((match) => match.record.objectName === 'Contact'), true);
    assert.deepEqual([milo!.status, milo!.matches[0]!.record.objectName], ['Likely', 'Lead']);
    assert.deepEqual([unknown!.status, unknown!.matches.length], ['New', 0]);
    assert.match(unknown!.account!.record.name, /Pebblecrest Dairy/);
});

test('uses the new data after a merge, and changes nothing in Salesforce', async () => {
    const row = { company: 'Tannery Row Leather', website: 'tanneryrow.example' };
    const changes = () => world.salesforce.requests.length;
    const start = changes();
    assert.equal((await checkRows(world.app, 'Account', [row]))[0]!.matches.length, 2);
    assert.equal(changes(), start);
    await mergeRecords(world.app, await requestLikePage(world.app, 'Account', [idOf(world.org, 'Tannery Row Leather'), idOf(world.org, 'Tannery Row Leather, Inc.')]));
    assert.deepEqual((await checkRows(world.app, 'Account', [row]))[0]!.matches.map((match) => match.record.name), ['Tannery Row Leather']);
});

test('refuses an empty file, a file that is too large, and a check before the first scan', async () => {
    await assert.rejects(checkRows(world.app, 'Account', []), /from 1 to/);
    await assert.rejects(checkRows(world.app, 'Account', Array.from({ length: MAX_ROWS + 1 }, () => ({ company: 'A' }))), /from 1 to/);
    const empty = await startWorld(demoOrg(), false);
    try {
        await assert.rejects(checkRows(empty.app, 'Account', [{ company: 'A' }]), /Start a scan/);
    } finally {
        empty.close();
    }
});

test('files: reads the forms that spreadsheets write', () => {
    assert.deepEqual(parseCsv('\uFEFFName,Note\r\n"Smith, Ltd","He said ""yes""\nand left"\r\n\r\nB,\r\n'), [['Name', 'Note'], ['Smith, Ltd', 'He said "yes"\nand left'], ['B', '']]);
    assert.deepEqual(parseCsv('Name;City\nA, B;Bonn'), [['Name', 'City'], ['A, B', 'Bonn']]);
    assert.deepEqual(parseCsv('Name\tCity\nA\tBonn'), [['Name', 'City'], ['A', 'Bonn']]);
    assert.equal(decodeText(new Uint8Array([0x5a, 0xfc, 0x72, 0x69, 0x63, 0x68]).buffer), 'Zürich');
    assert.equal(decodeText(new TextEncoder().encode('Zürich').buffer), 'Zürich');
    const lines = [['Name', 'Phone', 'Note'], ['A "B", C', '+1 303 555 0142', 'x\ny']];
    assert.deepEqual(parseCsv(makeCsv(lines)), lines);
});

test('files: finds the columns from their names', () => {
    assert.deepEqual(guessColumns('Account', ['Name', 'Web Site', 'Billing City', 'Phone #']), { company: 0, website: 1, phone: 3, city: 2 });
    assert.deepEqual(guessColumns('Person', ['First Name', 'Last Name', 'E-mail', 'Company Name']), { firstName: 0, lastName: 1, email: 2, company: 3 });
});
