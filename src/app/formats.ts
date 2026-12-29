/** Finds values that people wrote in more than one way, and writes them in one way. */
import { nameOfCode, OTHER_STYLE, PHONE_CODE, PHONE_STYLE_NAMES, spellingOf, writeAs, type FormatKind } from '../rules/formats.ts';
import { inSteps } from '../rules/pairs.ts';
import { UserError } from '../salesforce/errors.ts';
import { MAX_SAVE } from '../salesforce/client.ts';
import type { FieldDescribe, SObject } from '../salesforce/types.ts';
import type { App } from './app.ts';
import { fieldMap } from './records.ts';
import { refreshRecords } from './scan.ts';
import type { FieldChange } from './store.ts';
import type { FormatChange, FormatGroup, FormatResult } from './types.ts';
import { toText } from './values.ts';

interface FormatField {
    name: string;
    kind: FormatKind;
    /** The field with the country of the same address. States and phone numbers need it. */
    country: string | null;
}
type FormatObject = 'Account' | 'Contact';

const address = (prefix: string): FormatField[] => [
    { name: `${prefix}Country`, kind: 'country', country: null },
    { name: `${prefix}State`, kind: 'state', country: `${prefix}Country` }
];
export const FORMAT_FIELDS: Record<FormatObject, FormatField[]> = {
    Account: [...address('Billing'), ...address('Shipping'), { name: 'Phone', kind: 'phone', country: 'BillingCountry' }, { name: 'Industry', kind: 'choice', country: null }],
    Contact: [...address('Mailing'), { name: 'Phone', kind: 'phone', country: 'MailingCountry' }, { name: 'MobilePhone', kind: 'phone', country: 'MailingCountry' }]
};

export interface FormatRow {
    [column: string]: string;
    record_id: string;
    field_name: string;
    object_name: FormatObject;
    kind: FormatKind;
    code: string;
    spelling: string;
    text: string;
}

const choicesOf = (field: FieldDescribe | undefined) => (field?.picklistValues ?? []).filter((item) => item.active).map((item) => item.value);

/** Returns the fields that this user can change. */
async function availableFields(app: App, objectName: FormatObject): Promise<(FormatField & { choices: string[] })[]> {
    const known = await fieldMap(app, objectName);
    return FORMAT_FIELDS[objectName]
        .filter((field) => known.get(field.name)?.updateable)
        // With the state and country lists of Salesforce, each value has one spelling already.
        .filter((field) => (field.kind !== 'country' && field.kind !== 'state') || !known.has(`${field.name}Code`))
        .map((field) => ({ ...field, choices: field.kind === 'choice' ? choicesOf(known.get(field.name)) : [] }));
}

function rowOf(objectName: FormatObject, field: FormatField & { choices: string[] }, record: SObject): FormatRow | null {
    const text = toText(record[field.name]);
    const found = text === null ? null : spellingOf(field.kind, text, field.country && toText(record[field.country]), field.choices);
    return found && { record_id: record.Id, field_name: field.name, object_name: objectName, kind: field.kind, ...found, text: text! };
}

/** Returns the values that have more than one spelling in the org. */
export async function findFormats(app: App, records: Record<FormatObject, SObject[]>): Promise<FormatRow[]> {
    const result: FormatRow[] = [];
    for (const objectName of ['Account', 'Contact'] as const) {
        const fields = await availableFields(app, objectName);
        const groups = new Map<string, { rows: FormatRow[]; spellings: Set<string> }>();
        await inSteps(records[objectName], (record) => {
            for (const field of fields) {
                const row = rowOf(objectName, field, record);
                if (row) {
                    const name = `${field.name}:${row.code}`;
                    const group = groups.get(name) ?? { rows: [], spellings: new Set() };
                    group.rows.push(row);
                    group.spellings.add(row.spelling);
                    groups.set(name, group);
                }
            }
        });
        for (const { rows, spellings } of groups.values()) {
            // A value that is not in the list of the field is a problem even if it has one spelling.
            if (spellings.size > 1 || rows[0]!.kind === 'choice' || spellings.has(OTHER_STYLE)) {
                for (const row of rows) {
                    result.push(row);
                }
            }
        }
    }
    return result;
}

export function saveFormats(app: App, rows: FormatRow[]): void {
    app.store.run('DELETE FROM formats');
    app.store.put('formats', rows);
}

/** After a change of some records, corrects their rows. It does not add new rows. The next scan does this. */
export async function updateFormats(app: App, objectName: FormatObject, records: SObject[]): Promise<void> {
    const fields = await availableFields(app, objectName);
    app.store.together(() => {
        for (const record of records) {
            for (const old of app.store.all('SELECT field_name, code FROM formats WHERE record_id = ?', record.Id)) {
                const field = fields.find((item) => item.name === old.field_name);
                const row = field && rowOf(objectName, field, record);
                if (row?.code === old.code) {
                    app.store.put('formats', [row!]);
                } else {
                    app.store.run('DELETE FROM formats WHERE record_id = ? AND field_name = ?', record.Id, old.field_name);
                }
            }
        }
    });
}

