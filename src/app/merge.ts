/**
 * Merges accounts or contacts.
 *
 * Salesforce does the merge itself as one step: all of it, or none of it. The steps before the
 * merge are separate requests. Thus the app saves the old state first, and puts these steps back
 * if the merge fails.
 */
import { PARENT_FIELDS } from '../rules/merge.ts';
import { chunks, listOf, MAX_SAVE } from '../salesforce/client.ts';
import { messageOf, NoAnswerError, SalesforceError, UserError } from '../salesforce/errors.ts';
import type { FieldValue, SaveResult } from '../salesforce/types.ts';
import { checkIds, type App } from './app.ts';
import { checkLink, fieldMap, readRecords } from './records.ts';
import { refreshRecords } from './scan.ts';
import type { Details, Links, RemovedRelation, Store } from './store.ts';
import type { LogStatus, MergeOutcome, MergeRequest } from './types.ts';
import { isSameValue, toText, toValue } from './values.ts';

/** With more linked records than this, a merge can go over the limits of Salesforce. */
const MAX_LINKED = 9000;
const RELATION = 'AccountContactRelation';

export interface MergeOptions {
    maxLinked?: number;
    /** The time between two looks at the records, if Salesforce did not answer. */
    lookAgainMs?: number;
}

export async function mergeRecords(app: App, request: MergeRequest, options: MergeOptions = {}): Promise<MergeOutcome> {
    return app.change(async () => {
        await checkRequest(app, request);
        const allIds = [request.masterId, ...request.removeIds];
        const records = await readRecords(app, request.objectName, allIds);
        checkState(request, records.map(({ id, name, version }) => ({ id, name, version })), records[0]!.values);
        const links = await readLinks(app, request, options.maxLinked ?? MAX_LINKED);

        const merge = { request, records, links, removedRelations: [] as RemovedRelation[] };
        const details: Details = { notes: [], merge };
        const names = records.slice(1).map((record) => record.name).join(', ');
        const logId = app.store.addLog(
            'Merge', 'Started', request.objectName, request.masterId, `Merge ${names} into ${records[0]!.name}`, app.user.userFullName, details
        );
        let isMerged = false;
        const finish = (status: MergeOutcome['status'], notes: string[]): MergeOutcome => {
            details.notes = notes;
            app.store.changeLog(logId, status as LogStatus, details);
            return { status, notes, isMerged };
        };

        let failure: unknown = null;
        try {
            await applyRedirects(app, request);
            if (request.objectName === 'Account') {
                await removeRepeatedRelations(app, allIds, (removed) => {
                    // Save the list before the app removes them, so a restore can bring them back.
                    merge.removedRelations = removed;
                    app.store.changeLog(logId, 'Started', details);
                });
            }
            await checkAgain(app, request);
            await app.client.merge(request.objectName, request.masterId, request.removeIds, await typedValues(app, request));
            isMerged = true;
        } catch (error) {
            failure = error;
            if (error instanceof NoAnswerError) {
                isMerged = await wasMerged(app, request, options.lookAgainMs ?? 5000);
            }
        }
        if (!isMerged) {
            const problems = await undoSteps(app, details);
            const isKnown = !(failure instanceof NoAnswerError) && problems.length === 0;
            return isKnown
                ? finish('Failed', [`Nothing was changed. ${messageOf(failure)}`])
                : finish('Check', [messageOf(failure), ...problems, 'Look at the records in Salesforce before you try again.']);
        }
        const notes: string[] = [];
        try {
            notes.push(...(await findProblems(app, request)));
            app.store.removeRecords(request.removeIds);
            await refreshRecords(app, allIds);
        } catch (error) {
            notes.push(`The records are merged, but the app could not read them again. ${messageOf(error)}`);
        }
        return finish(notes.length === 0 ? 'Completed' : 'Check', notes);
    });
}

