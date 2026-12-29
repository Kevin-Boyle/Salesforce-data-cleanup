/**
 * Holds the choices on the merge page. It has no link to Salesforce.
 *
 * All values are text or null, in the form that fieldText() makes.
 */
import type { FieldInfo, LinkedObject, MergeRequest, RecordData, Redirect, Relation } from '../app/types.ts';

export const TYPED = 'typed';

type Choice = { source: string; value?: string | null };

export interface MergeModel {
    fields: FieldInfo[];
    records: RecordData[];
    masterId: string;
    choices: Record<string, Choice>;
}

export interface FieldResult {
    /** The ID of the record that has the value, or TYPED. */
    source: string;
    value: string | null;
    isChosen: boolean;
}

const ADDRESS_PARTS = [
    'Street', 'City', 'State', 'PostalCode', 'Country', 'StateCode', 'CountryCode', 'Latitude', 'Longitude', 'GeocodeAccuracy'
];
/** The address of a lead has no word before the name of the part. */
const ADDRESS_NAMES = ['Billing', 'Shipping', 'Mailing', 'Other', ''];

/** If one of the records has an opt-out, the surviving record must keep it. */
const OPT_OUT_FIELDS = ['HasOptedOutOfEmail', 'HasOptedOutOfFax', 'DoNotCall'];

/** These fields point to records of the same object. */
export const PARENT_FIELDS = ['ParentId', 'ReportsToId'];

/** Salesforce checks that these fields agree, so they change together. */
const COMPANIONS = [['State', 'StateCode'], ['Country', 'CountryCode'], ['Latitude', 'Longitude', 'GeocodeAccuracy']];

const valueIn = (record: RecordData, name: string): string | null => record.values[name] || null;

function addressOf(name: string): string | null {
    return ADDRESS_NAMES.find((item) => name.startsWith(item) && ADDRESS_PARTS.includes(name.slice(item.length))) ?? null;
}

function companionsOf(name: string): string[] {
    const prefix = addressOf(name);
    if (prefix === null) {
        return [];
    }
    const part = name.slice(prefix.length);
    const group = COMPANIONS.find((items) => items.includes(part)) ?? [];
    return group.filter((item) => item !== part).map((item) => prefix + item);
}

function without(choices: MergeModel['choices'], names: string[]): MergeModel['choices'] {
    return Object.fromEntries(Object.entries(choices).filter(([name]) => !names.includes(name)));
}

export function createModel(fields: FieldInfo[], records: RecordData[], masterId: string): MergeModel {
    return { fields, records, masterId, choices: {} };
}

/** Changes the surviving record. Keeps each choice that the user made. */
export function setMaster(model: MergeModel, masterId: string): MergeModel {
    return { ...model, masterId };
}

export function chooseRecord(model: MergeModel, name: string, recordId: string): MergeModel {
    const choices = { ...model.choices };
    for (const item of [name, ...companionsOf(name)]) {
        if (model.fields.some((field) => field.name === item)) {
            choices[item] = { source: recordId };
        }
    }
    return { ...model, choices };
}

export function typeValue(model: MergeModel, name: string, value: string | null): MergeModel {
    // Salesforce finds the code from the typed name, so do not send an old code.
    const choices = without(model.choices, companionsOf(name));
    choices[name] = { source: TYPED, value: value || null };
    return { ...model, choices };
}

export function clearChoice(model: MergeModel, name: string): MergeModel {
    return { ...model, choices: without(model.choices, [name, ...companionsOf(name)]) };
}

export const masterOf = (model: MergeModel): RecordData => model.records.find((record) => record.id === model.masterId)!;
export const removedFrom = (model: MergeModel): RecordData[] => model.records.filter((record) => record.id !== model.masterId);

/** Returns the record that has the value to use when the user made no choice. */
function defaultSource(model: MergeModel, field: FieldInfo): RecordData {
    const master = masterOf(model);
    const others = removedFrom(model);
    const { name } = field;
    if (!field.canEdit) {
        return master;
    }
    if (OPT_OUT_FIELDS.includes(name)) {
        return [master, ...others].find((record) => valueIn(record, name) === 'true') ?? master;
    }
    const prefix = addressOf(name);
    if (prefix !== null) {
        // Use one full address. Parts of two addresses together are not a real address.
        const hasAddress = (record: RecordData) => ADDRESS_PARTS.some((part) => valueIn(record, prefix + part) !== null);
        return hasAddress(master) ? master : (others.find(hasAddress) ?? master);
    }
    if (valueIn(master, name) !== null) {
        return master;
    }
    const ids = model.records.map((record) => record.id);
    return others.find((record) => {
        const value = valueIn(record, name);
        return value !== null && !(PARENT_FIELDS.includes(name) && ids.includes(value));
    }) ?? master;
}

export function resultFor(model: MergeModel, field: FieldInfo): FieldResult {
    const choice = field.canEdit ? model.choices[field.name] : undefined;
    if (choice?.source === TYPED) {
        return { source: TYPED, value: choice.value ?? null, isChosen: true };
    }
    const record = model.records.find((item) => item.id === choice?.source) ?? defaultSource(model, field);
    return { source: record.id, value: valueIn(record, field.name), isChosen: choice !== undefined };
}

export type FieldGroup = 'different' | 'same' | 'locked';

/** Sorts a field into one of the three groups on the page. */
export function groupOf(model: MergeModel, field: FieldInfo): FieldGroup {
    if (!field.canEdit) {
        return 'locked';
    }
    const first = valueIn(model.records[0]!, field.name);
    return model.records.every((record) => valueIn(record, field.name) === first) ? 'same' : 'different';
}

/** Returns only the values that are different from the surviving record now. */
export function changesFor(model: MergeModel): Record<string, string | null> {
    const master = masterOf(model);
    const changes: Record<string, string | null> = {};
    for (const field of model.fields) {
        const { value } = resultFor(model, field);
        if (field.canEdit && value !== valueIn(master, field.name)) {
            changes[field.name] = value;
        }
    }
    // A typed state or country must not travel with the old code.
    for (const [name, choice] of Object.entries(model.choices)) {
        if (choice.source === TYPED) {
            companionsOf(name).filter((item) => !model.choices[item]).forEach((item) => delete changes[item]);
        }
    }
    return changes;
}

/** Returns a message for each problem that stops the merge. */
export function problemsIn(model: MergeModel): string[] {
    const ids = model.records.map((record) => record.id);
    return model.fields.filter((field) => field.canEdit).flatMap((field) => {
        const { value } = resultFor(model, field);
        const problems: string[] = [];
        if (field.isRequired && value === null) {
            problems.push(`${field.label} must have a value.`);
        }
        if (value !== null && field.maxLength > 0 && value.length > field.maxLength) {
            problems.push(`${field.label} can have ${field.maxLength} characters or fewer.`);
        }
        if (value !== null && PARENT_FIELDS.includes(field.name) && ids.includes(value)) {
            problems.push(`${field.label} points to a record in this merge. Clear it or select a different record.`);
        }
        return problems;
    });
}

export function requestFor(model: MergeModel, objectName: MergeRequest['objectName'], relations: Relation[], redirects: Redirect[]): MergeRequest {
    const linkedObjects: LinkedObject[] = relations
        .filter((relation) => !relation.problem)
        .map(({ objectName: child, fieldName }) => ({ objectName: child, fieldName }));
    return {
        objectName,
        masterId: model.masterId,
        removeIds: removedFrom(model).map((record) => record.id),
        versions: Object.fromEntries(model.records.map((record) => [record.id, record.version])),
        values: changesFor(model),
        redirects,
        linkedObjects
    };
}
