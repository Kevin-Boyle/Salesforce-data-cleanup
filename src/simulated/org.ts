/**
 * A simulated Salesforce org in memory. It follows the Salesforce documentation for merge,
 * undelete, delete and field checks. It does not prove how a real org behaves.
 */
import type { FieldDescribe, ObjectDescribe, ObjectSummary, SaveResult } from '../salesforce/types.ts';
import { comparable, matches, parseQuery, QueryError, type Value } from './soql.ts';

export type Row = Record<string, Value>;

interface Table {
    name: string;
    label: string;
    labelPlural: string;
    prefix: string;
    fields: Map<string, FieldDescribe>;
    rows: Map<string, Row>;
    /** Records in the Recycle Bin. */
    bin: Map<string, Row>;
    /** Salesforce does not permit GROUP BY for some objects, and does not count some at all. */
    counting: 'all' | 'noGroups' | 'none';
}

class SaveError extends Error {
    readonly code: string;
    constructor(code: string, message: string) {
        super(message);
        this.code = code;
    }
}

export function field(name: string, label: string, type: string, more: Partial<FieldDescribe> = {}): FieldDescribe {
    return {
        name, label, type,
        length: { string: 255, url: 255, picklist: 255, textarea: 255, phone: 40, email: 80, reference: 18, id: 18 }[type] ?? 0,
        custom: name.endsWith('__c'), nillable: type !== 'boolean', updateable: true, createable: true, calculated: false,
        nameField: false, defaultedOnCreate: false, referenceTo: [], picklistValues: [], ...more
    };
}

export const locked = { updateable: false, createable: false } as const;
export const lookup = (name: string, label: string, to: string, more: Partial<FieldDescribe> = {}) =>
    field(name, label, 'reference', { referenceTo: [to], ...more });
export const picklist = (name: string, label: string, ...values: string[]) =>
    field(name, label, 'picklist', { picklistValues: values.map((value) => ({ active: true, label: value, value })) });

export const timeText = (time: number) => new Date(time).toISOString().replace('Z', '+0000');

export class SimulatedOrg {
    readonly tables = new Map<string, Table>();
    readonly name: string;
    /** The user that the app is signed in as. */
    userId = '';
    private lastId = 0;

    constructor(name: string) {
        this.name = name;
    }

    addObject(name: string, label: string, labelPlural: string, prefix: string, fields: FieldDescribe[], counting: Table['counting'] = 'all'): void {
        const all = [
            field('Id', `${label} ID`, 'id', { ...locked, nillable: false }),
            ...fields,
            field('CreatedDate', 'Created Date', 'datetime', { ...locked, nillable: false }),
            lookup('CreatedById', 'Created By ID', 'User', { ...locked, nillable: false }),
            field('LastModifiedDate', 'Last Modified Date', 'datetime', { ...locked, nillable: false }),
            field('SystemModstamp', 'System Modstamp', 'datetime', { ...locked, nillable: false }),
            field('IsDeleted', 'Deleted', 'boolean', locked)
        ];
        this.tables.set(name, {
            name, label, labelPlural, prefix, counting, fields: new Map(all.map((item) => [item.name, item])), rows: new Map(), bin: new Map()
        });
    }

    table(name: string): Table {
        const found = this.tables.get(name);
        if (!found) {
            throw new QueryError(`sObject type '${name}' is not supported.`, 'INVALID_TYPE');
        }
        return found;
    }

    /** Adds a record without checks. Sample data uses this. */
    add(name: string, values: Row, age = 0): string {
        const table = this.table(name);
        const id = table.prefix + String(++this.lastId).padStart(12, '0') + 'AAA';
        const time = timeText(Math.floor(Date.now() / 1000) * 1000 - age * 86_400_000);
        const row: Row = {};
        for (const item of table.fields.values()) {
            row[item.name] = item.type === 'boolean' ? false : null;
        }
        Object.assign(row, { Id: id, CreatedDate: time, LastModifiedDate: time, SystemModstamp: time, CreatedById: this.userId || null }, values);
        table.rows.set(id, row);
        this.setNames(table, row);
        if (name === 'Contact') {
            this.syncDirectRelation(row);
        }
        return id;
    }

    get(id: string): Row | undefined {
        return this.tableOf(id)?.rows.get(id);
    }

    private tableOf(id: string): Table | undefined {
        return [...this.tables.values()].find((table) => id.startsWith(table.prefix));
    }

