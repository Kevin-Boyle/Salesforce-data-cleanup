/** Runs research for accounts, and saves the values that the user approves. */
import type Anthropic from '@anthropic-ai/sdk';
import { companyDomain, emailDomain } from '../rules/domains.ts';
import { cleanName } from '../rules/names.ts';
import { pairKey } from '../rules/pairs.ts';
import { exactNumber, linkedInPage } from '../rules/research.ts';
import { hasValue } from '../rules/values.ts';
import { messageOf, UserError } from '../salesforce/errors.ts';
import { quote } from '../salesforce/client.ts';
import type { FieldDescribe, SObject } from '../salesforce/types.ts';
import { checkIds, type App } from './app.ts';
import { ask, ClaudeStopError, ESTIMATES, type FoundValue, type ResearchKey, type ResearchStep } from './claude.ts';
import { checkParent } from './accounts.ts';
import { findAccountByName } from './check.ts';
import { readSide } from './pairs.ts';
import { fieldMap, readFields } from './records.ts';
import { refreshRecords } from './scan.ts';
import type { Page, ResearchDecision, ResearchedAccount, ResearchPlan, ResearchRun } from './types.ts';
import { toText, toValue } from './values.ts';

const MAX_ACCOUNTS = 50;
/** The number of accounts at the same time. */
const PARALLEL = 4;
const REVIEW_PAGE_SIZE = 20;
const MAX_INDUSTRIES = 150;

const STANDARD_FIELDS: Record<Exclude<ResearchKey, 'linkedin'>, string> = {
    website: 'Website', industry: 'Industry', description: 'Description', employees: 'NumberOfEmployees',
    city: 'BillingCity', state: 'BillingState', country: 'BillingCountry', revenue: 'AnnualRevenue', parent: 'ParentId'
};

type Fields = Map<ResearchKey, FieldDescribe>;

/**
 * Returns the fields that research can fill, and that this user can change.
 * @param withParent also looks for the parent company. Most companies have none, so the user selects this for each run.
 */
async function availableFields(app: App, withParent: boolean): Promise<Fields> {
    const all = await fieldMap(app, 'Account');
    const names = Object.entries({ ...STANDARD_FIELDS, linkedin: app.store.settings().accountLinkedInField }) as [ResearchKey, string | null][];
    return new Map(names.map(([key, name]) => [key, all.get(name ?? '')] as const).filter((item): item is [ResearchKey, FieldDescribe] => item[1]?.updateable === true && (withParent || item[0] !== 'parent')));
}

function missingKeys(account: SObject, fields: Fields): ResearchKey[] {
    return [...fields].filter(([key, field]) => {
        const text = toText(account[field.name]);
        return key === 'website' ? companyDomain(text) === null : !hasValue(text);
    }).map(([key]) => key);
}

async function readAccounts(app: App, ids: string[], fields: Fields): Promise<(SObject | null)[]> {
    const names = new Set(['Name', 'Website', 'BillingCity', 'BillingState', 'BillingCountry', ...[...fields.values()].map((field) => field.name)]);
    const known = await fieldMap(app, 'Account');
    if (app.user.isMultiCurrency) {
        names.add('CurrencyIsoCode');
    }
    return app.client.retrieve('Account', ids, [...names].filter((name) => known.has(name)));
}

const industriesOf = (field: FieldDescribe | undefined) => (field?.picklistValues ?? []).filter((item) => item.active);

export async function planResearch(app: App, accountIds: string[], withParent = false): Promise<ResearchPlan> {
    if (!app.store.settings().researchEnabled) {
        throw new UserError('Research is turned off. You can turn it on in Setup.');
    }
    checkIds('Account', accountIds, MAX_ACCOUNTS);
    const fields = await availableFields(app, withParent);
    const isLikely = `SELECT id FROM pairs WHERE status = 'Open' AND strength = 'Likely' AND (first_id = ? OR second_id = ?)`;
    const isActive = "SELECT id FROM research_accounts WHERE status = 'Running' AND account_id = ?";
    const plan: ResearchPlan = { accountIds: [], estimate: 0, highestLimit: app.store.settings().researchLimit, notes: [] };
    for (const account of await readAccounts(app, accountIds, fields)) {
        if (account === null) {
            plan.notes.push('One account is not in Salesforce now.');
        } else if (app.store.one(isActive, account.Id)) {
            plan.notes.push(`${account.Name} is already in a research run.`);
        } else if (app.store.one(isLikely, account.Id, account.Id)) {
            plan.notes.push(`${account.Name} has a likely duplicate. Merge it first.`);
        } else if (missingKeys(account, fields).length === 0) {
            plan.notes.push(`${account.Name} has no empty fields for research to fill.`);
        } else {
            plan.accountIds.push(account.Id);
            plan.estimate += ESTIMATES.website + ESTIMATES.search;
        }
    }
    return plan;
}

