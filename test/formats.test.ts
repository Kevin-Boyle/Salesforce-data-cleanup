import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { applyFormat, listFormats } from '../src/app/formats.ts';
import { restoreChange } from '../src/app/restore.ts';
import { runScan } from '../src/app/scan.ts';
import { spellingOf, stateCode, writePhone } from '../src/rules/formats.ts';
import { field } from '../src/simulated/org.ts';
import { demoOrg } from '../src/simulated/data.ts';
import { idOf, rowsOf, startWorld, stateOf, type World } from './helpers.ts';

let world: World;
beforeEach(async () => { world = await startWorld(demoOrg()); });
afterEach(() => world.close());

const group = async (fieldName: string, code: string) => (await listFormats(world.app)).find((item) => item.fieldName === fieldName && item.code === code);
const texts = (name: string) => [...new Set(rowsOf(world.org, 'Account').map((row) => row[name]))];
const COUNTRY = { objectName: 'Account', fieldName: 'BillingCountry', code: 'US' } as const;

test('countries: changes the selected spellings, and a restore puts them back', async () => {
    const before = stateOf(world.org);
    assert.deepEqual((await group('BillingCountry', 'US'))!.spellings.map((item) => [item.spelling, item.count]), [['USA', 6], ['United States', 6], ['U.S.', 4]]);
    const result = await applyFormat(world.app, { ...COUNTRY, from: ['U.S.'], target: 'United States' });
    assert.deepEqual(result, { changed: 4, notes: [], left: 0 });
    assert.equal(texts('BillingCountry').includes('U.S.'), false);
    assert.equal(texts('BillingCountry').includes('USA'), true);
    assert.equal((await applyFormat(world.app, { ...COUNTRY, from: ['USA'], target: 'United States' })).changed, 6);
    assert.equal(await group('BillingCountry', 'US'), undefined);
    await restoreChange(world.app, 2);
    await restoreChange(world.app, 1);
    assert.deepEqual(stateOf(world.org), before);
});

test('phones: writes one form, and leaves numbers of other countries and extensions', async () => {
    const hidden = rowsOf(world.org, 'Account').find((row) => row.Name === 'Alder Supply')!;
    hidden.Phone = '(512) 555-0110 ext. 4';
    await runScan(world.app);
    const phones = (await group('Phone', '1'))!;
    const from = phones.spellings.map((item) => item.spelling);
    await applyFormat(world.app, { objectName: 'Account', fieldName: 'Phone', code: '1', from, target: '+1 303 555 0142' });
    assert.equal(hidden.Phone, '(512) 555-0110 ext. 4');
    assert.equal(world.org.get(idOf(world.org, 'Birch Supply'))!.Phone, '+1 512 555 0111');
    assert.equal(rowsOf(world.org, 'Account').filter((row) => /^\+1 \d{3} \d{3} \d{4}$/.test(String(row.Phone))).length > 10, true);
});

test('leaves a value that changed after the scan, and refuses a text that is not in the list', async () => {
    const row = rowsOf(world.org, 'Account').find((item) => item.BillingCountry === 'U.S.')!;
    row.BillingCountry = 'Mexico';
    const result = await applyFormat(world.app, { ...COUNTRY, from: ['U.S.'], target: 'USA' });
    assert.deepEqual([result.changed, result.left, row.BillingCountry], [3, 0, 'Mexico']);
    assert.match(result.notes[0]!, /1 values? changed after the last scan/);
    await assert.rejects(applyFormat(world.app, { ...COUNTRY, from: ['USA'], target: 'Mexico' }), /cannot use this value/);
    world.app.store.saveSettings({ ...world.app.store.settings(), changesEnabled: false });
    await assert.rejects(applyFormat(world.app, { ...COUNTRY, from: ['USA'], target: 'United States' }), /turned off|Turn on/i);
});

test('does not use country and state fields in an org with the lists of Salesforce', async () => {
    const org = demoOrg();
    const table = org.table('Account');
    for (const name of ['BillingCountryCode', 'BillingStateCode']) {
        table.fields.set(name, field(name, name, 'picklist'));
    }
    const other = await startWorld(org);
    try {
        const names = (await listFormats(other.app)).map((item) => item.fieldName);
        assert.deepEqual(names, ['Phone']);
    } finally {
        other.close();
    }
});

test('rules: uses the country to read a state and a phone number', () => {
    assert.deepEqual([stateCode('CA', 'USA'), stateCode('N.Y.', 'United States'), stateCode('WA', 'Australia'), stateCode('CA', null), stateCode('Bavaria', 'Germany')], ['US-CA', 'US-NY', 'AU-WA', null, null]);
    assert.equal(writePhone('303.555.0142', 'USA', '+13035550142'), '+13035550142');
    assert.equal(writePhone('303.555.0142', 'Germany', '+13035550142'), null);
    assert.equal(writePhone('+44 20 7946 0958', 'USA', '+13035550142'), null);
    assert.deepEqual(spellingOf('choice', 'Oil and gas', null, ['Oil & Gas', 'Retail']), { code: 'Oil & Gas', spelling: 'Oil and gas' });
    assert.equal(spellingOf('choice', 'Retail', null, ['Oil & Gas', 'Retail']), null);
});