async function checkRequest(app: App, request: MergeRequest): Promise<void> {
    if (request.removeIds.length === 0 || request.removeIds.length > 2) {
        throw new UserError('Select one or two records to merge into the surviving record.');
    }
    checkIds(request.objectName, [request.masterId, ...request.removeIds], 3);
    const fields = await fieldMap(app, request.objectName);
    for (const [name, text] of Object.entries(request.values)) {
        const field = fields.get(name);
        if (!field?.updateable) {
            throw new UserError(`You cannot change this field: ${name}`);
        }
        if (Number.isNaN(toValue(field, text))) {
            throw new UserError(`Enter a number for ${field.label}.`);
        }
    }
    const links = [...request.linkedObjects];
    for (const item of request.redirects) {
        if (request.removeIds.includes(item.newParentId)) {
            throw new UserError('A linked record cannot move to a record that this merge removes.');
        }
        checkIds(request.objectName, [item.newParentId], 1);
        // The app must know the old place of a record that it moves.
        if (!links.some((link) => link.objectName === item.objectName && link.fieldName === item.fieldName)) {
            links.push({ objectName: item.objectName, fieldName: item.fieldName });
        }
    }
    for (const link of links) {
        await checkLink(app, request.objectName, link.objectName, link.fieldName);
    }
    request.linkedObjects = links;
}

function checkState(request: MergeRequest, records: { id: string; name: string; version: string }[], master: Record<string, string | null>): void {
    const changed = records.find((record) => Date.parse(record.version) !== Date.parse(request.versions[record.id] ?? ''));
    if (changed) {
        throw new UserError(`${changed.name} changed after you opened this page. Load it again.`);
    }
    for (const name of PARENT_FIELDS) {
        const parentId = name in request.values ? request.values[name] : master[name];
        if (parentId && [request.masterId, ...request.removeIds].includes(parentId)) {
            throw new UserError(`The surviving record points to a record in this merge. Clear or change ${name}.`);
        }
    }
}

/** The steps before the merge can take some seconds. Look one more time for a change by a different person. */
async function checkAgain(app: App, request: MergeRequest): Promise<void> {
    const ids = [request.masterId, ...request.removeIds];
    const records = await app.client.retrieve(request.objectName, ids, ['LastModifiedDate']);
    for (const [i, record] of records.entries()) {
        if (record === null) {
            throw new UserError('One of the records was removed.');
        }
        const isSame = Date.parse(String(record.LastModifiedDate)) === Date.parse(request.versions[ids[i]!] ?? '');
        // A redirect can start an automation that changes these records, so this is an error only without redirects.
        if (!isSame && request.redirects.length === 0) {
            throw new UserError('A record changed after you opened this page. Load it again.');
        }
    }
}

async function readLinks(app: App, request: MergeRequest, most: number): Promise<Links[]> {
    const result: Links[] = [];
    let total = 0;
    for (const { objectName, fieldName } of request.linkedObjects) {
        const byParent = new Map<string, string[]>();
        const records = await app.client.query(
            `SELECT Id, ${fieldName} FROM ${objectName} WHERE ${fieldName} IN ${listOf(request.removeIds)} LIMIT ${most + 1}`
        );
        for (const record of records) {
            const parentId = String(record[fieldName]);
            byParent.set(parentId, [...(byParent.get(parentId) ?? []), record.Id]);
        }
        total += records.length;
        if (total > most) {
            throw new UserError(`These records have more than ${most} linked records. The app cannot merge them safely in one step.`);
        }
        byParent.forEach((recordIds, parentId) => result.push({ objectName, fieldName, parentId, recordIds }));
    }
    return result;
}

async function typedValues(app: App, request: MergeRequest): Promise<Record<string, FieldValue>> {
    const fields = await fieldMap(app, request.objectName);
    return Object.fromEntries(Object.entries(request.values).map(([name, text]) => [name, toValue(fields.get(name)!, text)]));
}

function firstError(results: SaveResult[]): string | null {
    const errors = results.flatMap((result) => result.errors).filter((error) => error.statusCode !== 'ALL_OR_NONE_OPERATION_ROLLED_BACK');
    return results.every((result) => result.success) ? null : (errors[0]?.message ?? 'Salesforce did not save a record.');
}

