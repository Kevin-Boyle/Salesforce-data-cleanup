/** Reads all fields and all linked records of accounts and contacts, for the merge page. */
import { chunks, inParallel, listOf, quote } from '../salesforce/client.ts';
import { SalesforceError, UserError } from '../salesforce/errors.ts';
import type { FieldDescribe, ObjectSummary } from '../salesforce/types.ts';
import { checkIds, type App } from './app.ts';
import type { FieldInfo, LinkedRecord, ObjectName, RecordData, Relation } from './types.ts';
import { toText } from './values.ts';

/** Salesforce makes these records itself. They follow their parent record. */
const SYSTEM_ENDINGS = ['History', 'Feed', 'Share', 'ChangeEvent', 'Tag'];
/** These types are groups of other fields, which are also in the list. */
const GROUP_TYPES = ['address', 'location'];

export async function fieldMap(app: App, objectName: string): Promise<Map<string, FieldDescribe>> {
    return new Map((await app.client.describe(objectName)).fields.map((field) => [field.name, field]));
}

export async function readFields(app: App, objectName: ObjectName): Promise<FieldInfo[]> {
    return (await app.client.describe(objectName)).fields
        .filter((field) => !GROUP_TYPES.includes(field.type))
        .map((field) => ({
            name: field.name,
            label: field.label,
            type: field.type,
            canEdit: field.updateable && !field.calculated,
            isRequired: !field.nillable && field.type !== 'boolean',
            maxLength: field.length,
            lookupObject: field.referenceTo[0] ?? null,
            choices: ['picklist', 'multipicklist'].includes(field.type)
                ? field.picklistValues.filter((item) => item.active).map(({ label, value }) => ({ label: label ?? value, value }))
                : null
        }));
}

export async function readRecords(app: App, objectName: ObjectName, ids: string[]): Promise<RecordData[]> {
    checkIds(objectName, ids, 200);
    const fields = await readFields(app, objectName);
    const found = await app.client.retrieve(objectName, ids, fields.map((field) => field.name));
    const lookups = fields.filter((field) => field.lookupObject !== null);
    const names = await readNames(app, found.flatMap((record) => lookups.map((field) => toText(record?.[field.name]))));
    return found.map((record, i) => {
        if (record === null) {
            throw new UserError(`A record was removed, or you cannot see it: ${ids[i]}`);
        }
        const values = Object.fromEntries(fields.map((field) => [field.name, toText(record[field.name])]));
        const linked = lookups.map((field) => [field.name, names.get(values[field.name] ?? '')]).filter(([, name]) => name !== undefined);
        return { id: record.Id, name: values.Name ?? record.Id, version: values.LastModifiedDate ?? '', values, names: Object.fromEntries(linked) };
    });
}

/** Returns the names of records of any object. A name that the user cannot read is not in the result. */
async function readNames(app: App, values: (string | null)[]): Promise<Map<string, string>> {
    const ids = [...new Set(values.filter((value) => value !== null))];
    const byPrefix = new Map([...(await app.client.allObjects()).values()].filter((item) => item.keyPrefix && item.queryable).map((item) => [item.keyPrefix, item.name]));
    const groups = new Map<string, string[]>();
    for (const id of ids) {
        const objectName = byPrefix.get(id.slice(0, 3));
        if (objectName) {
            groups.set(objectName, [...(groups.get(objectName) ?? []), id]);
        }
    }
    const queries = [...groups].flatMap(([objectName, group]) => chunks(group, 100).map((part) => `SELECT Id, Name FROM ${objectName} WHERE Id IN ${listOf(part)}`));
    const names = new Map<string, string>();
    for (const answer of await app.client.queryMany<{ Id: string; Name: string }>(queries)) {
        if (!(answer instanceof SalesforceError)) {
            answer.records.forEach((record) => names.set(record.Id, record.Name));
        }
    }
    return names;
}

interface Link {
    child: ObjectSummary;
    fieldName: string;
}