/** Runs research in the background. The pages read the progress from the store. */
export class ResearchRunner {
    private readonly app: App;
    private readonly makeClient: () => Anthropic;
    private readonly retryMs: number;
    /** The run that is in progress. A test can wait for it. */
    current: Promise<void> = Promise.resolve();

    constructor(app: App, makeClient: () => Anthropic, retryMs?: number) {
        this.app = app;
        this.makeClient = makeClient;
        this.retryMs = retryMs ?? 2000;
        app.store.together(() => this.end(null, 'Stopped', 'The app stopped during this run.'));
    }

    async start(accountIds: string[], limit: number, withParent = false): Promise<number> {
        const { store } = this.app;
        if (store.one("SELECT id FROM research_runs WHERE status = 'Running'")) {
            throw new UserError('A research run is in progress. Wait until it is complete.');
        }
        const plan = await planResearch(this.app, accountIds, withParent);
        if (plan.accountIds.length === 0) {
            throw new UserError('No account in this selection needs research.');
        }
        if (!(limit > 0 && limit <= plan.highestLimit)) {
            throw new UserError(`Enter a limit of more than 0 and not more than ${plan.highestLimit} USD.`);
        }
        const client = this.makeClient();
        const names = new Map((await this.app.client.retrieve('Account', plan.accountIds, ['Name'])).map((item) => [item?.Id, toText(item?.Name)]));
        const runId = store.together(() => {
            const id = store.run("INSERT INTO research_runs (status, cost, spending_limit, started) VALUES ('Running', 0, ?, ?)", limit, new Date().toISOString());
            for (const accountId of plan.accountIds) {
                store.run("INSERT INTO research_accounts (run_id, account_id, name, status) VALUES (?, ?, ?, 'Running')", id, accountId, names.get(accountId) ?? accountId);
            }
            return id;
        });
        this.current = this.work(client, runId, limit, withParent);
        return runId;
    }

    stop(runId: number): void {
        this.app.store.together(() => this.end(runId, 'Stopped', 'You stopped this run.'));
    }

    private isRunning(runId: number): boolean {
        return this.app.store.one('SELECT status FROM research_runs WHERE id = ?', runId)?.status === 'Running';
    }

    /** Ends a run, or all runs. The accounts that are not complete keep the values found before this. */
    private end(runId: number | null, status: ResearchRun['status'], message: string | null): void {
        const { store } = this.app;
        for (const { id } of store.all("SELECT id FROM research_runs WHERE status = 'Running' AND (id = ? OR ? IS NULL)", runId, runId)) {
            store.run('UPDATE research_runs SET status = ?, message = ? WHERE id = ?', status, message, id);
            for (const item of store.all("SELECT id FROM research_accounts WHERE run_id = ? AND status = 'Running'", id)) {
                this.closeAccount(item.id, 'The run ended before the research of this account was complete.');
            }
        }
    }

    private closeAccount(id: number, message: string | null): void {
        const { store } = this.app;
        const open = store.one("SELECT COUNT(*) AS total FROM research_values WHERE research_id = ? AND status = 'Open'", id)!.total;
        const text = open === 0 && message === null ? 'Research found no value with a source.' : message;
        store.run('UPDATE research_accounts SET status = ?, message = ? WHERE id = ?', open > 0 ? 'Review' : 'Failed', text, id);
        if (open > 0) {
            // New results replace the open results of an earlier run for the same account.
            store.run(`
                UPDATE research_accounts SET status = 'Done', message = 'A later run replaced these results.'
                WHERE status = 'Review' AND id <> ? AND account_id = (SELECT account_id FROM research_accounts WHERE id = ?)`, id, id);
        }
    }

