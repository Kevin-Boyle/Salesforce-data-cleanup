import { accountKeys, type AccountKeys } from './accounts.ts';
import { contactKeys, type ContactKeys, type ContactText } from './contacts.ts';
import { emailDomain } from './domains.ts';
import type { Match } from './match.ts';
import { cleanName } from './names.ts';
import { findContactPairs, inSteps, pairKey, type FoundPair, type MatchIndex } from './pairs.ts';
import { hasValue } from './values.ts';

/** A person who is not a contact yet: a lead, or a line of a file. */
export interface PersonText extends Omit<ContactText, 'accountId' | 'accountGroup'> {
    company: string | null;
    website?: string | null;
    city?: string | null;
    country?: string | null;
}

export interface PersonKeys {
    /** The company name has the function of the account here. */
    person: ContactKeys;
    company: AccountKeys;
}

export function personKeys(source: PersonText): PersonKeys {
    const company = hasValue(source.company) ? source.company : null;
    const clean = cleanName(company);
    const domains = (source.emails ?? []).map(emailDomain).filter((domain) => domain !== null);
    return {
        person: contactKeys({ ...source, accountId: clean === '' ? null : `company:${clean}` }),
        company: accountKeys({ name: company, website: hasValue(source.website) ? source.website : domains[0], phone: source.phone, city: source.city, country: source.country })
    };
}

/** The rules for contacts write about accounts, but these people have only a company name. */
export const leadReasons = (match: Match): Match => {
    match.reasons = match.reasons.map((reason) => reason.replace('on the same account', 'at the same company').replace('on different accounts', 'at different companies'));
    return match;
};

/** Finds pairs of people with the same evidence as for contacts. */
export async function findPersonPairs(people: Map<string, ContactKeys>): Promise<FoundPair[]> {
    return (await findContactPairs(people)).map((pair) => ({ ...pair, match: leadReasons(pair.match) }));
}

export interface PersonMatch {
    account: { id: string; match: Match } | null;
    contacts: { id: string; match: Match }[];
}

/** Finds the account of the company, and the contacts that can be the same person. */
export function matchPerson(keys: PersonKeys, accounts: MatchIndex<AccountKeys>, contacts: MatchIndex<ContactKeys>, isOpen: (found: { id: string }) => boolean = () => true): PersonMatch {
    const account = accounts.find(keys.company).find(isOpen);
    if (account) {
        account.match.reasons = account.match.reasons.filter((reason) => !reason.startsWith('These accounts'));
    }
    // With the account, the name of the person is evidence also if the email is different.
    const accountId = account?.id ?? null;
    return { account: account ?? null, contacts: contacts.find({ ...keys.person, accountId, accountGroup: accountId }).map(({ id, match }) => ({ id, match: leadReasons(match) })) };
}

/**
 * Finds leads that are contacts already, and leads of a company that is an account already.
 * The result has the best contact and the best account for each lead.
 * @param dismissed the keys of the pairs that the user marked as wrong
 */
export async function findLeadMatches(leads: Map<string, PersonKeys>, accounts: MatchIndex<AccountKeys>, contacts: MatchIndex<ContactKeys>, dismissed: Set<string>): Promise<FoundPair[]> {
    const pairs: FoundPair[] = [];
    await inSteps(leads, ([id, keys]) => {
        const isOpen = (found: { id: string }) => !dismissed.has(pairKey(found.id, id));
        const { account, contacts: people } = matchPerson(keys, accounts, contacts, isOpen);
        for (const found of [people.find(isOpen), account]) {
            if (found) {
                // The IDs of accounts and contacts are before the IDs of leads in alphabetical order.
                pairs.push({ ids: [found.id, id], match: found.match });
            }
        }
    });
    return pairs;
}
