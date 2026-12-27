/** Lists the duplicate pairs, and saves the decisions about them. */
import { GRADES } from '../rules/grades.ts';
import { UserError } from '../salesforce/errors.ts';
import type { App } from './app.ts';
import type { Row } from './store.ts';
import type { ObjectName, Page, Pair, PairSide, PairStatus } from './types.ts';

export const PAIR_PAGE_SIZE = 25;

export interface PairFilters {
    objectName: ObjectName;
    status?: PairStatus;
    strength?: string;
    search?: string;
    page?: number;
}

const ACCOUNT_SIDE = `
    SELECT a.id, a.name, IFNULL(a.website, a.city) AS detail, o.name AS owner, c.name AS creator, a.created, a.letter, a.score AS filled,
        a.contacts, a.opportunities, a.parent_id, p.name AS parent_name
    FROM accounts a LEFT JOIN users o ON o.id = a.owner_id LEFT JOIN users c ON c.id = a.creator_id LEFT JOIN accounts p ON p.id = a.parent_id`;
const CONTACT_SIDE = `
    SELECT a.id, a.name, a.email || IFNULL(' at ' || p.name, '') AS with_email, p.name AS parent_name, a.title, o.name AS owner, c.name AS creator, a.created,
        NULL AS letter, a.filled, NULL AS contacts, NULL AS opportunities, a.account_id AS parent_id
    FROM contacts a LEFT JOIN users o ON o.id = a.owner_id LEFT JOIN users c ON c.id = a.creator_id LEFT JOIN accounts p ON p.id = a.account_id`;

const toSide = (row: Row): PairSide => ({
    id: row.id,
    name: row.name,
    detail: row.detail ?? row.with_email ?? ([row.title, row.parent_name].filter(Boolean).join(' at ') || null),
    owner: row.owner,
    creator: row.creator,
    created: row.created,
    grade: row.letter,
    contacts: row.contacts,
    opportunities: row.opportunities,
    parentId: row.parent_id,
    parentName: row.parent_name
});

/** Suggests the record that has the most links and data. The user makes the decision. */
function suggest(first: Row, second: Row): { suggestedId: string; suggestedReason: string } {
    const links = (row: Row) => (row.contacts ?? 0) + (row.opportunities ?? 0);
    const better = (a: number, b: number, reason: string) =>
        a === b ? null : { suggestedId: a > b ? first.id : second.id, suggestedReason: reason };
    return better(links(first), links(second), 'It has more contacts and opportunities.')
        ?? better(first.filled, second.filled, 'It has more data.')
        ?? better(-Date.parse(first.created), -Date.parse(second.created), 'It is older.')
        ?? { suggestedId: first.id, suggestedReason: 'The two records have the same amount of data.' };
}

export function listPairs(app: App, filters: PairFilters): Page<Pair> {
    const table = filters.objectName === 'Contact' ? 'contacts' : 'accounts';
    const parts = ['p.object_name = ?', 'p.status = ?'];
    const values: (string | number)[] = [filters.objectName, filters.status ?? 'Open'];
    if (filters.strength) {
        parts.push('p.strength = ?');
        values.push(filters.strength);
    }
    if (filters.search?.trim()) {
        const text = `%${filters.search.trim().replace(/[\\%_]/g, (mark) => `\\${mark}`)}%`;
        parts.push("(f.name LIKE ? ESCAPE '\\' OR s.name LIKE ? ESCAPE '\\')");
        values.push(text, text);
    }
    const from = `FROM pairs p JOIN ${table} f ON f.id = p.first_id JOIN ${table} s ON s.id = p.second_id WHERE ${parts.join(' AND ')}`;
    const skip = Math.max(0, Math.trunc(filters.page ?? 0)) * PAIR_PAGE_SIZE;
    const rows = app.store.all(`SELECT p.* ${from} ORDER BY p.score DESC, f.name, p.id LIMIT ${PAIR_PAGE_SIZE} OFFSET ?`, ...values, skip);
    const side = `${filters.objectName === 'Contact' ? CONTACT_SIDE : ACCOUNT_SIDE} WHERE a.id = ?`;
    return {
        total: app.store.one(`SELECT COUNT(*) AS total ${from}`, ...values)!.total,
        rows: rows.map((row) => {
            const first = app.store.one(side, row.first_id)!;
            const second = app.store.one(side, row.second_id)!;
            return {
                id: row.id,
                score: row.score,
                strength: row.strength,
                reasons: row.reasons.split('\n'),
                isFamily: row.is_family === 1,
                status: row.status,
                first: toSide(first),
                second: toSide(second),
                ...suggest(first, second)
            };
        })
    };
}

export function decidePair(app: App, id: string, status: PairStatus): void {
    if (!['Open', 'Later', 'Dismissed'].includes(status)) {
        throw new UserError('This decision is not available.');
    }
    if (!app.store.one('SELECT id FROM pairs WHERE id = ?', id)) {
        throw new UserError('This pair is not in the list now.');
    }
    app.store.run('UPDATE pairs SET status = ? WHERE id = ?', status, id);
}

/** Finds records by name, website or email in the results of the last scan. */
export function findRecords(app: App, objectName: ObjectName, search: string): PairSide[] {
    const text = search.trim();
    if (text.length < 2) {
        return [];
    }
    const like = `%${text.replace(/[\\%_]/g, (mark) => `\\${mark}`)}%`;
    const other = objectName === 'Contact' ? 'email' : 'website';
    return app.store.all(
        `${objectName === 'Contact' ? CONTACT_SIDE : ACCOUNT_SIDE} WHERE a.name LIKE ? ESCAPE '\\' OR a.${other} LIKE ? ESCAPE '\\' ORDER BY a.name LIMIT 20`, like, like
    ).map(toSide);
}

export const countGrades = (app: App) => {
    const counts = new Map(app.store.all('SELECT letter, COUNT(*) AS total FROM accounts GROUP BY letter').map((row) => [row.letter, row.total]));
    return Object.fromEntries(GRADES.map((letter) => [letter, counts.get(letter) ?? 0])) as Record<(typeof GRADES)[number], number>;
};