export async function listFormats(app: App): Promise<FormatGroup[]> {
    const rows = app.store.all(`
        SELECT object_name, field_name, kind, code, spelling, COUNT(*) AS total, MIN(text) AS example
        FROM formats GROUP BY object_name, field_name, code, spelling ORDER BY total DESC, spelling`);
    const labels = { Account: await fieldMap(app, 'Account'), Contact: await fieldMap(app, 'Contact') };
    const groups = new Map<string, FormatGroup>();
    for (const row of rows) {
        const name = `${row.object_name}.${row.field_name}.${row.code}`;
        const objectName = row.object_name as FormatObject;
        const group: FormatGroup = groups.get(name) ?? {
            objectName, fieldName: row.field_name, label: labels[objectName].get(row.field_name)?.label ?? row.field_name,
            kind: row.kind, code: row.code, name: nameOfCode(row.kind, row.code), spellings: [], targets: []
        };
        group.spellings.push({ spelling: row.spelling, count: row.total, example: row.example });
        groups.set(name, group);
    }
    const order = [...FORMAT_FIELDS.Account, ...FORMAT_FIELDS.Contact].map((field) => field.name);
    const total = (group: FormatGroup) => group.spellings.reduce((sum, item) => sum + item.count, 0);
    return [...groups.values()]
        .map((group) => ({ ...group, targets: targetsOf(group) }))
        .filter((group) => group.spellings.some((item) => item.spelling !== group.targets[0]))
        .sort((a, b) => a.objectName.localeCompare(b.objectName) || order.indexOf(a.fieldName) - order.indexOf(b.fieldName) || total(b) - total(a));
}

/** The spelling that the org uses most often is first, because it needs the smallest number of changes. */
function targetsOf({ kind, code, name, spellings }: FormatGroup): string[] {
    const used = spellings.map((item) => item.spelling).filter((spelling) => spelling !== OTHER_STYLE);
    switch (kind) {
        case 'choice': return [code];
        case 'phone': return [...new Set([...used, ...PHONE_STYLE_NAMES])];
        case 'state': return [...new Set([...used, name, code.slice(3)])];
        case 'country': return [...new Set([...used, name])];
    }
}

/** Changes up to 200 values. Each call has its own entry in the change log. */
export function applyFormat(app: App, change: FormatChange): Promise<FormatResult> {
    return app.change(async () => {
        const { objectName, fieldName, code, from, target } = change;
        const group = (await listFormats(app)).find((item) => item.objectName === objectName && item.fieldName === fieldName && item.code === code);
        if (!group) {
            throw new UserError('These values are not in the list now. Open the page again.');
        }
        if (!group.targets.includes(target)) {
            throw new UserError(`The app cannot use this value: ${target}`);
        }
        const field = FORMAT_FIELDS[objectName as FormatObject].find((item) => item.name === fieldName)!;
        const spellings = JSON.stringify(from.filter((spelling) => spelling !== target));
        const which = 'FROM formats WHERE object_name = ? AND field_name = ? AND code = ? AND spelling IN (SELECT value FROM json_each(?))';
        const rows = app.store.all(`SELECT record_id, text ${which} ORDER BY record_id LIMIT ${MAX_SAVE}`, objectName, fieldName, code, spellings);
        const leave = (ids: string[]) => app.store.run('DELETE FROM formats WHERE field_name = ? AND record_id IN (SELECT value FROM json_each(?))', fieldName, JSON.stringify(ids));

        const names = ['Name', fieldName, ...(field.country ? [field.country] : [])];
        const records = await app.client.retrieve(objectName, rows.map((row) => row.record_id), names);
        const changes: (FieldChange & { name: string })[] = [];
        let changedLater = 0;
        rows.forEach((row, i) => {
            const record = records[i];
            const text = record ? toText(record[fieldName]) : null;
            const next = text === null || text !== row.text ? null : writeAs(field.kind, text, field.country && toText(record![field.country]), target);
            if (next === null) {
                changedLater++;
                leave([row.record_id]);
            } else {
                changes.push({ id: row.record_id, name: String(record!.Name), saved: { [fieldName]: next }, previous: { [fieldName]: text } });
            }
        });
        const results = await app.client.update(objectName, changes.map((item) => ({ Id: item.id, [fieldName]: item.saved[fieldName]! })), false);
        const done = changes.filter((_, i) => results[i]!.success);
        const failed = changes.filter((_, i) => !results[i]!.success);
        // Without this, the next call takes the same records again.
        leave(failed.map((item) => item.id));
        const notes = changes.flatMap((item, i) => (results[i]!.success ? [] : [`${item.name}: ${results[i]!.errors[0]?.message ?? 'Salesforce did not save it.'}`]));
        if (changedLater > 0) {
            notes.push(`${changedLater} values changed after the last scan, so the app did not change them.`);
        }
        if (done.length > 0) {
            const what = code === PHONE_CODE && field.kind === 'phone' ? `the form ${target}` : target;
            app.store.addLog('Update', 'Completed', objectName, null, `Change ${group.label} to ${what} on ${done.length} ${objectName === 'Account' ? 'accounts' : 'contacts'}`, app.user.userFullName, {
                notes, changes: done.map(({ id, saved, previous }) => ({ id, saved, previous }))
            });
            await refreshRecords(app, done.map((item) => item.id));
        }
        const left = app.store.one(`SELECT COUNT(*) AS total ${which}`, objectName, fieldName, code, spellings)!.total;
        return { changed: done.length, notes, left };
    });
}