    private async work(client: Anthropic, runId: number, limit: number, withParent: boolean): Promise<void> {
        const { store } = this.app;
        const waiting = store.all("SELECT id, account_id FROM research_accounts WHERE run_id = ? AND status = 'Running' ORDER BY id", runId);
        /** The cost of the requests that have no answer yet. */
        let reserved = 0;
        const send = async (step: ResearchStep, subject: Parameters<typeof ask>[2]) => {
            const spent = store.one('SELECT cost FROM research_runs WHERE id = ?', runId)!.cost;
            const estimate = ESTIMATES[step];
            if (spent + reserved + estimate > limit + 1e-9) {
                throw new LimitError('The next request could go over the spending limit.');
            }
            reserved += estimate;
            try {
                const reply = await ask(client, step, subject, this.retryMs);
                store.run('UPDATE research_runs SET cost = cost + ? WHERE id = ?', reply.cost, runId);
                return reply;
            } finally {
                reserved -= estimate;
            }
        };
        const worker = async () => {
            while (this.isRunning(runId)) {
                const item = waiting.shift();
                if (!item) {
                    return;
                }
                let message: string | null;
                try {
                    message = await this.researchAccount(runId, item.id, item.account_id, withParent, send);
                } catch (error) {
                    if (error instanceof LimitError || error instanceof ClaudeStopError) {
                        store.together(() => this.end(runId, error instanceof LimitError ? 'Stopped' : 'Failed', error.message));
                        return;
                    }
                    message = messageOf(error);
                }
                if (this.isRunning(runId)) {
                    store.together(() => this.closeAccount(item.id, message));
                }
            }
        };
        await Promise.all(Array.from({ length: PARALLEL }, worker));
        store.together(() => this.end(runId, 'Completed', null));
    }

    private async researchAccount(
        runId: number,
        researchId: number,
        accountId: string,
        withParent: boolean,
        send: (step: ResearchStep, subject: Parameters<typeof ask>[2]) => ReturnType<typeof ask>
    ): Promise<string | null> {
        const { store } = this.app;
        const fields = await availableFields(this.app, withParent);
        const [account] = await readAccounts(this.app, [accountId], fields);
        if (!account) {
            return 'This account is not in Salesforce now.';
        }
        let wanted = missingKeys(account, fields);
        const save = (key: ResearchKey, found: string, value: string | null, sourceUrl: string | null, text: string, quoteChecked: boolean) => {
            store.run(
                "INSERT INTO research_values (research_id, field_name, found, value, source_url, quote, quote_checked, status, at) VALUES (?, ?, ?, ?, ?, ?, ?, 'Open', ?)",
                researchId, fields.get(key)!.name, found, value, sourceUrl, text, quoteChecked ? 1 : 0, new Date().toISOString()
            );
            wanted = wanted.filter((item) => item !== key);
        };

        let domain = companyDomain(toText(account.Website));
        if (domain === null) {
            const fromContacts = await this.domainFromContacts(accountId);
            domain = fromContacts?.domain ?? null;
            if (fromContacts && wanted.includes('website')) {
                save('website', fromContacts.domain, `https://${fromContacts.domain}`, null, fromContacts.reason, true);
            }
        }
        const location = [account.BillingCity, account.BillingState, account.BillingCountry].map(toText).filter(hasValue).join(', ') || null;
        const industries = industriesOf(fields.get('industry')).slice(0, MAX_INDUSTRIES).map((item) => item.label);
        const steps: ResearchStep[] = domain === null ? ['search'] : ['website', 'search'];
        let problem: string | null = null;
        for (const step of steps) {
            if (wanted.length === 0 || !this.isRunning(runId)) {
                break;
            }
            const reply = await send(step, { name: String(account.Name), domain, location, wanted, industries });
            problem = reply.problem;
            for (const item of reply.values) {
                const value = this.fieldValue(item, fields.get(item.key)!, account);
                if (value !== undefined) {
                    const found = item.key === 'revenue' && item.currency ? `${item.currency} ${item.value}` : item.value;
                    save(item.key, found, value, item.sourceUrl, item.quote, item.quoteChecked);
                }
            }
        }
        return problem;
    }

