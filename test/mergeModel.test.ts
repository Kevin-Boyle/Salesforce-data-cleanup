import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { FieldInfo, RecordData, Relation } from '../src/app/types.ts';
import { changesFor, chooseRecord, clearChoice, createModel, groupOf, problemsIn, requestFor, resultFor, setMaster, typeValue, type MergeModel } from '../src/rules/merge.ts';

type Values = Record<string, string | null>;
const field = (name: string, more: Partial<FieldInfo> = {}): FieldInfo =>
    ({ name, label: name, type: 'string', canEdit: true, isRequired: false, maxLength: 0, lookupObject: null, choices: null, ...more });
const record = (id: string, values: Values): RecordData => ({ id, name: id, version: `v-${id}`, values, names: {} });
const FIELDS = [
    field('Name', { isRequired: true, maxLength: 10 }), field('Phone'), field('ParentId'), field('BillingStreet'), field('BillingCity'),
    field('BillingState'), field('BillingStateCode'), field('HasOptedOutOfEmail', { type: 'boolean' }), field('CreatedDate', { canEdit: false })
];
const build = (a: Values, b: Values) =>
    createModel(FIELDS, [record('a', { Name: 'A', HasOptedOutOfEmail: 'false', ...a }), record('b', { Name: 'B', HasOptedOutOfEmail: 'false', ...b })], 'a');
const find = (name: string) => FIELDS.find((item) => item.name === name)!;
const value = (model: MergeModel, name: string) => resultFor(model, find(name)).value;

test('keeps the values of the surviving record and fills its blanks', () => {
    const model = build({}, { Phone: '1' });
    assert.equal(value(model, 'Name'), 'A');
    assert.deepEqual(changesFor(model), { Phone: '1' });
});

test('keeps each choice when the surviving record changes', () => {
    const model = typeValue(chooseRecord(build({ Phone: '1' }, { Phone: '2' }), 'Phone', 'a'), 'Name', 'Typed');
    assert.deepEqual(changesFor(setMaster(model, 'b')), { Name: 'Typed', Phone: '1' });
    assert.deepEqual(changesFor(setMaster(build({ Phone: '1' }, { Phone: '2' }), 'b')), {});
});

test('can clear a value and can go back to the default', () => {
    const cleared = typeValue(build({ Phone: '1' }, {}), 'Phone', '');
    assert.deepEqual(changesFor(cleared), { Phone: null });
    assert.deepEqual(changesFor(clearChoice(cleared, 'Phone')), {});
});

test('does not mix the parts of two addresses', () => {
    assert.deepEqual(changesFor(build({ BillingCity: 'Oslo' }, { BillingStreet: '1 Main', BillingCity: 'Rome' })), {});
    assert.deepEqual(changesFor(build({}, { BillingStreet: '1 Main', BillingCity: 'Rome' })), { BillingStreet: '1 Main', BillingCity: 'Rome' });
});

test('moves the state and its code together', () => {
    const both = build({ BillingState: 'Ohio', BillingStateCode: 'OH' }, { BillingState: 'Utah', BillingStateCode: 'UT' });
    assert.deepEqual(changesFor(chooseRecord(both, 'BillingState', 'b')), { BillingState: 'Utah', BillingStateCode: 'UT' });
    const second = build({}, { BillingState: 'Utah', BillingStateCode: 'UT' });
    assert.deepEqual(changesFor(typeValue(second, 'BillingState', 'Ohio')), { BillingState: 'Ohio' });
});

test('keeps an opt-out from any record', () => {
    assert.deepEqual(changesFor(build({}, { HasOptedOutOfEmail: 'true' })), { HasOptedOutOfEmail: 'true' });
});

test('does not fill the parent with a record from the merge', () => {
    assert.deepEqual(changesFor(build({}, { ParentId: 'a' })), {});
});

test('reports values that stop the merge', () => {
    assert.deepEqual(problemsIn(build({}, {})), []);
    assert.equal(problemsIn(typeValue(build({}, {}), 'Name', '')).length, 1);
    assert.equal(problemsIn(typeValue(build({}, {}), 'Name', 'more than ten')).length, 1);
    assert.equal(problemsIn(build({ ParentId: 'b' }, {})).length, 1);
});

test('never changes a locked field', () => {
    const model = build({ CreatedDate: '1' }, { CreatedDate: '2' });
    assert.equal(groupOf(model, find('CreatedDate')), 'locked');
    assert.deepEqual(changesFor(chooseRecord(model, 'CreatedDate', 'b')), {});
});

test('makes a request with the versions that the user saw', () => {
    const relation = (objectName: string, fieldName: string, problem: string | null): Relation =>
        ({ objectName, fieldName, label: '', counts: [], canRedirect: true, problem });
    assert.deepEqual(requestFor(build({}, {}), 'Account', [relation('Contact', 'AccountId', null), relation('X', 'Y', 'No')], []), {
        objectName: 'Account', masterId: 'a', removeIds: ['b'], versions: { a: 'v-a', b: 'v-b' }, values: {}, redirects: [],
        linkedObjects: [{ objectName: 'Contact', fieldName: 'AccountId' }]
    });
});