async function linksOf(app: App, objectName: ObjectName): Promise<Link[]> {
    const objects = await app.client.allObjects();
    const links = (await app.client.describe(objectName)).childRelationships
        .filter((item) => !item.deprecatedAndHidden && item.field && !SYSTEM_ENDINGS.some((ending) => item.childSObject.endsWith(ending)))
        .map((item) => ({ child: objects.get(item.childSObject), fieldName: item.field }))
        .filter((item): item is Link => item.child?.queryable === true);
    const unique = new Map(links.map((item) => [`${item.child.name}.${item.fieldName}`, item]));
    return [...unique.values()].sort((a, b) => a.child.label.localeCompare(b.child.label));
}

/**
 * Counts the linked records of each record, for all objects in the org. Returns only links that
 * have records, and links that the app could not count.
 */
export async function countLinks(app: App, objectName: ObjectName, ids: string[]): Promise<Relation[]> {
    checkIds(objectName, ids, 200);
    const links = await linksOf(app, objectName);
    const answers = await app.client.queryMany(links.map(({ child, fieldName }) =>
        `SELECT ${fieldName}, COUNT(Id) total FROM ${child.name} WHERE ${fieldName} IN ${listOf(ids)} GROUP BY ${fieldName}`
    ));
    const results = await inParallel(links.map((link, i) => ({ link, answer: answers[i]! })), 5, async ({ link, answer }) => {
        const { child, fieldName } = link;
        let counts: number[] | null;
        if (answer instanceof SalesforceError) {
            counts = await countOneByOne(app, link, ids);
        } else {
            const byId = new Map(answer.records.map((record) => [record[fieldName], Number(record.total)]));
            counts = ids.map((id) => byId.get(id) ?? 0);
        }
        const relation = { objectName: child.name, fieldName, label: child.labelPlural || child.label, counts: counts ?? [], canRedirect: false, problem: null };
        if (counts === null) {
            return { ...relation, problem: 'Salesforce does not let the app count these records.' };
        }
        if (counts.every((count) => count === 0)) {
            return null;
        }
        const field = (await fieldMap(app, child.name)).get(fieldName);
        if (!field || (!field.updateable && !field.createable)) {
            // Nobody can set this field. It is a copy of a different link, for example Task.AccountId.
            return null;
        }
        return { ...relation, label: `${relation.label} (${field.label})`, canRedirect: field.updateable && child.updateable };
    });
    return results.filter((item) => item !== null);
}

/** Salesforce does not permit groups for all objects. */
async function countOneByOne(app: App, { child, fieldName }: Link, ids: string[]): Promise<number[] | null> {
    const answers = await app.client.queryMany(ids.map((id) => `SELECT COUNT() FROM ${child.name} WHERE ${fieldName} = ${quote(id)}`));
    return answers.some((answer) => answer instanceof SalesforceError)
        ? null
        : answers.map((answer) => (answer as { totalSize: number }).totalSize);
}

/** Makes sure that this link is in the org. This also stops other text in a query. */
export async function checkLink(app: App, objectName: ObjectName, childName: string, fieldName: string): Promise<FieldDescribe> {
    const exists = (await app.client.describe(objectName)).childRelationships.some((item) => item.childSObject === childName && item.field === fieldName);
    const field = exists ? (await fieldMap(app, childName)).get(fieldName) : undefined;
    if (!field) {
        throw new UserError(`This link is not available: ${childName}.${fieldName}`);
    }
    return field;
}

/** Returns the first 200 linked records. */
export async function readLinkedRecords(app: App, objectName: ObjectName, id: string, childName: string, fieldName: string): Promise<LinkedRecord[]> {
    checkIds(objectName, [id], 1);
    await checkLink(app, objectName, childName, fieldName);
    const nameField = (await app.client.describe(childName)).fields.find((field) => field.nameField)?.name;
    const records = await app.client.query(
        `SELECT Id${nameField ? `, ${nameField}` : ''} FROM ${childName} WHERE ${fieldName} = ${quote(id)} LIMIT 200`
    );
    return records.map((record) => ({ id: record.Id, name: (nameField && toText(record[nameField])) || record.Id }));
}
