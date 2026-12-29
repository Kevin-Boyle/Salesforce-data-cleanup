/** Reads the org, gives each account a grade, and finds pairs of duplicates. */
import { accountKeys, type AccountKeys } from '../rules/accounts.ts';
import { contactKeys, type ContactKeys } from '../rules/contacts.ts';
import { emailDomain } from '../rules/domains.ts';
import { gradeAccount, GRADES, type Letter } from '../rules/grades.ts';
import { findLeadMatches, findPersonPairs, personKeys, type PersonKeys } from '../rules/leads.ts';
import { accountIndex, contactIndex, findAccountPairs, findContactPairs, groupsOf, pairKey, type FoundPair } from '../rules/pairs.ts';
import { isBlank } from '../rules/text.ts';
import { isEmail } from '../rules/values.ts';
import { messageOf, UserError } from '../salesforce/errors.ts';
import type { SObject } from '../salesforce/types.ts';
import type { App } from './app.ts';
import { saveKeys } from './check.ts';
import { findFormats, FORMAT_FIELDS, saveFormats, updateFormats } from './formats.ts';
import type { PairKind, PairStatus, Settings } from './types.ts';
import { toText } from './values.ts';

const ACCOUNT_FIELDS = [
    'Name', 'Website', 'Phone', 'Industry', 'Type', 'NumberOfEmployees', 'BillingCity', 'BillingCountry', 'Description',
    'ParentId', 'OwnerId', 'CreatedById', 'CreatedDate', 'LastActivityDate', 'AccountSource'
];
const CONTACT_FIELDS = [
    'Name', 'FirstName', 'LastName', 'Email', 'Title', 'Phone', 'MobilePhone', 'AccountId', 'OwnerId', 'CreatedById', 'CreatedDate'
];
const LEAD_FIELDS = [
    'Name', 'FirstName', 'LastName', 'Company', 'Email', 'Title', 'Phone', 'MobilePhone', 'Website', 'City', 'Country', 'OwnerId', 'CreatedById', 'CreatedDate', 'LeadSource'
];
const OPPORTUNITY_FIELDS = ['AccountId', 'IsClosed'];
const DAY = 86_400_000;

interface Source {
    accounts: SObject[];
    contacts: SObject[];
    leads: SObject[];
    opportunities: SObject[];
    settings: Settings;
}

/** Returns the fields that the signed-in user can read, and how to leave out person accounts. */
async function readPlan(app: App, objectName: string, names: (string | null)[]): Promise<{ fields: string[]; where: string }> {
    const known = new Set((await app.client.describe(objectName)).fields.map((field) => field.name));
    return {
        fields: [...new Set(names)].filter((name) => name !== null).filter((name) => known.has(name)),
        // A person account is an account and a contact in one record. The app does not support these.
        where: known.has('IsPersonAccount') ? 'IsPersonAccount = false' : ''
    };
}

const plans = (app: App, settings: Settings) => Promise.all([
    readPlan(app, 'Account', [...ACCOUNT_FIELDS, ...FORMAT_FIELDS.Account.flatMap((field) => [field.name, field.country]), settings.accountLinkedInField]),
    readPlan(app, 'Contact', [...CONTACT_FIELDS, ...FORMAT_FIELDS.Contact.flatMap((field) => [field.name, field.country]), settings.contactLinkedInField, settings.alternateEmailField])
]);

/** Opportunities and leads are not in all orgs, and not all users can see them. */
const canRead = async (app: App, objectName: string) => (await app.client.allObjects()).get(objectName)?.queryable === true;
const leadPlan = (app: App) => readPlan(app, 'Lead', LEAD_FIELDS);

const textIn = (record: SObject, name: string | null) => (name === null ? null : toText(record[name]));

function groupBy(records: SObject[], name: string): Map<string, SObject[]> {
    const groups = new Map<string, SObject[]>();
    for (const record of records) {
        const value = toText(record[name]);
        if (value !== null) {
            groups.get(value)?.push(record) ?? groups.set(value, [record]);
        }
    }
    return groups;
}