    /** Uses the most common email domain of the contacts. This costs nothing. */
    private async domainFromContacts(accountId: string): Promise<{ domain: string; reason: string } | null> {
        const people = await this.app.client.query(`SELECT Id, Email FROM Contact WHERE AccountId = ${quote(accountId)} AND Email != null LIMIT 500`);
        const counts = new Map<string, number>();
        for (const domain of people.map((person) => emailDomain(toText(person.Email)))) {
            if (domain !== null) {
                counts.set(domain, (counts.get(domain) ?? 0) + 1);
            }
        }
        const total = [...counts.values()].reduce((sum, count) => sum + count, 0);
        const [best] = [...counts].sort((a, b) => b[1] - a[1]);
        // If no domain has more than half of the contacts, the company domain is not clear.
        return best && best[1] * 2 > total
            ? { domain: best[0], reason: `${best[1]} of ${total} company email addresses on this account use ${best[0]}.` }
            : null;
    }

    /**
     * Returns the value to save. Returns null if a person must choose the value, for example when
     * the source gives a range. Returns undefined if the value is not usable.
     */
    private fieldValue(item: FoundValue, field: FieldDescribe, account: SObject): string | null | undefined {
        switch (item.key) {
            case 'website': {
                const domain = companyDomain(item.value);
                return domain === null ? undefined : `https://${domain}`;
            }
            case 'industry':
                return industriesOf(field).find((entry) => [entry.label, entry.value].some((name) => name?.toLowerCase() === item.value.toLowerCase()))?.value;
            case 'employees':
                return exactNumber(item.value);
            case 'revenue': {
                // A number in a different currency needs a person to convert it.
                const wanted = this.app.user.isMultiCurrency ? toText(account.CurrencyIsoCode) : this.app.user.currency;
                return item.currency === wanted ? exactNumber(item.value) : null;
            }
            case 'parent':
                if (cleanName(item.value) === cleanName(toText(account.Name))) {
                    return undefined;
                }
                // Without an account for the parent company, the person can look for it, or leave it.
                return findAccountByName(this.app, item.value, account.Id);
            case 'linkedin':
                return linkedInPage(item.value) ?? undefined;
            default: {
                const isListed = field.type !== 'picklist' || field.picklistValues.some((entry) => entry.active && entry.value === item.value);
                return isListed && item.value.length <= field.length ? item.value : undefined;
            }
        }
    }
}

class LimitError extends Error {}

export function listRuns(app: App): ResearchRun[] {
    return app.store.all('SELECT * FROM research_runs ORDER BY id DESC LIMIT 5').map((run) => {
        const items = app.store.all('SELECT name, status, message FROM research_accounts WHERE run_id = ? ORDER BY id', run.id);
        return {
            id: run.id,
            status: run.status,
            message: run.message,
            accounts: items.length,
            completed: items.filter((item) => item.status !== 'Running').length,
            cost: run.cost,
            limit: run.spending_limit,
            started: run.started,
            notes: items.filter((item) => item.status === 'Failed').map((item) => `${item.name}: ${item.message}`)
        };
    });
}

export async function listResearch(app: App, page: number): Promise<Page<ResearchedAccount>> {
    const items = app.store.all(
        `SELECT * FROM research_accounts WHERE status = 'Review' ORDER BY id DESC LIMIT ${REVIEW_PAGE_SIZE} OFFSET ?`, Math.max(0, Math.trunc(page)) * REVIEW_PAGE_SIZE
    );
    const total = app.store.one("SELECT COUNT(*) AS total FROM research_accounts WHERE status = 'Review'")!.total;
    if (items.length === 0) {
        return { rows: [], total };
    }
    const fields = new Map((await readFields(app, 'Account')).map((field) => [field.name, field]));
    const accounts = await readAccounts(app, items.map((item) => item.account_id), await availableFields(app, true));
    const rows = items.map((item, i): ResearchedAccount => ({
        id: item.id,
        accountId: item.account_id,
        name: toText(accounts[i]?.Name) ?? item.name,
        message: accounts[i] ? item.message : 'This account is not in Salesforce now.',
        values: app.store.all("SELECT * FROM research_values WHERE research_id = ? AND status = 'Open' ORDER BY id", item.id)
            // The user can lose access to a field after the research.
            .filter((value) => accounts[i] && fields.get(value.field_name)?.canEdit)
            .map((value) => {
                const field = fields.get(value.field_name)!;
                const current = toText(accounts[i]![field.name]);
                const linked = field.lookupObject === 'Account' ? [value.value, current].filter((id) => id !== null).map((id) => [id, readSide(app, 'Account', id)?.name ?? id]) : [];
                return {
                    id: value.id,
                    fieldName: field.name,
                    label: field.label,
                    type: field.type,
                    choices: field.choices,
                    found: value.found,
                    lookupObject: field.lookupObject,
                    names: Object.fromEntries(linked),
                    value: value.value,
                    current,
                    sourceUrl: value.source_url,
                    quote: value.quote,
                    quoteChecked: value.quote_checked === 1,
                    foundAt: value.at
                };
            })
    }));
    return { rows, total };
}