    private setNames(table: Table, row: Row): void {
        if (table.name === 'Contact' || table.name === 'Lead') {
            row.Name = [row.FirstName, row.LastName].filter(Boolean).join(' ');
        }
    }

    /** Salesforce keeps one direct relation between a contact and its account. */
    private syncDirectRelation(contact: Row): void {
        const relations = this.tables.get('AccountContactRelation');
        if (!relations) {
            return;
        }
        for (const [id, row] of relations.rows) {
            const isOld = row.IsDirect === true || row.AccountId === contact.AccountId;
            if (row.ContactId === contact.Id && isOld) {
                relations.rows.delete(id);
            }
        }
        if (contact.AccountId) {
            this.add('AccountContactRelation', { AccountId: contact.AccountId, ContactId: contact.Id!, IsDirect: true });
        }
    }

    describe(name: string): ObjectDescribe {
        const table = this.table(name);
        const childRelationships = [...this.tables.values()].flatMap((child) =>
            [...child.fields.values()]
                .filter((item) => item.referenceTo.includes(name))
                .map((item) => ({ childSObject: child.name, field: item.name, deprecatedAndHidden: false }))
        );
        return { name, keyPrefix: table.prefix, fields: [...table.fields.values()], childRelationships };
    }

    summaries(): ObjectSummary[] {
        return [...this.tables.values()].map(({ name, label, labelPlural, prefix }) => ({
            name, label, labelPlural, keyPrefix: prefix, queryable: true, updateable: name !== 'User'
        }));
    }

    /** Runs a query. Returns the records, or only the number of records. */
    query(soql: string, includeDeleted: boolean): { records: Record<string, unknown>[]; total: number } {
        const query = parseQuery(soql);
        const table = this.table(query.objectName);
        const read = (row: Row) => (name: string): Value => {
            if (!table.fields.has(name)) {
                throw new QueryError(`No such column '${name}' on entity '${table.name}'.`, 'INVALID_FIELD');
            }
            return row[name] ?? null;
        };
        query.fields.forEach(read({}));
        const isCount = query.isCountOnly || query.countAs !== null;
        if (table.counting === 'none' || (table.counting === 'noGroups' && query.groupBy !== null)) {
            throw new QueryError(`${table.name} does not support this query.`);
        }
        const all = includeDeleted ? [...table.rows.values(), ...table.bin.values()] : [...table.rows.values()];
        let rows = all.filter((row) => matches(query.where, read(row)));
        if (query.orderBy.length > 0) {
            rows.sort((a, b) => {
                for (const { field: name, isDescending } of query.orderBy) {
                    const [first, second] = [comparable(read(a)(name)), comparable(read(b)(name))].map((value) => Number.isNaN(value) || value === null ? '' : value);
                    if (first !== second) {
                        return (first! < second! ? -1 : 1) * (isDescending ? -1 : 1);
                    }
                }
                return 0;
            });
        }
        const attributes = { type: table.name };
        if (query.groupBy !== null) {
            const groups = new Map<Value, number>();
            rows.forEach((row) => {
                const key = read(row)(query.groupBy!);
                groups.set(key, (groups.get(key) ?? 0) + 1);
            });
            const records = [...groups].map(([key, count]) => ({ attributes: { type: 'AggregateResult' }, [query.groupBy!]: key, [query.countAs!]: count }));
            return { records, total: records.length };
        }
        if (query.limit !== null) {
            rows = rows.slice(0, query.limit);
        }
        if (isCount) {
            return { records: [], total: rows.length };
        }
        return {
            records: rows.map((row) => ({ attributes, ...Object.fromEntries(query.fields.map((name) => [name, read(row)(name)])) })),
            total: rows.length
        };
    }

    retrieve(name: string, ids: string[], fields: string[]): (Record<string, unknown> | null)[] {
        const table = this.table(name);
        const unknown = fields.find((item) => !table.fields.has(item));
        if (unknown) {
            throw new QueryError(`No such column '${unknown}' on entity '${name}'.`, 'INVALID_FIELD');
        }
        return ids.map((id) => {
            const row = table.rows.get(id);
            return row ? { attributes: { type: name }, Id: id, ...Object.fromEntries(fields.map((item) => [item, row[item] ?? null])) } : null;
        });
    }

