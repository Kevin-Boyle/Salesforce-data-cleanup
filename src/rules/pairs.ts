import { compareAccounts, type AccountKeys } from './accounts.ts';
import { compareContacts, isSharedMailbox, withoutTag, type ContactKeys } from './contacts.ts';
import { POSSIBLE_SCORE, type Match } from './match.ts';

/** If more records than this share a value, the value is too common to be a sign of a duplicate. */
export const MAX_SHARED = 100;

/** The app does other work after this many records, so the pages still answer during a scan. */
const STEP = 500;

export interface FoundPair {
    /** The two record IDs, in alphabetical order. */
    ids: [string, string];
    match: Match;
}

/** Returns the same key for both orders of the two records. */
export function pairKey(first: string, second: string): string {
    return first < second ? `${first}-${second}` : `${second}-${first}`;
}

interface Rules<T> {
    /** The values that other records can find this record with. */
    index: (keys: T) => (string | null)[];
    /** The values to look for. */
    search: (keys: T) => (string | null)[];
    compare: (a: T, b: T) => Match;
}

const key = (kind: string, value: string | null) => (value === null || value === '' ? null : `${kind}:${value}`);

/** Finds names that have a space or a letter that is different after the start. */
const NAME_START = 6;

const accountShared = (keys: AccountKeys) => [
    key('start', keys.clean.replaceAll(' ', '').slice(0, NAME_START)),
    key('domain', keys.domain), key('main', keys.mainWord), key('word', keys.firstWord),
    key('page', keys.linkedIn), key('phone', keys.phone)
];
const accountRules: Rules<AccountKeys> = {
    index: (keys) => [...accountShared(keys), key('initials', keys.initials), key('name', keys.clean)],
    // An account named IBM must find accounts with the initials IBM, and the opposite.
    search: (keys) => [...accountShared(keys), key('initials', keys.clean), key('name', keys.initials)],
    compare: compareAccounts
};

function contactShared(keys: ContactKeys): (string | null)[] {
    const emails = keys.emails.filter((email) => !isSharedMailbox(email));
    return [
        key('profile', keys.linkedIn),
        ...emails.map((email) => key('email', withoutTag(email))),
        ...(keys.lastName === '' ? [] : emails.map((email) => key('near', `${keys.lastName}@${email.split('@')[1]}`)))
    ];
}
const nameOnAccount = (keys: ContactKeys, name: string) => (keys.accountGroup === null || name === '' ? null : `name:${keys.accountGroup}:${name}`);
/** Finds one person on two accounts that the app did not find as duplicates. */
const nameWithPhone = (keys: ContactKeys, name: string) => (keys.phone === null || name === '' ? null : `phone:${keys.phone}:${name}`);
const contactRules: Rules<ContactKeys> = {
    index: (keys) => [...contactShared(keys), nameOnAccount(keys, keys.lastName), nameWithPhone(keys, keys.lastName)],
    // The first name and the last name can be in the wrong order.
    search: (keys) => [
        ...contactShared(keys), nameOnAccount(keys, keys.lastName), nameOnAccount(keys, keys.firstName),
        nameWithPhone(keys, keys.lastName), nameWithPhone(keys, keys.firstName)
    ],
    compare: compareContacts
};

/**
 * Puts accounts that are possible duplicates of each other in one group.
 * @param pairs the pairs of account IDs
 * @returns the group of each account that is in a pair. The name of a group is one of its account IDs.
 */
export function groupsOf(pairs: [string, string][]): Map<string, string> {
    const parent = new Map<string, string>();
    const top = (id: string): string => {
        let found = id;
        while (parent.get(found) !== undefined && parent.get(found) !== found) {
            found = parent.get(found)!;
        }
        parent.set(id, found);
        return found;
    };
    for (const [first, second] of pairs) {
        const [a, b] = [top(first), top(second)];
        parent.set(a < b ? b : a, a < b ? a : b);
    }
    return new Map([...parent.keys()].map((id) => [id, top(id)]));
}

/** Records that the app can search by their values. */
export class MatchIndex<T> {
    readonly records: Map<string, T>;
    private readonly rules: Rules<T>;
    private readonly byValue = new Map<string, string[]>();

    constructor(records: Map<string, T>, rules: Rules<T>) {
        this.records = records;
        this.rules = rules;
        for (const [id, keys] of records) {
            for (const value of new Set(rules.index(keys))) {
                if (value !== null) {
                    const ids = this.byValue.get(value);
                    if (ids) {
                        ids.push(id);
                    } else {
                        this.byValue.set(value, [id]);
                    }
                }
            }
        }
    }

    /** Returns the IDs of the records that share a value with these keys. */
    candidates(keys: T): Set<string> {
        const found = new Set<string>();
        for (const value of new Set(this.rules.search(keys))) {
            const ids = value === null ? undefined : this.byValue.get(value);
            if (ids && ids.length <= MAX_SHARED) {
                ids.forEach((id) => found.add(id));
            }
        }
        return found;
    }

    /** Compares one new record with all records. The best match is first. */
    find(keys: T): { id: string; match: Match }[] {
        return [...this.candidates(keys)]
            .map((id) => ({ id, match: this.rules.compare(keys, this.records.get(id)!) }))
            .filter(({ match }) => match.score >= POSSIBLE_SCORE)
            .sort((a, b) => b.match.score - a.match.score || a.id.localeCompare(b.id));
    }
}

export const accountIndex = (records: Map<string, AccountKeys>) => new MatchIndex(records, accountRules);
export const contactIndex = (records: Map<string, ContactKeys>) => new MatchIndex(records, contactRules);

/** Does the work for each item, and lets the app answer the pages between the items. */
export async function inSteps<T>(items: Iterable<T>, work: (item: T) => void): Promise<void> {
    let count = 0;
    for (const item of items) {
        if (++count % STEP === 0) {
            await new Promise((resolve) => { setImmediate(resolve); });
        }
        work(item);
    }
}

async function findPairs<T>(records: Map<string, T>, rules: Rules<T>): Promise<FoundPair[]> {
    const index = new MatchIndex(records, rules);
    const pairs: FoundPair[] = [];
    const compared = new Set<string>();
    await inSteps(records, ([id, keys]) => {
        for (const other of index.candidates(keys)) {
            const both = pairKey(id, other);
            if (other === id || compared.has(both)) {
                continue;
            }
            compared.add(both);
            const match = rules.compare(keys, records.get(other)!);
            if (match.score >= POSSIBLE_SCORE) {
                pairs.push({ ids: id < other ? [id, other] : [other, id], match });
            }
        }
    });
    return pairs;
}

export const findAccountPairs = (records: Map<string, AccountKeys>) => findPairs(records, accountRules);
export const findContactPairs = (records: Map<string, ContactKeys>) => findPairs(records, contactRules);