function openValues(app: App, researchId: number, ids: number[]) {
    const values = app.store.all(
        "SELECT * FROM research_values WHERE research_id = ? AND status = 'Open' AND id IN (SELECT value FROM json_each(?))", researchId, JSON.stringify(ids)
    );
    if (values.length === 0 || values.length !== ids.length) {
        throw new UserError('These values are not open now. Open the page again.');
    }
    return values;
}

function closeValues(app: App, researchId: number, ids: number[], status: 'Approved' | 'Rejected'): void {
    app.store.run('UPDATE research_values SET status = ? WHERE id IN (SELECT value FROM json_each(?))', status, JSON.stringify(ids));
    app.store.run(`
        UPDATE research_accounts SET status = 'Done'
        WHERE id = ? AND NOT EXISTS (SELECT 1 FROM research_values WHERE research_id = ? AND status = 'Open')`, researchId, researchId);
}

/** Saves the approved values of one account. Salesforce saves all values, or none. */
export function approveResearch(app: App, researchId: number, decisions: ResearchDecision[]): Promise<void> {
    return app.change(async () => {
        const values = openValues(app, researchId, decisions.map((item) => item.valueId));
        const { account_id: accountId } = app.store.one('SELECT account_id FROM research_accounts WHERE id = ?', researchId)!;
        const fields = await fieldMap(app, 'Account');
        const [account] = await app.client.retrieve('Account', [accountId], ['Name', ...values.map((value) => value.field_name)]);
        if (!account) {
            throw new UserError('This account is not in Salesforce now.');
        }
        const saved: Record<string, string> = {};
        const previous: Record<string, string | null> = {};
        const sources: Record<string, string> = {};
        for (const value of values) {
            const field = fields.get(value.field_name)!;
            const decision = decisions.find((item) => item.valueId === value.id)!;
            const chosen = decision.value?.trim();
            if (!chosen) {
                throw new UserError(`Enter a value for ${field.label} or clear its check box.`);
            }
            const now = toText(account[field.name]);
            if ((now ?? '') !== (decision.current ?? '')) {
                throw new UserError(`${field.label} changed after this page opened. Open the page again.`);
            }
            if (field.name === 'ParentId') {
                await checkParent(app, accountId, chosen);
            }
            const typed = toValue(field, chosen);
            if (typeof typed === 'number' && !Number.isFinite(typed)) {
                throw new UserError(`Enter a number for ${field.label}.`);
            }
            saved[field.name] = chosen;
            previous[field.name] = now;
            sources[field.name] = value.source_url ?? value.quote;
        }
        const typedValues = Object.fromEntries(Object.entries(saved).map(([name, text]) => [name, toValue(fields.get(name)!, text)]));
        const [result] = await app.client.update('Account', [{ Id: accountId, ...typedValues }], true);
        if (!result!.success) {
            throw new UserError(`Salesforce did not save the values. ${result!.errors[0]?.message ?? ''}`);
        }
        app.store.together(() => {
            closeValues(app, researchId, values.map((value) => value.id), 'Approved');
            if (saved.ParentId) {
                app.store.run("UPDATE pairs SET status = 'Nested' WHERE id = ?", pairKey(accountId, saved.ParentId));
            }
            const labels = values.map((value) => fields.get(value.field_name)!.label).join(', ');
            app.store.addLog('Update', 'Completed', 'Account', accountId, `Save researched values on ${account.Name}: ${labels}`, app.user.userFullName, {
                notes: [], changes: [{ id: accountId, saved, previous }], sources
            });
        });
        await refreshRecords(app, [accountId]);
    });
}

export function rejectResearch(app: App, researchId: number, valueIds: number[]): void {
    openValues(app, researchId, valueIds);
    app.store.together(() => closeValues(app, researchId, valueIds, 'Rejected'));
}
