import { App } from '../src/app/app.ts';
import { countLinks, readFields, readRecords } from '../src/app/records.ts';
import { runScan } from '../src/app/scan.ts';
import { DEFAULT_SETTINGS, Store } from '../src/app/store.ts';
import type { MergeRequest, ObjectName, Redirect } from '../src/app/types.ts';
import { createModel, requestFor, typeValue } from '../src/rules/merge.ts';
import { SalesforceClient } from '../src/salesforce/client.ts';
import { sampleOrg } from '../src/simulated/data.ts';
import type { Row, SimulatedOrg } from '../src/simulated/org.ts';
import { SimulatedSalesforce } from '../src/simulated/server.ts';

export interface World {
    app: App;
    org: SimulatedOrg;
    salesforce: SimulatedSalesforce;
    client: SalesforceClient;
    close: () => void;
}

export async function startWorld(org: SimulatedOrg = sampleOrg(), scan = true): Promise<World> {
    const salesforce = new SimulatedSalesforce(org);
    await salesforce.start();
    const client = new SalesforceClient(salesforce.sessions, 1);
    const store = new Store(':memory:');
    store.saveSettings({ ...DEFAULT_SETTINGS, changesEnabled: true, researchEnabled: true, accountLinkedInField: 'LinkedIn_Page__c', alternateEmailField: 'Personal_Email__c' });
    const app = new App({ client, store, user: await client.userInfo(), instanceUrl: await client.instanceUrl(), isSandbox: true, isDemo: true });
    if (scan) {
        await runScan(app);
    }
    return { app, org, salesforce, client, close: () => { salesforce.stop(); store.close(); } };
}

export function rowsOf(org: SimulatedOrg, objectName: string): Row[] {
    return [...org.table(objectName).rows.values()];
}

export function find(org: SimulatedOrg, objectName: string, name: string, more: Row = {}): Row {
    const found = rowsOf(org, objectName).find((row) => row.Name === name && Object.entries(more).every(([key, value]) => row[key] === value));
    if (!found) {
        throw new Error(`The sample data has no ${objectName} ${name}`);
    }
    return found;
}

export const idOf = (org: SimulatedOrg, name: string) => find(org, 'Account', name).Id as string;

/** Makes the same request as the merge page. */
export async function requestLikePage(app: App, objectName: ObjectName, ids: string[], typed: Record<string, string> = {}, redirects: Redirect[] = []): Promise<MergeRequest> {
    let model = createModel(await readFields(app, objectName), await readRecords(app, objectName, ids), ids[0]!);
    for (const [name, value] of Object.entries(typed)) {
        model = typeValue(model, name, value);
    }
    return requestFor(model, objectName, await countLinks(app, objectName, ids), redirects);
}

/** Copies all data of the org, without the times of the last change. */
export function stateOf(org: SimulatedOrg): Record<string, Row[]> {
    const names = [...org.tables.keys()].filter((name) => name !== 'AccountContactRelation');
    const state = Object.fromEntries(names.map((name) => [name, rowsOf(org, name).map(({ LastModifiedDate, SystemModstamp, ...row }) => row)
        .sort((a, b) => String(a.Id).localeCompare(String(b.Id)))]));
    // Salesforce makes new relations with new IDs, so compare only what they connect.
    state.AccountContactRelation = rowsOf(org, 'AccountContactRelation').map(({ AccountId, ContactId, IsDirect, Roles }) =>
        ({ AccountId: AccountId!, ContactId: ContactId!, IsDirect: IsDirect!, Roles: Roles ?? null }))
        .sort((a, b) => `${a.AccountId}${a.ContactId}`.localeCompare(`${b.AccountId}${b.ContactId}`));
    return state;
}