function throwFirstError(results: SaveResult[]): void {
    const message = firstError(results);
    if (message !== null) {
        throw new SalesforceError('SAVE_FAILED', message);
    }
}

function byLink<T extends { objectName: string; fieldName: string }>(items: T[]): T[][] {
    const groups = new Map<string, T[]>();
    items.forEach((item) => {
        const key = `${item.objectName}.${item.fieldName}`;
        groups.set(key, [...(groups.get(key) ?? []), item]);
    });
    return [...groups.values()];
}

/** Moves the linked records that the user sent to a different record. */
async function applyRedirects(app: App, request: MergeRequest): Promise<void> {
    for (const items of byLink(request.redirects)) {
        const { objectName, fieldName } = items[0]!;
        const found = await app.client.queryByIds(items.map((item) => item.recordId), (list) => `SELECT Id, ${fieldName} FROM ${objectName} WHERE Id IN ${list}`);
        const parentOf = new Map(found.map((record) => [record.Id, String(record[fieldName])]));
        if (items.some((item) => !request.removeIds.includes(parentOf.get(item.recordId) ?? ''))) {
            throw new UserError('A linked record changed after you opened this page. Load it again.');
        }
        for (const part of chunks(items, MAX_SAVE)) {
            throwFirstError(await app.client.update(objectName, part.map((item) => ({ Id: item.recordId, [fieldName]: item.newParentId })), true));
        }
    }
}

/**
 * Salesforce does not merge two accounts that are related to the same contact. This removes the
 * extra relationships. The object is there only if contacts can have more than one account.
 */
async function removeRepeatedRelations(app: App, accountIds: string[], onFound: (removed: RemovedRelation[]) => void): Promise<void> {
    if (!(await app.client.allObjects()).has(RELATION)) {
        return;
    }
    // Direct relationships are first. Salesforce does not permit their removal.
    const relations = await app.client.query(
        `SELECT Id, AccountId, ContactId, IsDirect, Roles FROM ${RELATION} WHERE AccountId IN ${listOf(accountIds)} ORDER BY IsDirect DESC, CreatedDate`
    );
    const contacts = new Set<unknown>();
    const repeated = relations.filter((relation) => contacts.size === contacts.add(relation.ContactId).size);
    if (repeated.length === 0) {
        return;
    }
    onFound(repeated.map((item) => ({ accountId: String(item.AccountId), contactId: String(item.ContactId), roles: toText(item.Roles) })));
    for (const part of chunks(repeated.map((item) => item.Id), MAX_SAVE)) {
        throwFirstError(await app.client.remove(part, true));
    }
}

/** Finds the result of a merge that Salesforce did not answer. */
async function wasMerged(app: App, request: MergeRequest, lookAgainMs: number): Promise<boolean> {
    for (let look = 0; look < 3; look++) {
        await new Promise((resolve) => { setTimeout(resolve, look * lookAgainMs); });
        try {
            const removed = await app.client.query(
                `SELECT Id FROM ${request.objectName} WHERE Id IN ${listOf(request.removeIds)} AND IsDeleted = true AND MasterRecordId = '${request.masterId}'`,
                true
            );
            if (removed.length === request.removeIds.length) {
                return true;
            }
        } catch {
            // Look again. The connection can come back.
        }
    }
    return false;
}

/** Puts back the steps before a merge that failed. Returns the problems. */
async function undoSteps(app: App, details: Details): Promise<string[]> {
    const { request, links, removedRelations } = details.merge!;
    const problems: string[] = [];
    try {
        const back = await moveLinksBack(app, links, request.redirects.map((item) => item.newParentId), new Set(request.redirects.map((item) => item.recordId)));
        problems.push(...back.notes);
    } catch (error) {
        problems.push(`The app could not move ${request.redirects.length} linked records back. ${messageOf(error)}`);
    }
    problems.push(...(await restoreRelations(app, removedRelations)));
    return problems;
}

/**
 * Moves linked records back to their old parent, but only those that are still where the app put them.
 * @param only the records to move, or null for all
 */