    private convert(info: FieldDescribe, value: unknown): Value {
        if (value === null || value === '' || value === undefined) {
            if (!info.nillable) {
                throw new SaveError('REQUIRED_FIELD_MISSING', `Required fields are missing: [${info.name}]`);
            }
            return null;
        }
        if (info.type === 'boolean') {
            return value === true || value === 'true';
        }
        if (['int', 'double', 'currency', 'percent'].includes(info.type)) {
            const number = Number(value);
            if (Number.isNaN(number)) {
                throw new SaveError('INVALID_TYPE_ON_FIELD_IN_RECORD', `${info.label}: value not of required type: ${value}`);
            }
            return number;
        }
        const text = String(value).trimEnd();
        if (info.type === 'reference') {
            const target = this.tableOf(text);
            const row = target?.rows.get(text);
            if (!target || !row || !info.referenceTo.includes(target.name)) {
                throw new SaveError('INVALID_CROSS_REFERENCE_KEY', `${info.label}: id value of incorrect type: ${text}`);
            }
            if (info.name === 'OwnerId' && row.IsActive === false) {
                throw new SaveError('INACTIVE_OWNER_OR_USER', 'operation performed with inactive user');
            }
        }
        if (info.length > 0 && text.length > info.length) {
            throw new SaveError('STRING_TOO_LONG', `${info.label}: data value too large (max length=${info.length})`);
        }
        return text;
    }

    private change(table: Table, row: Row, values: Record<string, unknown>): Row {
        const changed = { ...row };
        for (const [name, value] of Object.entries(values)) {
            const info = table.fields.get(name);
            if (!info || !info.updateable) {
                throw new SaveError('INVALID_FIELD_FOR_INSERT_UPDATE', `Unable to create/update fields: ${name}.`);
            }
            changed[name] = this.convert(info, value);
        }
        if (table.name === 'Account' && changed.ParentId) {
            this.checkParents(row.Id as string, changed.ParentId as string);
        }
        this.setNames(table, changed);
        this.touch(changed);
        return changed;
    }

    private touch(row: Row): void {
        // Salesforce saves whole seconds. Each change here is at least one second later than the last one.
        const before = Date.parse(String(row.LastModifiedDate).replace('+0000', 'Z'));
        const time = Math.max(Math.floor(Date.now() / 1000) * 1000, before + 1000);
        row.LastModifiedDate = timeText(time);
        row.SystemModstamp = timeText(time);
    }

    private checkParents(id: string, parentId: string): void {
        for (let current: Value | undefined = parentId; current; current = this.table('Account').rows.get(current as string)?.ParentId) {
            if (current === id) {
                throw new SaveError('CIRCULAR_DEPENDENCY', 'attempt to violate hierarchy constraints');
            }
        }
    }

    private put(table: Table, row: Row): void {
        const before = table.rows.get(row.Id as string);
        table.rows.set(row.Id as string, row);
        if (table.name === 'Contact' && before?.AccountId !== row.AccountId) {
            this.syncDirectRelation(row);
        }
    }

    /** Does the work for each item. If allOrNone is true and one item fails, it changes nothing. */
    private saveAll<T>(items: T[], allOrNone: boolean, work: (item: T) => string): SaveResult[] {
        const before = this.copy();
        const results = items.map((item): SaveResult => {
            try {
                return { id: work(item), success: true, errors: [] };
            } catch (error) {
                if (!(error instanceof SaveError)) {
                    throw error;
                }
                return { id: null, success: false, errors: [{ statusCode: error.code, message: error.message }] };
            }
        });
        if (allOrNone && results.some((result) => !result.success)) {
            this.putBack(before);
            return results.map((result) => result.success
                ? { id: null, success: false, errors: [{ statusCode: 'ALL_OR_NONE_OPERATION_ROLLED_BACK', message: 'Record rolled back because not all records were valid' }] }
                : result);
        }
        return results;
    }

    private copy(): Map<string, { rows: Map<string, Row>; bin: Map<string, Row> }> {
        const copyOf = (rows: Map<string, Row>) => new Map([...rows].map(([id, row]) => [id, { ...row }]));
        return new Map([...this.tables].map(([name, { rows, bin }]) => [name, { rows: copyOf(rows), bin: copyOf(bin) }]));
    }

    private putBack(before: ReturnType<SimulatedOrg['copy']>): void {
        for (const [name, { rows, bin }] of before) {
            Object.assign(this.table(name), { rows, bin });
        }
    }

    update(records: Record<string, any>[], allOrNone: boolean): SaveResult[] {
        return this.saveAll(records, allOrNone, ({ attributes, Id, ...values }) => {
            const table = this.table(attributes.type);
            const row = table.rows.get(Id);
            if (!row) {
                throw new SaveError('ENTITY_IS_DELETED', 'entity is deleted');
            }
            this.put(table, this.change(table, row, values));
            return Id;
        });
    }

