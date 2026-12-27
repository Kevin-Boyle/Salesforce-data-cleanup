/** Lists of accounts and people, and changes to accounts: nest, new owner, delete. */
import { GRADES } from '../rules/grades.ts';
import { pairKey } from '../rules/pairs.ts';
import { UserError } from '../salesforce/errors.ts';
import type { SaveResult } from '../salesforce/types.ts';
import { checkIds, type App } from './app.ts';
import { countLinks } from './records.ts';
import { refreshRecords } from './scan.ts';
import type { Row } from './store.ts';
import type { AccountFilters, AccountRow, ActionResult, Choice, Page, PersonRow } from './types.ts';
import { toText } from './values.ts';

export const PAGE_SIZE = 50;
const MAX_REASSIGN = 200;
const MAX_DELETE = 50;
const MAX_LEVELS = 50;
const DAY = 86_400_000;

const ORDERS = {
    worst: 'a.score, a.name, a.id',
    best: 'a.score DESC, a.name, a.id',
    name: 'a.name COLLATE NOCASE, a.id',
    newest: 'a.created DESC, a.id'
};

export const daysAgo = (days: number) => new Date(Date.now() - days * DAY).toISOString();

const SELECT = `
    SELECT a.*, o.name AS owner, o.is_active AS owner_is_active, c.name AS creator
    FROM accounts a LEFT JOIN users o ON o.id = a.owner_id LEFT JOIN users c ON c.id = a.creator_id`;

function conditions(filters: AccountFilters): { where: string; values: (string | number)[] } {
    const parts: string[] = [];
    const values: (string | number)[] = [];
    const add = (part: string, ...items: (string | number)[]) => {
        parts.push(part);
        values.push(...items);
    };
    if (filters.grade) {
        const letters = filters.grade.split(',').filter((letter) => (GRADES as readonly string[]).includes(letter));
        add(`a.letter IN (${letters.map(() => '?').join(', ')})`, ...letters);
    }
    if (filters.search?.trim()) {
        const text = `%${filters.search.trim().replace(/[\\%_]/g, (mark) => `\\${mark}`)}%`;
        add("(a.name LIKE ? ESCAPE '\\' OR a.website LIKE ? ESCAPE '\\')", text, text);
    }
    if (filters.ownerId) {
        add('a.owner_id = ?', filters.ownerId);
    }
    if (filters.creatorId) {
        add('a.creator_id = ?', filters.creatorId);
    }
    if (filters.createdDays) {
        add('a.created >= ?', daysAgo(filters.createdDays));
    }
    if (filters.inactiveOwner) {
        add('o.is_active = 0');
    }
    return { where: parts.length === 0 ? '' : ` WHERE ${parts.join(' AND ')}`, values };
}

const toRow = (row: Row): AccountRow => ({
    id: row.id,
    name: row.name,
    website: row.website,
    grade: row.letter,
    score: row.score,
    missing: row.missing,
    owner: row.owner,
    ownerIsActive: row.owner_is_active === 1,
    creator: row.creator,
    created: row.created,
    contacts: row.contacts,
    opportunities: row.opportunities
});

export function listAccounts(app: App, filters: AccountFilters): Page<AccountRow> {
    const { where, values } = conditions(filters);
    const order = ORDERS[filters.order ?? 'worst'] ?? ORDERS.worst;
    const skip = Math.max(0, Math.trunc(filters.page ?? 0)) * PAGE_SIZE;
    return {
        rows: app.store.all(`${SELECT}${where} ORDER BY ${order} LIMIT ${PAGE_SIZE} OFFSET ?`, ...values, skip).map(toRow),
        total: app.store.one(`SELECT COUNT(*) AS total FROM accounts a LEFT JOIN users o ON o.id = a.owner_id${where}`, ...values)!.total
    };
}

