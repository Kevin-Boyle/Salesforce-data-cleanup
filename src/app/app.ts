import { UserError } from '../salesforce/errors.ts';
import type { SalesforceClient } from '../salesforce/client.ts';
import type { UserInfo } from '../salesforce/types.ts';
import type { Store } from './store.ts';
import type { ObjectName, ScanProgress } from './types.ts';

/** The parts that all actions use. */
export class App {
    readonly client: SalesforceClient;
    readonly store: Store;
    readonly user: UserInfo;
    readonly instanceUrl: string;
    readonly isSandbox: boolean;
    readonly isDemo: boolean;
    scan: ScanProgress | null = null;
    /** Records that changed while a scan was in progress. The scan reads them again at the end. */
    readonly changedDuringScan = new Set<string>();
    private last: Promise<unknown> = Promise.resolve();

    constructor(parts: { client: SalesforceClient; store: Store; user: UserInfo; instanceUrl: string; isSandbox: boolean; isDemo: boolean }) {
        this.client = parts.client;
        this.store = parts.store;
        this.user = parts.user;
        this.instanceUrl = parts.instanceUrl;
        this.isSandbox = parts.isSandbox;
        this.isDemo = parts.isDemo;
    }

    /** Runs one change after the other, so two changes cannot use the same record at the same time. */
    change<T>(work: () => Promise<T>): Promise<T> {
        if (!this.store.settings().changesEnabled) {
            return Promise.reject(new UserError('Changes are turned off for this org. You can turn them on in Setup.'));
        }
        const next = this.last.then(work);
        this.last = next.catch(() => undefined);
        return next;
    }
}

const PREFIXES: Record<ObjectName, string> = { Account: '001', Contact: '003', Lead: '00Q' };

/** Makes sure that each ID is an ID of the given object, and that no ID is there two times. */
export function checkIds(objectName: ObjectName, ids: string[], most: number): void {
    const prefix = PREFIXES[objectName];
    if (!prefix) {
        throw new UserError(`The app does not support this object: ${objectName}`);
    }
    if (!Array.isArray(ids) || ids.length === 0 || ids.length > most) {
        throw new UserError(`Select from 1 to ${most} records.`);
    }
    for (const id of ids) {
        if (typeof id !== 'string' || !/^[A-Za-z0-9]{18}$/.test(id) || !id.startsWith(prefix)) {
            throw new UserError(`This is not an ID of ${objectName}: ${id}`);
        }
    }
    if (new Set(ids).size !== ids.length) {
        throw new UserError('Each record can be in the selection only one time.');
    }
}