export async function moveLinksBack(app: App, links: Links[], newParents: string[], only: Set<string> | null): Promise<{ moved: number; notes: string[] }> {
    const notes: string[] = [];
    let moved = 0;
    for (const { objectName, fieldName, parentId, recordIds } of links) {
        const wanted = only === null ? recordIds : recordIds.filter((id) => only.has(id));
        // Salesforce makes the direct relationship when the contact moves back.
        if (wanted.length === 0 || (only === null && objectName === RELATION)) {
            continue;
        }
        const label = (await app.client.allObjects()).get(objectName)?.labelPlural ?? objectName;
        if (!(await fieldMap(app, objectName)).get(fieldName)?.updateable) {
            notes.push(`${label}: ${wanted.length} stay on the surviving record. Salesforce does not let the app move them.`);
            continue;
        }
        const found = await app.client.queryByIds(wanted, (list) => `SELECT Id, ${fieldName} FROM ${objectName} WHERE Id IN ${list}`);
        const toMove = found.filter((record) => newParents.includes(String(record[fieldName])));
        const isBack = found.filter((record) => record[fieldName] === parentId).length;
        let failed = 0;
        for (const part of chunks(toMove, MAX_SAVE)) {
            const results = await app.client.update(objectName, part.map((record) => ({ Id: record.Id, [fieldName]: parentId })), false);
            failed += results.filter((result) => !result.success).length;
        }
        moved += toMove.length - failed;
        const elsewhere = wanted.length - toMove.length - isBack;
        if (elsewhere > 0) {
            notes.push(`${label}: ${elsewhere} moved or were removed after the merge, so the app did not move them.`);
        }
        if (failed > 0) {
            notes.push(`${label}: ${failed} could not move back.`);
        }
    }
    return { moved, notes };
}

export async function restoreRelations(app: App, removed: RemovedRelation[]): Promise<string[]> {
    if (removed.length === 0) {
        return [];
    }
    try {
        const now = await app.client.queryByIds(removed.map((item) => item.contactId), (list) => `SELECT AccountId, ContactId FROM ${RELATION} WHERE ContactId IN ${list}`);
        const missing = removed.filter((item) => !now.some((row) => row.AccountId === item.accountId && row.ContactId === item.contactId));
        let failed = 0;
        for (const part of chunks(missing, MAX_SAVE)) {
            const results = await app.client.create(RELATION, part.map((item) => ({ AccountId: item.accountId, ContactId: item.contactId, Roles: item.roles })), false);
            failed += results.filter((result) => !result.success).length;
        }
        return failed === 0 ? [] : [`${failed} account and contact relationships could not be restored.`];
    } catch (error) {
        return [`The app could not restore ${removed.length} account and contact relationships. ${messageOf(error)}`];
    }
}

/** Reads the records again. An automation in the org can change the result of a merge. */
async function findProblems(app: App, request: MergeRequest): Promise<string[]> {
    const left = await app.client.query(`SELECT Id FROM ${request.objectName} WHERE Id IN ${listOf(request.removeIds)}`);
    if (left.length > 0) {
        return ['Salesforce reported a merge, but a removed record is still there.'];
    }
    const names = Object.keys(request.values);
    if (names.length === 0) {
        return [];
    }
    const fields = await fieldMap(app, request.objectName);
    const [master] = await app.client.retrieve(request.objectName, [request.masterId], names);
    const different = names.filter((name) => !isSameValue(fields.get(name)!.type, toText(master?.[name]), request.values[name] ?? null));
    return different.length === 0
        ? []
        : [`The records are merged, but these fields have a different value than you chose: ${different.map((name) => fields.get(name)!.label).join(', ')}`];
}

/** At the start of the app, finds merges that did not finish because the app stopped. */
export function closeUnfinished(store: Store): void {
    for (const { id, details } of store.all("SELECT id, details FROM log WHERE status = 'Started'")) {
        const saved = JSON.parse(details) as Details;
        saved.notes = ['The app stopped during this change. Look at the records in Salesforce to see the result.'];
        store.changeLog(id, 'Check', saved);
    }
}