function accountRows(app: App, { accounts, contacts, opportunities, settings }: Omit<Source, 'leads'>) {
    const contactsOf = groupBy(contacts, 'AccountId');
    const opportunitiesOf = groupBy(opportunities, 'AccountId');
    const active = new Set(app.store.all('SELECT id FROM users WHERE is_active = 1').map((row) => row.id));
    const oldest = Date.now() - settings.activeDays * DAY;
    return accounts.map((account) => {
        const people = contactsOf.get(account.Id) ?? [];
        const deals = opportunitiesOf.get(account.Id) ?? [];
        const lastActivity = textIn(account, 'LastActivityDate');
        const grade = gradeAccount({
            website: textIn(account, 'Website'),
            industry: textIn(account, 'Industry'),
            employees: Number(account.NumberOfEmployees ?? 0) || null,
            city: textIn(account, 'BillingCity'),
            country: textIn(account, 'BillingCountry'),
            description: textIn(account, 'Description'),
            linkedIn: textIn(account, settings.accountLinkedInField),
            type: textIn(account, 'Type'),
            ownerIsActive: active.has(textIn(account, 'OwnerId')),
            contactsWithEmail: people.filter((person) => isEmail(textIn(person, 'Email'))).length,
            hasRecentActivity: lastActivity !== null && Date.parse(lastActivity) >= oldest,
            hasOpenOpportunity: deals.some((deal) => deal.IsClosed === false)
        });
        return {
            id: account.Id,
            name: textIn(account, 'Name') ?? account.Id,
            website: textIn(account, 'Website'),
            city: [textIn(account, 'BillingCity'), textIn(account, 'BillingCountry')].filter(Boolean).join(', ') || null,
            owner_id: textIn(account, 'OwnerId'),
            creator_id: textIn(account, 'CreatedById'),
            created: isoTime(account.CreatedDate),
            parent_id: textIn(account, 'ParentId'),
            score: grade.score,
            letter: grade.letter,
            missing: grade.missing.join(', '),
            contacts: people.length,
            opportunities: deals.length,
            source: textIn(account, 'AccountSource')
        };
    });
}

function contactRows(contacts: SObject[]) {
    return contacts.map((contact) => ({
        id: contact.Id,
        name: textIn(contact, 'Name') ?? contact.Id,
        email: textIn(contact, 'Email'),
        title: textIn(contact, 'Title'),
        account_id: textIn(contact, 'AccountId'),
        owner_id: textIn(contact, 'OwnerId'),
        creator_id: textIn(contact, 'CreatedById'),
        created: isoTime(contact.CreatedDate),
        filled: filledIn(contact)
    }));
}

function leadRows(leads: SObject[]) {
    return leads.map((lead) => ({
        id: lead.Id,
        name: textIn(lead, 'Name') ?? lead.Id,
        company: textIn(lead, 'Company'),
        email: textIn(lead, 'Email'),
        title: textIn(lead, 'Title'),
        owner_id: textIn(lead, 'OwnerId'),
        creator_id: textIn(lead, 'CreatedById'),
        created: isoTime(lead.CreatedDate),
        source: textIn(lead, 'LeadSource'),
        filled: filledIn(lead)
    }));
}

const filledIn = (record: SObject) => Object.keys(record).filter((name) => !isBlank(toText(record[name]))).length;

/** Salesforce writes +0000, and SQLite compares text. Use one form for all times. */
const isoTime = (value: unknown) => new Date(String(value)).toISOString();

function accountKeysOf({ accounts, contacts, settings }: Pick<Source, 'accounts' | 'contacts' | 'settings'>): Map<string, AccountKeys> {
    const contactsOf = groupBy(contacts, 'AccountId');
    return new Map(accounts.map((account) => [account.Id, accountKeys({
        name: textIn(account, 'Name'),
        website: textIn(account, 'Website'),
        phone: textIn(account, 'Phone'),
        linkedIn: textIn(account, settings.accountLinkedInField),
        city: textIn(account, 'BillingCity'),
        country: textIn(account, 'BillingCountry'),
        contactDomains: (contactsOf.get(account.Id) ?? []).map((person) => emailDomain(textIn(person, 'Email'))).filter((domain) => domain !== null)
    })]));
}

/** @param groups the group of each account that has a possible duplicate */
function contactKeysOf({ contacts, settings }: Pick<Source, 'contacts' | 'settings'>, groups: Map<string, string>): Map<string, ContactKeys> {
    return new Map(contacts.map((contact) => [contact.Id, contactKeys({
        firstName: textIn(contact, 'FirstName'),
        lastName: textIn(contact, 'LastName'),
        accountId: textIn(contact, 'AccountId'),
        accountGroup: groups.get(textIn(contact, 'AccountId') ?? ''),
        title: textIn(contact, 'Title'),
        phone: textIn(contact, 'Phone') ?? textIn(contact, 'MobilePhone'),
        linkedIn: textIn(contact, settings.contactLinkedInField),
        emails: [textIn(contact, 'Email'), textIn(contact, settings.alternateEmailField)]
    })]));
}

