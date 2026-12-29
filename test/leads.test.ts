import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { mergeRecords } from '../src/app/merge.ts';
import { decidePair, listPairs } from '../src/app/pairs.ts';
import { restoreChange } from '../src/app/restore.ts';
import { runScan } from '../src/app/scan.ts';
import type { PairKind } from '../src/app/types.ts';
import { demoOrg } from '../src/simulated/data.ts';
import { requestLikePage, rowsOf, startWorld, stateOf, type World } from './helpers.ts';

let world: World;
beforeEach(async () => { world = await startWorld(demoOrg()); });
afterEach(() => world.close());

const pairs = (objectName: PairKind, more = {}) => listPairs(world.app, { objectName, ...more }).rows;
const namesOf = (objectName: PairKind, more = {}) => pairs(objectName, more).map((pair) => `${pair.first.name} / ${pair.second.name}`).sort();

test('leads: finds duplicates, and leads that are contacts or belong to an account', () => {
    assert.deepEqual(namesOf('Lead'), ['Milo Trent / Milo Trent']);
    assert.deepEqual(namesOf('LeadMatch'), ['Harbor & Pine Logistics / Noor Sato', 'Katherine Ruiz / Katherine Ruiz', 'Northwind Turbines, Inc. / Katherine Ruiz']);
    const contact = pairs('LeadMatch').find((pair) => pair.first.objectName === 'Contact')!;
    assert.deepEqual(contact.reasons, ['Same email: kruiz@northwindturbines.example', 'Same name at the same company']);
});

test('leads: a merge moves the links and keeps an opt-out, and a restore puts everything back', async () => {
    const before = stateOf(world.org);
    const pair = pairs('Lead')[0]!;
    const removed = [pair.first.id, pair.second.id].find((id) => id !== pair.suggestedId)!;
    const { status } = await mergeRecords(world.app, await requestLikePage(world.app, 'Lead', [pair.suggestedId, removed]));
    assert.equal(status, 'Completed');
    const lead = world.org.get(pair.suggestedId)!;
    assert.deepEqual([lead.Phone, lead.Title, lead.City, lead.HasOptedOutOfEmail], ['512-555-0177', 'Owner', 'Austin', true]);
    assert.equal(rowsOf(world.org, 'Task').find((row) => row.Subject === 'Send the brochure')!.WhoId, pair.suggestedId);
    assert.deepEqual(namesOf('Lead'), []);
    await restoreChange(world.app, 1);
    assert.deepEqual(stateOf(world.org), before);
});

test('leads: a match that you refuse does not come back, and a converted lead is not in the list', async () => {
    const pair = pairs('LeadMatch').find((item) => item.second.name === 'Noor Sato')!;
    decidePair(world.app, pair.id, 'Dismissed');
    rowsOf(world.org, 'Lead').find((row) => row.LastName === 'Ruiz')!.IsConverted = true;
    await runScan(world.app);
    // The app shows the next account that is similar, but not the account that the user refused.
    assert.deepEqual(namesOf('LeadMatch'), ['Harbor & Pine Logistics Hamburg GmbH / Noor Sato']);
});

test('leads: a user who cannot read leads gets the other results', async () => {
    world.org.tables.delete('Lead');
    const other = await startWorld(world.org);
    try {
        assert.equal(listPairs(other.app, { objectName: 'Lead' }).total, 0);
        assert.equal(listPairs(other.app, { objectName: 'Account' }).total > 0, true);
    } finally {
        other.close();
    }
});

test('exact pairs: have the same name and domain, and no record of a different open pair', async () => {
    assert.deepEqual(namesOf('Account', { exactOnly: true }), [
        'Northwind Turbines, Inc. / Northwind Turbines', 'Pebblecrest Dairy / Pebblecrest Dairy, Inc.', 'Tannery Row Leather / Tannery Row Leather, Inc.', 'Vellum Paper Works / Vellum Paper Works, Inc.'
    ]);
    const owner = rowsOf(world.org, 'User')[0]!.Id as string;
    world.org.add('Account', { Name: 'Pebblecrest Dairy LLC', Website: 'pebblecrest.example', OwnerId: owner, CreatedById: owner });
    const vellum = rowsOf(world.org, 'Account').find((row) => row.Name === 'Vellum Paper Works, Inc.')!;
    vellum.BillingCountry = 'France';
    await runScan(world.app);
    assert.deepEqual(namesOf('Account', { exactOnly: true }), ['Northwind Turbines, Inc. / Northwind Turbines', 'Tannery Row Leather / Tannery Row Leather, Inc.']);
});
