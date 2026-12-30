/**
 * Puts back a change from the change log.
 *
 * It does not go back in time. It keeps the changes that people made later, and it cannot stop
 * emails or automations that already ran.
 */
import { listOf } from '../salesforce/client.ts';
import { messageOf, UserError } from '../salesforce/errors.ts';
import type { App } from './app.ts';
import { moveLinksBack, restoreRelations } from './merge.ts';
import { fieldMap } from './records.ts';
import { refreshRecords } from './scan.ts';
import type { Details, FieldChange } from './store.ts';
import type { LogStatus, ObjectName, Outcome } from './types.ts';
import { isSameValue, toText, toValue } from './values.ts';

/** @param restoreEnded true if the restore period ended and the app removed its saved copies */
export function canRestore(action: string, status: LogStatus, restoreEnded: boolean): boolean {
    return action !== 'Restore' && !restoreEnded && (status === 'Completed' || status === 'Check');
}

export async function restoreChange(app: App, logId: number): Promise<Outcome> {
    return app.change(async () => {
        app.store.endOldRestores();
        const log = app.store.one('SELECT * FROM log WHERE id = ?', logId);
        if (!log || !canRestore(log.action, log.status, log.restore_ended === 1)) {
            throw new UserError('This change cannot be restored.');
        }
        const details = JSON.parse(log.details) as Details;
        const objectName = log.object_name as ObjectName;
        const notes: string[] = [];
        let touched: string[] = [];
        if (details.merge) {
            const { request, records, links, removedRelations } = details.merge;
            touched = [request.masterId, ...request.removeIds];
            await bringBack(app, objectName, request.removeIds, notes);
            // The records are back. From here, a problem gives a note, because the user must see what is done.
            await attempt(notes, async () => {
                await putBack(app, objectName, [{ id: request.masterId, saved: request.values, previous: records[0]!.values }], notes);
            });
            await attempt(notes, async () => {
                const newParents = [request.masterId, ...request.redirects.map((item) => item.newParentId)];
                notes.push(...(await moveLinksBack(app, links, newParents, null)).notes);
            });
            notes.push(...(await restoreRelations(app, removedRelations)));
        } else if (details.removedIds) {
            touched = details.removedIds;
            await bringBack(app, objectName, details.removedIds, notes);
        } else {
            const changes = details.changes ?? [];
            touched = changes.map((change) => change.id);
            await putBack(app, objectName, changes, notes);
        }
        const status = notes.length === 0 ? 'Completed' : 'Check';
        app.store.together(() => {
            app.store.changeLog(logId, 'Restored', details);
            app.store.addLog('Restore', status, objectName, log.record_id, `Restore: ${log.summary}`, app.user.userFullName, { notes });
        });
        await attempt(notes, () => refreshRecords(app, touched));
        return { status, notes };
    });
}

async function attempt(notes: string[], work: () => Promise<void>): Promise<void> {
    try {
        await work();
    } catch (error) {
        notes.push(messageOf(error));
    }
}

/** Brings records back from the Recycle Bin. Throws an exception if none came back. */
async function bringBack(app: App, objectName: ObjectName, ids: string[], notes: string[]): Promise<void> {
    const find = () => app.client.query(`SELECT Id FROM ${objectName} WHERE Id IN ${listOf(ids)}`);
    const there = new Set((await find()).map((record) => record.Id));
    const missing = ids.filter((id) => !there.has(id));
    if (missing.length === 0) {
        return;
    }
    const results = await app.client.undelete(missing, false);
    const failed = results.filter((result) => !result.success);
    const message = failed[0]?.errors[0]?.message ?? '';
    if (failed.length === missing.length) {
        throw new UserError(`Nothing was changed. Salesforce could not bring the records back. ${message}`);
    }
    if (failed.length > 0) {
        notes.push(`${failed.length} records could not come back. Look for them in the Recycle Bin. ${message}`);
    }
}

/** Puts back old values, but only where the field still has the value that the app saved. */
async function putBack(app: App, objectName: ObjectName, changes: FieldChange[], notes: string[]): Promise<void> {
    const fields = await fieldMap(app, objectName);
    const names = [...new Set(changes.flatMap((change) => Object.keys(change.saved)))];
    if (names.length === 0) {
        return;
    }
    const current = await app.client.retrieve(objectName, changes.map((change) => change.id), names);
    const updates: { Id: string }[] = [];
    let isRemoved = 0;
    const laterChanges = new Set<string>();
    changes.forEach((change, i) => {
        const record = current[i];
        if (!record) {
            isRemoved++;
            return;
        }
        const back = Object.keys(change.saved).filter((name) => {
            const field = fields.get(name)!;
            const isOurs = isSameValue(field.type, toText(record[name]), change.saved[name] ?? null);
            if (!isOurs) {
                laterChanges.add(field.label);
            }
            return isOurs;
        });
        if (back.length > 0) {
            updates.push({ Id: change.id, ...Object.fromEntries(back.map((name) => [name, toValue(fields.get(name)!, change.previous[name] ?? null)])) });
        }
    });
    if (isRemoved > 0) {
        notes.push(`${isRemoved} records are not in Salesforce now.`);
    }
    if (laterChanges.size > 0) {
        notes.push(`These fields changed again later, so the app did not put them back: ${[...laterChanges].join(', ')}`);
    }
    const failed = (await app.client.update(objectName, updates, false)).filter((result) => !result.success);
    if (failed.length > 0 && failed.length === changes.length) {
        throw new UserError(`Nothing was changed. ${failed[0]!.errors[0]?.message ?? ''}`);
    }
    if (failed.length > 0) {
        notes.push(`${failed.length} records could not be changed back. ${failed[0]!.errors[0]?.message ?? ''}`);
    }
}
