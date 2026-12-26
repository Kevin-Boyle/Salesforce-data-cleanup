import {
    createModel, setMaster, chooseRecord, typeValue, clearChoice, resultFor, groupOf, changesFor, problemsIn, requestFor
} from 'c/mergeModel';

const field = (name, more = {}) => ({ name, label: name, type: 'STRING', canEdit: true, isRequired: false, maxLength: 0, ...more });
const record = (id, values) => ({ id, name: id, version: `v-${id}`, values, names: {} });
const FIELDS = [
    field('Name', { isRequired: true, maxLength: 10 }), field('Phone'), field('ParentId'),
    field('BillingStreet'), field('BillingCity'), field('BillingState'), field('BillingStateCode'),
    field('HasOptedOutOfEmail', { type: 'BOOLEAN' }), field('CreatedDate', { canEdit: false })
];
const build = (a, b) => createModel(FIELDS, [record('a', { Name: 'A', HasOptedOutOfEmail: 'false', ...a }), record('b', { Name: 'B', HasOptedOutOfEmail: 'false', ...b })], 'a');
const find = (name) => FIELDS.find((item) => item.name === name);
const value = (model, name) => resultFor(model, find(name)).value;

describe('merge model', () => {
    it('keeps the values of the surviving record and fills its blanks', () => {
        const model = build({}, { Phone: '1' });
        expect(value(model, 'Name')).toBe('A');
        expect(changesFor(model)).toEqual({ Phone: '1' });
    });

    it('keeps each choice when the surviving record changes', () => {
        let model = build({ Phone: '1' }, { Phone: '2' });
        model = chooseRecord(model, 'Phone', 'a');
        model = typeValue(model, 'Name', 'Typed');
        model = setMaster(model, 'b');
        expect(changesFor(model)).toEqual({ Name: 'Typed', Phone: '1' });
    });

    it('uses the default of the new surviving record when there is no choice', () => {
        expect(changesFor(setMaster(build({ Phone: '1' }, { Phone: '2' }), 'b'))).toEqual({});
    });

    it('can clear a value and can go back to the default', () => {
        const cleared = typeValue(build({ Phone: '1' }, {}), 'Phone', '');
        expect(changesFor(cleared)).toEqual({ Phone: null });
        expect(changesFor(clearChoice(cleared, 'Phone'))).toEqual({});
    });

    it('does not mix the parts of two addresses', () => {
        expect(changesFor(build({ BillingCity: 'Oslo' }, { BillingStreet: '1 Main', BillingCity: 'Rome' }))).toEqual({});
        expect(changesFor(build({}, { BillingStreet: '1 Main', BillingCity: 'Rome' }))).toEqual({ BillingStreet: '1 Main', BillingCity: 'Rome' });
    });

    it('moves the state and its code together', () => {
        const model = build({ BillingState: 'Ohio', BillingStateCode: 'OH' }, { BillingState: 'Utah', BillingStateCode: 'UT' });
        expect(changesFor(chooseRecord(model, 'BillingState', 'b'))).toEqual({ BillingState: 'Utah', BillingStateCode: 'UT' });
    });

    it('does not send an old code with a typed state', () => {
        const model = build({}, { BillingState: 'Utah', BillingStateCode: 'UT' });
        expect(changesFor(typeValue(model, 'BillingState', 'Ohio'))).toEqual({ BillingState: 'Ohio' });
    });

    it('keeps an opt-out from any record', () => {
        expect(changesFor(build({}, { HasOptedOutOfEmail: 'true' }))).toEqual({ HasOptedOutOfEmail: 'true' });
    });

    it('does not fill the parent with a record from the merge', () => {
        expect(changesFor(build({}, { ParentId: 'a' }))).toEqual({});
    });

    it('reports values that stop the merge', () => {
        expect(problemsIn(build({}, {}))).toEqual([]);
        expect(problemsIn(typeValue(build({}, {}), 'Name', ''))).toHaveLength(1);
        expect(problemsIn(typeValue(build({}, {}), 'Name', 'more than ten'))).toHaveLength(1);
        expect(problemsIn(build({ ParentId: 'b' }, {}))).toHaveLength(1);
    });

    it('never changes a locked field', () => {
        const model = build({ CreatedDate: '1' }, { CreatedDate: '2' });
        expect(groupOf(model, find('CreatedDate'))).toBe('locked');
        expect(changesFor(chooseRecord(model, 'CreatedDate', 'b'))).toEqual({});
    });

    it('makes a request with the versions that the user saw', () => {
        const relations = [{ objectName: 'Contact', fieldName: 'AccountId' }, { objectName: 'X', fieldName: 'Y', problem: 'No' }];
        expect(requestFor(build({}, {}), 'Account', relations, [])).toEqual({
            objectName: 'Account', masterId: 'a', removeIds: ['b'], versions: { a: 'v-a', b: 'v-b' }, values: {}, redirects: [],
            linkedObjects: [{ objectName: 'Contact', fieldName: 'AccountId' }]
        });
    });
});
