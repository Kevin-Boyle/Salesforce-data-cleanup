/** Compares new records with the results of the last scan, before a person adds them to Salesforce. */
import { accountKeys, type AccountKeys } from '../rules/accounts.ts';
import type { ContactKeys } from '../rules/contacts.ts';
import type { CheckKind } from '../rules/csv.ts';
import { findPersonPairs, leadReasons, matchPerson, personKeys, type PersonKeys } from '../rules/leads.ts';
import type { Match } from '../rules/match.ts';
import { accountIndex, contactIndex, findAccountPairs, inSteps, type FoundPair, type MatchIndex } from '../rules/pairs.ts';
import { UserError } from '../salesforce/errors.ts';
import type { App } from './app.ts';
import { readSide } from './pairs.ts';
import type { CheckMatch, CheckResult, CheckRow, ObjectName } from './types.ts';

export const MAX_ROWS = 5000;
/** The number of matches that the page shows for one row. */
const MAX_MATCHES = 3;

interface Indexes {
    version: string;
    accounts: MatchIndex<AccountKeys>;
    contacts: MatchIndex<ContactKeys>;
    leads: MatchIndex<ContactKeys>;
}
const indexes = new WeakMap<App, Indexes>();

/** JSON has no sets. */
const toJson = (keys: object) => JSON.stringify(keys, (_, value) => (value instanceof Set ? [...value] : value));

export function saveKeys(app: App, objectName: ObjectName, records: Map<string, AccountKeys | ContactKeys>): void {
    app.store.put('match_keys', [...records].map(([id, keys]) => ({ id, object_name: objectName, keys: toJson(keys) })));
    app.store.markKeysChanged();
}

function readKeys<T>(app: App, objectName: ObjectName): Map<string, T> {
    return new Map(app.store.all('SELECT id, keys FROM match_keys WHERE object_name = ?', objectName).map((row) => [row.id, JSON.parse(row.keys) as T]));
}

/** Reads the saved keys again only after a change. */
function indexesOf(app: App): Indexes {
    let found = indexes.get(app);
    if (found?.version !== app.store.keysVersion) {
        const accounts = readKeys<AccountKeys>(app, 'Account');
        accounts.forEach((keys) => { keys.contactDomains = new Set(keys.contactDomains); });
        found = {
            version: app.store.keysVersion,
            accounts: accountIndex(accounts),
            contacts: contactIndex(readKeys(app, 'Contact')),
            leads: contactIndex(readKeys(app, 'Lead'))
        };
        indexes.set(app, found);
    }
    return found;
}

/** Finds the existing account that a name belongs to. Returns null if no account has almost the same name. */
export function findAccountByName(app: App, name: string, exceptId: string): string | null {
    const keys = accountKeys({ name });
    const { accounts } = indexesOf(app);
    return accounts.find(keys).find(({ id }) => id !== exceptId && accounts.records.get(id)!.clean === keys.clean)?.id ?? null;
}

function toPerson(row: CheckRow): PersonKeys {
    const words = (row.fullName ?? '').trim().split(/\s+/);
    return personKeys({
        firstName: row.firstName || words.slice(0, -1).join(' ') || null,
        lastName: row.lastName || words.at(-1) || null,
        emails: [row.email],
        title: row.title,
        phone: row.phone,
        linkedIn: row.linkedIn,
        company: row.company ?? null,
        website: row.website,
        city: row.city,
        country: row.country
    });
}

const toAccount = (row: CheckRow) => accountKeys({
    name: row.company ?? null, website: row.website, phone: row.phone, linkedIn: row.linkedIn, city: row.city, country: row.country
});

/** Returns the earlier row for each row that is likely the same as an earlier row of the file. */
function repeatedRows(pairs: FoundPair[]): Map<number, number> {
    const found = new Map<number, number>();
    for (const { ids } of pairs.filter((pair) => pair.match.strength === 'Likely' && !pair.match.isFamily)) {
        const [first, second] = ids.map(Number).sort((a, b) => a - b) as [number, number];
        found.set(second, Math.min(first, found.get(second) ?? first));
    }
    return found;
}

/** Checks one typed record or all rows of a file. It reads and changes nothing in Salesforce. */
export async function checkRows(app: App, kind: CheckKind, rows: CheckRow[]): Promise<CheckResult[]> {
    if (!Array.isArray(rows) || rows.length === 0 || rows.length > MAX_ROWS) {
        throw new UserError(`Check from 1 to ${MAX_ROWS.toLocaleString('en')} rows at one time.`);
    }
    if (!app.store.one('SELECT id FROM scans LIMIT 1')) {
        throw new UserError('Start a scan on the Home page first. The check compares with the results of the last scan.');
    }
    const { accounts, contacts, leads } = indexesOf(app);
    const show = (objectName: ObjectName, { id, match }: { id: string; match: Match }): CheckMatch | null => {
        const record = readSide(app, objectName, id);
        return record && { record, score: match.score, strength: match.strength, reasons: match.reasons };
    };
    const results: CheckResult[] = [];
    const add = (matches: (CheckMatch | null)[], account: CheckMatch | null) => {
        const best = matches.filter((match) => match !== null).sort((a, b) => b.score - a.score).slice(0, MAX_MATCHES);
        results.push({ status: best[0] ? (best[0].strength === 'Likely' ? 'Likely' : 'Possible') : 'New', matches: best, account, sameAs: null });
    };
    let pairs: FoundPair[];
    if (kind === 'Account') {
        const keys = rows.map(toAccount);
        await inSteps(keys, (item) => add(accounts.find(item).slice(0, MAX_MATCHES).map((found) => show('Account', found)), null));
        pairs = await findAccountPairs(new Map(keys.map((item, i) => [String(i), item])));
    } else {
        const keys = rows.map(toPerson);
        await inSteps(keys, (item) => {
            const found = matchPerson(item, accounts, contacts);
            add([
                ...found.contacts.slice(0, MAX_MATCHES).map((match) => show('Contact', match)),
                ...leads.find(item.person).slice(0, MAX_MATCHES).map(({ id, match }) => show('Lead', { id, match: leadReasons(match) }))
            ], found.account && show('Account', found.account));
        });
        pairs = await findPersonPairs(new Map(keys.map((item, i) => [String(i), item.person])));
    }
    repeatedRows(pairs).forEach((earlier, row) => { results[row]!.sameAs = earlier; });
    return results;
}