const leadKeysOf = (leads: SObject[]): Map<string, PersonKeys> => new Map(leads.map((lead) => [lead.Id, personKeys({
    firstName: textIn(lead, 'FirstName'),
    lastName: textIn(lead, 'LastName'),
    emails: [textIn(lead, 'Email')],
    title: textIn(lead, 'Title'),
    phone: textIn(lead, 'Phone') ?? textIn(lead, 'MobilePhone'),
    company: textIn(lead, 'Company'),
    website: textIn(lead, 'Website'),
    city: textIn(lead, 'City'),
    country: textIn(lead, 'Country')
})]));
const peopleIn = (leads: Map<string, PersonKeys>) => new Map([...leads].map(([id, keys]) => [id, keys.person]));

/** Saves the pairs. Keeps the decisions that the user made before. */
function savePairs(app: App, objectName: PairKind, pairs: FoundPair[], now: string): void {
    const before = new Map(app.store.all('SELECT id, score, status, found FROM pairs WHERE object_name = ?', objectName).map((row) => [row.id, row]));
    app.store.run("DELETE FROM pairs WHERE object_name = ? AND status = 'Open'", objectName);
    app.store.put('pairs', pairs.map(({ ids, match }) => {
        const id = pairKey(...ids);
        const old = before.get(id);
        // Open a dismissed pair again only if there is more evidence than before.
        const hasMoreEvidence = old?.status === 'Dismissed' && match.score > old.score;
        const keepsDismissed = old?.status === 'Dismissed' && !hasMoreEvidence;
        return {
            id,
            object_name: objectName,
            first_id: ids[0],
            second_id: ids[1],
            score: keepsDismissed ? old.score : match.score,
            strength: match.strength,
            reasons: match.reasons.join('\n'),
            is_family: match.isFamily ? 1 : 0,
            is_exact: match.isExact ? 1 : 0,
            found: hasMoreEvidence ? now : (old?.found ?? now),
            status: (hasMoreEvidence ? 'Open' : (old?.status ?? 'Open')) as PairStatus
        };
    }));
}

async function readOpportunities(app: App, onProgress: (done: number, total: number) => void): Promise<SObject[]> {
    return (await canRead(app, 'Opportunity')) ? app.client.readAll('Opportunity', OPPORTUNITY_FIELDS, 'AccountId != null', onProgress) : [];
}

/** Starts a scan. The page asks for the progress. Returns when the scan is complete. */
export async function runScan(app: App): Promise<void> {
    if (app.scan?.isRunning) {
        throw new UserError('A scan is in progress.');
    }
    const progress = { isRunning: true, step: 'Reading users', done: 0, total: 0, error: null as string | null };
    app.scan = progress;
    app.changedDuringScan.clear();
    const step = (name: string) => {
        Object.assign(progress, { step: name, done: 0, total: 0 });
        return (done: number, total: number) => Object.assign(progress, { done, total });
    };
    try {
        const settings = app.store.settings();
        const [accountPlan, contactPlan] = await plans(app, settings);
        const users = await app.client.readAll('User', ['Name', 'IsActive'], '', step('Reading users'));
        const accounts = await app.client.readAll('Account', accountPlan.fields, accountPlan.where, step('Reading accounts'));
        const contacts = await app.client.readAll('Contact', contactPlan.fields, contactPlan.where, step('Reading contacts'));
        const opportunities = await readOpportunities(app, step('Reading opportunities'));
        let leads: SObject[] = [];
        if (await canRead(app, 'Lead')) {
            // A converted lead is a contact now, and Salesforce does not permit changes to it.
            leads = await app.client.readAll('Lead', (await leadPlan(app)).fields, 'IsConverted = false', step('Reading leads'));
        }
        const source = { accounts, contacts, leads, opportunities, settings };
        step('Comparing accounts');
        const keysOfAccounts = accountKeysOf(source);
        const accountPairs = await findAccountPairs(keysOfAccounts);
        step('Comparing contacts');
        // One person can be on two accounts that are duplicates. Leave out the pairs that the user marked as not duplicates.
        const notDuplicates = new Set(app.store.all("SELECT id FROM pairs WHERE object_name = 'Account' AND status = 'Dismissed'").map((row) => row.id));
        const groups = groupsOf(accountPairs.map((pair) => pair.ids).filter((ids) => !notDuplicates.has(pairKey(...ids))));
        const keysOfContacts = contactKeysOf(source, groups);
        const contactPairs = await findContactPairs(keysOfContacts);
        step('Comparing leads');
        const keysOfLeads = leadKeysOf(leads);
        const leadPairs = await findPersonPairs(peopleIn(keysOfLeads));
        const notMatches = new Set<string>(app.store.all("SELECT id FROM pairs WHERE object_name = 'LeadMatch' AND status = 'Dismissed'").map((row) => row.id));
        const leadMatches = leads.length === 0 ? [] : await findLeadMatches(keysOfLeads, accountIndex(keysOfAccounts), contactIndex(keysOfContacts), notMatches);
        const formats = await findFormats(app, { Account: accounts, Contact: contacts });
        step('Saving the results');
        app.store.together(() => {
            const now = new Date().toISOString();
            for (const table of ['users', 'accounts', 'contacts', 'leads', 'match_keys']) {
                app.store.run(`DELETE FROM ${table}`);
            }
            app.store.put('users', users.map((user) => ({ id: user.Id, name: toText(user.Name) ?? user.Id, is_active: user.IsActive === true ? 1 : 0 })));
            const rows = accountRows(app, source);
            app.store.put('accounts', rows);
            app.store.put('contacts', contactRows(contacts));
            app.store.put('leads', leadRows(leads));
            savePairs(app, 'Account', accountPairs, now);
            savePairs(app, 'Contact', contactPairs, now);
            savePairs(app, 'Lead', leadPairs, now);
            savePairs(app, 'LeadMatch', leadMatches, now);
            saveKeys(app, 'Account', keysOfAccounts);
            saveKeys(app, 'Contact', keysOfContacts);
            saveKeys(app, 'Lead', peopleIn(keysOfLeads));
            saveFormats(app, formats);
            // A decision about a record that is not there now has no use.
            for (const side of ['first_id', 'second_id']) {
                app.store.run(`DELETE FROM pairs WHERE ${side} NOT IN (SELECT id FROM accounts UNION ALL SELECT id FROM contacts UNION ALL SELECT id FROM leads)`);
            }
            const grades = Object.fromEntries(GRADES.map((letter) => [letter, rows.filter((row) => row.letter === letter).length])) as Record<Letter, number>;
            app.store.run('INSERT INTO scans (at, grades) VALUES (?, ?)', now, JSON.stringify(grades));
        });
        progress.isRunning = false;
        await refreshRecords(app, [...app.changedDuringScan]);
    } catch (error) {
        progress.error = messageOf(error);
        throw error;
    } finally {
        progress.isRunning = false;
    }
}