/** Makes a file for a spreadsheet with all accounts that the filters select. */
export function exportAccounts(app: App, filters: AccountFilters): string {
    const { where, values } = conditions(filters);
    const order = ORDERS[filters.order ?? 'worst'] ?? ORDERS.worst;
    const rows = app.store.all(`${SELECT}${where} ORDER BY ${order}`, ...values);
    const lines = rows.map((row) => [
        row.name, row.letter, row.score, row.missing, row.website, row.city, row.owner, row.creator, row.created.slice(0, 10),
        row.contacts, row.opportunities, `${app.instanceUrl}/${row.id}`
    ]);
    const header = [
        'Account', 'Grade', 'Score', 'Missing', 'Website', 'Location', 'Owner', 'Created by', 'Created', 'Contacts', 'Opportunities', 'Link'
    ];
    return `\uFEFF${[header, ...lines].map((line) => line.map(csvCell).join(',')).join('\r\n')}\r\n`;
}

/** A spreadsheet runs a cell that starts with one of these marks as a formula. The quotation mark stops this. */
export function csvCell(value: unknown): string {
    const text = String(value ?? '');
    const safe = typeof value === 'string' && /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
    return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

export function listPeople(app: App, days: number | null): PersonRow[] {
    const since = days ? daysAgo(days) : '';
    return app.store.all(`
        SELECT u.id, u.name, u.is_active, IFNULL(c.total, 0) AS created, IFNULL(c.poor, 0) AS created_poor, c.score AS created_score,
            IFNULL(o.total, 0) AS owned, IFNULL(o.poor, 0) AS owned_poor
        FROM users u
        LEFT JOIN (
            SELECT creator_id, COUNT(*) AS total, SUM(letter IN ('D', 'F')) AS poor, AVG(score) AS score
            FROM accounts WHERE created >= ? GROUP BY creator_id
        ) c ON c.creator_id = u.id
        LEFT JOIN (
            SELECT owner_id, COUNT(*) AS total, SUM(letter IN ('D', 'F')) AS poor FROM accounts GROUP BY owner_id
        ) o ON o.owner_id = u.id
        WHERE c.total > 0 OR o.total > 0
        ORDER BY created DESC, owned DESC, u.name`, since
    ).map((row) => ({
        id: row.id,
        name: row.name,
        isActive: row.is_active === 1,
        created: row.created,
        createdPoor: row.created_poor,
        createdScore: row.created_score === null ? null : Math.round(row.created_score),
        owned: row.owned,
        ownedPoor: row.owned_poor
    }));
}

/** Lists the people who can own an account. */
export function listOwners(app: App): Choice[] {
    return app.store.all('SELECT id, name FROM users WHERE is_active = 1 ORDER BY name COLLATE NOCASE').map((row) => ({ value: row.id, label: row.name }));
}

const failuresIn = (results: SaveResult[], names: string[]) =>
    results.flatMap((result, i) => (result.success ? [] : [`${names[i]}: ${result.errors[0]?.message ?? 'Salesforce did not save it.'}`]));

/**
 * Puts one account under a different account.
 * @param currentParentId the parent that the user saw. The change stops if it is different now.
 */
export function nestAccount(app: App, childId: string, parentId: string, currentParentId: string | null): Promise<ActionResult> {
    return app.change(async () => {
        checkIds('Account', [childId, parentId], 2);
        const [child, parent] = await app.client.retrieve('Account', [childId, parentId], ['Name', 'ParentId']);
        if (!child || !parent) {
            throw new UserError('One of the accounts was removed.');
        }
        if (toText(child.ParentId) !== currentParentId) {
            throw new UserError('The parent changed after you opened this page. Load it again.');
        }
        let above = toText(parent.ParentId);
        for (let level = 0; above !== null; level++) {
            if (above === childId) {
                throw new UserError(`${parent.Name} is already under ${child.Name}. An account cannot be its own parent.`);
            }
            if (level === MAX_LEVELS) {
                throw new UserError('This account hierarchy has too many levels to check.');
            }
            const [next] = await app.client.retrieve('Account', [above], ['ParentId']);
            above = toText(next?.ParentId);
        }
        const failures = failuresIn(await app.client.update('Account', [{ Id: childId, ParentId: parentId }], true), [String(child.Name)]);
        if (failures.length > 0) {
            throw new UserError(failures[0]);
        }
        app.store.together(() => {
            app.store.addLog('Nest', 'Completed', 'Account', childId, `Put ${child.Name} under ${parent.Name}`, app.user.userFullName, {
                notes: [], changes: [{ id: childId, saved: { ParentId: parentId }, previous: { ParentId: currentParentId } }]
            });
            app.store.run("UPDATE pairs SET status = 'Nested' WHERE id = ?", pairKey(childId, parentId));
        });
        await refreshRecords(app, [childId]);
        return { changed: 1, notes: [] };
    });
}

export function reassignAccounts(app: App, ids: string[], ownerId: string): Promise<ActionResult> {
    return app.change(async () => {
        checkIds('Account', ids, MAX_REASSIGN);
        const [owner] = await app.client.retrieve('User', [ownerId], ['Name', 'IsActive']);
        if (!owner || owner.IsActive !== true) {
            throw new UserError('Select an active user as the new owner.');
        }
        const found = (await app.client.retrieve('Account', ids, ['Name', 'OwnerId'])).filter((record) => record !== null);
        const toChange = found.filter((record) => record.OwnerId !== ownerId);
        const results = await app.client.update('Account', toChange.map((record) => ({ Id: record.Id, OwnerId: ownerId })), false);
        const changed = toChange.filter((_, i) => results[i]!.success);
        const notes = failuresIn(results, toChange.map((record) => String(record.Name)));
        if (found.length < ids.length) {
            notes.push(`${ids.length - found.length} accounts are not in Salesforce now.`);
        }
        if (changed.length > 0) {
            app.store.addLog('Reassign', 'Completed', 'Account', null, `Give ${countOf(changed.length)} to ${owner.Name}`, app.user.userFullName, {
                notes, changes: changed.map((record) => ({ id: record.Id, saved: { OwnerId: ownerId }, previous: { OwnerId: toText(record.OwnerId) } }))
            });
        }
        await refreshRecords(app, ids);
        return { changed: changed.length, notes };
    });
}

/** Deletes accounts that have no linked records. It keeps the others, and says why. */
export function deleteAccounts(app: App, ids: string[]): Promise<ActionResult> {
    return app.change(async () => {
        checkIds('Account', ids, MAX_DELETE);
        const found = (await app.client.retrieve('Account', ids, ['Name'])).filter((record) => record !== null);
        const notes = found.length < ids.length ? [`${ids.length - found.length} accounts are not in Salesforce now.`] : [];
        const relations = found.length === 0 ? [] : await countLinks(app, 'Account', found.map((record) => record.Id));
        const toDelete = found.filter((record, i) => {
            const linked = relations.filter((relation) => relation.problem !== null || (relation.counts[i] ?? 0) > 0);
            if (linked.length > 0) {
                const reasons = linked.map((relation) => (relation.problem ? `the app could not check ${relation.label}` : `${relation.label}: ${relation.counts[i]}`));
                notes.push(`${record.Name} was not deleted. ${reasons.join(', ')}.`);
            }
            return linked.length === 0;
        });
        const names = toDelete.map((record) => String(record.Name));
        const results = await app.client.remove(toDelete.map((record) => record.Id), false);
        const deleted = toDelete.filter((_, i) => results[i]!.success);
        notes.push(...failuresIn(results, names));
        if (deleted.length > 0) {
            const label = deleted.length === 1 ? String(deleted[0]!.Name) : `${countOf(deleted.length)}: ${deleted.map((record) => record.Name).join(', ')}`;
            app.store.addLog('Delete', 'Completed', 'Account', null, `Delete ${label}`, app.user.userFullName, { notes, removedIds: deleted.map((record) => record.Id) });
        }
        await refreshRecords(app, ids);
        return { changed: deleted.length, notes };
    });
}

const countOf = (count: number) => `${count} ${count === 1 ? 'account' : 'accounts'}`;