    create(records: Record<string, any>[], allOrNone: boolean): SaveResult[] {
        return this.saveAll(records, allOrNone, ({ attributes, ...values }) => {
            const table = this.table(attributes.type);
            const row: Row = {};
            for (const [name, value] of Object.entries(values)) {
                const info = table.fields.get(name);
                if (!info || !info.createable) {
                    throw new SaveError('INVALID_FIELD_FOR_INSERT_UPDATE', `Unable to create/update fields: ${name}.`);
                }
                row[name] = this.convert(info, value);
            }
            const isRepeated = table.name === 'AccountContactRelation'
                && [...table.rows.values()].some((item) => item.AccountId === row.AccountId && item.ContactId === row.ContactId);
            if (isRepeated) {
                throw new SaveError('DUPLICATE_VALUE', 'This contact already has a relationship with this account.');
            }
            return this.add(table.name, row);
        });
    }

    remove(ids: string[], allOrNone: boolean): SaveResult[] {
        return this.saveAll(ids, allOrNone, (id) => {
            const table = this.tableOf(id);
            const row = table?.rows.get(id);
            if (!table || !row) {
                throw new SaveError('ENTITY_IS_DELETED', 'entity is deleted');
            }
            if (table.name === 'AccountContactRelation' && row.IsDirect) {
                throw new SaveError('INVALID_OPERATION', "You can't delete a direct relationship.");
            }
            this.moveToBin(table, row, null);
            return id;
        });
    }

    private moveToBin(table: Table, row: Row, masterId: string | null): void {
        const id = row.Id as string;
        table.rows.delete(id);
        table.bin.set(id, { ...row, IsDeleted: true, ...(table.fields.has('MasterRecordId') ? { MasterRecordId: masterId } : {}) });
    }

    undelete(ids: string[], allOrNone: boolean): SaveResult[] {
        return this.saveAll(ids, allOrNone, (id) => {
            const table = this.tableOf(id);
            const row = table?.bin.get(id);
            if (!table || !row) {
                throw new SaveError('UNDELETE_FAILED', 'Entity is not in the recycle bin');
            }
            table.bin.delete(id);
            const restored: Row = { ...row, IsDeleted: false, ...(table.fields.has('MasterRecordId') ? { MasterRecordId: null } : {}) };
            this.touch(restored);
            this.put(table, restored);
            return id;
        });
    }

    merge(objectName: string, masterId: string, removeIds: string[], values: Record<string, unknown>): SaveResult {
        const [result] = this.saveAll([masterId], true, () => {
            const table = this.table(objectName);
            const master = table.rows.get(masterId);
            const removed = removeIds.map((id) => table.rows.get(id));
            if (!master || removed.length < 1 || removed.length > 2 || removed.some((row) => !row) || removeIds.includes(masterId)) {
                throw new SaveError('INVALID_CROSS_REFERENCE_KEY', 'invalid cross reference id');
            }
            const changed = this.change(table, master, values);
            if (removeIds.includes(changed.ParentId as string) || removeIds.includes(changed.ReportsToId as string)) {
                throw new SaveError('CIRCULAR_DEPENDENCY', 'attempt to violate hierarchy constraints');
            }
            if (objectName === 'Account') {
                this.checkRepeatedRelations([masterId, ...removeIds]);
            }
            this.put(table, changed);
            for (const child of this.tables.values()) {
                for (const { name } of [...child.fields.values()].filter((item) => item.referenceTo.includes(objectName) && item.name !== 'MasterRecordId')) {
                    for (const row of [...child.rows.values()].filter((item) => removeIds.includes(item[name] as string))) {
                        if (child.name === 'AccountContactRelation' && row.IsDirect) {
                            continue;
                        }
                        const moved: Row = { ...row, [name]: masterId };
                        this.touch(moved);
                        this.put(child, moved);
                    }
                }
            }
            removed.forEach((row) => this.moveToBin(table, table.rows.get(row!.Id as string)!, masterId));
            return masterId;
        });
        return result!;
    }

    private checkRepeatedRelations(accountIds: string[]): void {
        const relations = [...(this.tables.get('AccountContactRelation')?.rows.values() ?? [])].filter((row) => accountIds.includes(row.AccountId as string));
        if (new Set(relations.map((row) => row.ContactId)).size < relations.length) {
            throw new SaveError('INVALID_OPERATION', 'You can\'t merge accounts that are related to the same contact. Remove the redundant account-contact relationship.');
        }
    }
}