/** Reads some records again after a change, so the pages show the new state without a scan. */
export async function refreshRecords(app: App, ids: string[]): Promise<void> {
    if (app.scan?.isRunning) {
        ids.forEach((id) => app.changedDuringScan.add(id));
    }
    const accountIds = ids.filter((id) => id.startsWith('001'));
    const contactIds = ids.filter((id) => id.startsWith('003'));
    const leadIds = ids.filter((id) => id.startsWith('00Q'));
    const settings = app.store.settings();
    const [accountPlan, contactPlan] = await plans(app, settings);
    const found: string[] = [];
    if (accountIds.length > 0) {
        const byAccount = (objectName: string, fields: string[]) =>
            app.client.queryByIds(accountIds, (list) => `SELECT Id, ${fields.join(', ')} FROM ${objectName} WHERE AccountId IN ${list}`);
        const accounts = (await app.client.retrieve('Account', accountIds, accountPlan.fields)).filter((record) => record !== null);
        const contacts = await byAccount('Contact', contactPlan.fields);
        const opportunities = (await canRead(app, 'Opportunity')) ? await byAccount('Opportunity', OPPORTUNITY_FIELDS) : [];
        app.store.together(() => {
            app.store.put('accounts', accountRows(app, { accounts, contacts, opportunities, settings }));
            // A merge moves contacts, so their account is different now.
            app.store.put('contacts', contactRows(contacts));
            saveKeys(app, 'Account', accountKeysOf({ accounts, contacts, settings }));
            saveKeys(app, 'Contact', contactKeysOf({ contacts, settings }, new Map()));
        });
        await updateFormats(app, 'Account', accounts);
        found.push(...accounts.map((record) => record.Id));
    }
    if (contactIds.length > 0) {
        const contacts = (await app.client.retrieve('Contact', contactIds, contactPlan.fields)).filter((record) => record !== null);
        app.store.together(() => {
            app.store.put('contacts', contactRows(contacts));
            saveKeys(app, 'Contact', contactKeysOf({ contacts, settings }, new Map()));
        });
        await updateFormats(app, 'Contact', contacts);
        found.push(...contacts.map((record) => record.Id));
    }
    if (leadIds.length > 0) {
        const leads = (await app.client.retrieve('Lead', leadIds, (await leadPlan(app)).fields)).filter((record) => record !== null);
        app.store.together(() => {
            app.store.put('leads', leadRows(leads));
            saveKeys(app, 'Lead', peopleIn(leadKeysOf(leads)));
        });
        found.push(...leads.map((record) => record.Id));
    }
    const removed = ids.filter((id) => !found.includes(id));
    app.store.together(() => app.store.removeRecords(removed));
}
