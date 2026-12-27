/**
 * Sends requests to Salesforce. This is the only file that knows the web addresses of the API.
 */
import { NoAnswerError, SalesforceError } from './errors.ts';
import { envelope, mergeBody, readResults, undeleteBody, type SoapResult } from './soap.ts';
import type { FieldValue, ObjectDescribe, ObjectSummary, SaveResult, SessionSource, SObject, UserInfo } from './types.ts';

export const API_VERSION = '66.0';

/** Salesforce limits. */
export const MAX_SAVE = 200;
const MAX_BATCH = 25;
/** The number of IDs in one query. More can make the web address too long. */
const MAX_IDS = 200;

/** The app reads this many records in one request, and sends this many requests at one time. */
const READ_SIZE = 500;
const PARALLEL = 10;

const MAX_TRIES = 4;
const TIMEOUT = 120_000;

interface Request {
    method?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
    body?: unknown;
    /** False for a change. The app must not send a change two times if it does not know the result. */
    canRepeat?: boolean;
}

/** Makes text safe between quotation marks in a query. */
export function quote(value: string): string {
    return `'${value.replaceAll('\\', '\\\\').replaceAll("'", "\\'")}'`;
}

export function listOf(ids: string[]): string {
    return `(${ids.map(quote).join(',')})`;
}

export function chunks<T>(items: T[], size: number): T[][] {
    return Array.from({ length: Math.ceil(items.length / size) }, (_, i) => items.slice(i * size, (i + 1) * size));
}

/** Runs the work on all items, with only some at the same time. Keeps the order of the items. */
export async function inParallel<T, R>(items: T[], most: number, work: (item: T) => Promise<R>): Promise<R[]> {
    const results = new Array<R>(items.length);
    let next = 0;
    async function worker(): Promise<void> {
        while (next < items.length) {
            const position = next++;
            results[position] = await work(items[position]!);
        }
    }
    await Promise.all(Array.from({ length: Math.min(most, items.length) }, worker));
    return results;
}

/** One request is one step for Salesforce. If the app divided a change, it could stop in the middle. */
function checkSize(items: unknown[]): void {
    if (items.length > MAX_SAVE) {
        throw new Error(`One request can change at most ${MAX_SAVE} records.`);
    }
}

const wait = (ms: number) => new Promise((resolve) => { setTimeout(resolve, ms); });

export class SalesforceClient {
    private readonly sessions: SessionSource;
    private readonly retryMs: number;
    private readonly describes = new Map<string, Promise<ObjectDescribe>>();
    private objects: Promise<Map<string, ObjectSummary>> | null = null;

    constructor(sessions: SessionSource, retryMs = 1000) {
        this.sessions = sessions;
        this.retryMs = retryMs;
    }

    async instanceUrl(): Promise<string> {
        return (await this.sessions.get(false)).instanceUrl;
    }

    /** Sends a request. Tries again only if Salesforce did not do anything with the request before. */
    private async send(path: string, request: Request, makeInit: (token: string) => RequestInit): Promise<{ status: number; text: string }> {
        let isOld = false;
        for (let tries = 1; ; tries++) {
            const session = await this.sessions.get(isOld);
            isOld = false;
            let status: number;
            let text: string;
            try {
                const response = await fetch(session.instanceUrl + path, {
                    ...makeInit(session.accessToken),
                    signal: AbortSignal.timeout(TIMEOUT),
                    redirect: 'error'
                });
                status = response.status;
                text = await response.text();
            } catch (error) {
                if (request.canRepeat && tries < MAX_TRIES) {
                    await wait(this.retryMs * tries);
                    continue;
                }
                throw new NoAnswerError(`Salesforce did not answer. ${error instanceof Error ? error.message : ''}`.trim());
            }
            const isExpired = status === 401 || text.includes('INVALID_SESSION_ID');
            if (isExpired && tries === 1) {
                isOld = true;
                continue;
            }
            const isBusy = status === 429 || status === 503 || (status === 500 && request.canRepeat);
            if (isBusy && (request.canRepeat || status !== 503) && tries < MAX_TRIES) {
                await wait(this.retryMs * 2 ** tries);
                continue;
            }
            return { status, text };
        }
    }

    private async rest<T>(path: string, request: Request = {}): Promise<T> {
        const method = request.method ?? 'GET';
        const canRepeat = request.canRepeat ?? method === 'GET';
        const { status, text } = await this.send(path, { ...request, canRepeat }, (token) => ({
            method,
            headers: {
                Authorization: `Bearer ${token}`,
                Accept: 'application/json',
                // The user looks at the duplicates in this app, so duplicate rules must not stop a save.
                'Sforce-Duplicate-Rule-Header': 'allowSave=true',
                ...(request.body === undefined ? {} : { 'Content-Type': 'application/json' })
            },
            body: request.body === undefined ? undefined : JSON.stringify(request.body)
        }));
        let answer: unknown;
        try {
            answer = text === '' ? null : JSON.parse(text);
        } catch {
            answer = undefined;
        }
        if (status >= 200 && status < 300 && answer !== undefined) {
            return answer as T;
        }
        if (status >= 500 && !canRepeat) {
            throw new NoAnswerError(`Salesforce had a problem during this change (${status}).`);
        }
        const first = (Array.isArray(answer) ? answer[0] : answer) as { errorCode?: string; message?: string } | undefined;
        if (!first?.errorCode) {
            throw new NoAnswerError(`Salesforce sent an answer that the app cannot read (${status}).`);
        }
        throw new SalesforceError(first.errorCode, first.message ?? 'Salesforce refused the request.');
    }

    private data<T>(path: string, request?: Request): Promise<T> {
        return this.rest(`/services/data/v${API_VERSION}/${path}`, request);
    }

    async query<T = SObject>(soql: string, includeDeleted = false): Promise<T[]> {
        type Answer = { records: T[]; done: boolean; nextRecordsUrl?: string };
        const command = includeDeleted ? 'queryAll' : 'query';
        let answer = await this.data<Answer>(`${command}?q=${encodeURIComponent(soql)}`);
        const records = [...answer.records];
        while (!answer.done && answer.nextRecordsUrl) {
            answer = await this.rest<Answer>(answer.nextRecordsUrl);
            records.push(...answer.records);
        }
        return records;
    }

    /** Runs a query with "IN :ids" for many IDs. */
    async queryByIds<T = SObject>(ids: string[], makeQuery: (list: string) => string, includeDeleted = false): Promise<T[]> {
        const parts = await inParallel(chunks([...new Set(ids)], MAX_IDS), PARALLEL, (part) =>
            this.query<T>(makeQuery(listOf(part)), includeDeleted)
        );
        return parts.flat();
    }

    /** Runs many small queries in few requests. A query that Salesforce refuses gives an error, not an exception. */
    async queryMany<T = Record<string, unknown>>(queries: string[]): Promise<({ records: T[]; totalSize: number } | SalesforceError)[]> {
        type Answer = { results: { statusCode: number; result: any }[] };
        const parts = await inParallel(chunks(queries, MAX_BATCH), PARALLEL, async (part) => {
            const answer = await this.data<Answer>('composite/batch', {
                method: 'POST',
                canRepeat: true,
                body: {
                    haltOnError: false,
                    batchRequests: part.map((soql) => ({ method: 'GET', url: `v${API_VERSION}/query?q=${encodeURIComponent(soql)}` }))
                }
            });
            return answer.results.map(({ statusCode, result }) =>
                statusCode < 300
                    ? { records: result.records as T[], totalSize: result.totalSize as number }
                    : new SalesforceError(result?.[0]?.errorCode ?? 'UNKNOWN', result?.[0]?.message ?? 'The query failed.')
            );
        });
        return parts.flat();
    }

    /** Reads fields of records. A record that the user cannot see is null. */
    async retrieve(objectName: string, ids: string[], fields: string[], onProgress?: (count: number) => void): Promise<(SObject | null)[]> {
        const parts = await inParallel(chunks(ids, READ_SIZE), PARALLEL, async (part) => {
            const records = await this.data<(SObject | null)[]>(`composite/sobjects/${objectName}`, {
                method: 'POST',
                canRepeat: true,
                body: { ids: part, fields }
            });
            onProgress?.(part.length);
            return records;
        });
        return parts.flat();
    }

    /**
     * Reads all records of an object. It gets the IDs first, because that is quick, and then
     * reads the fields with many requests at the same time.
     */
    async readAll(objectName: string, fields: string[], where: string, onProgress: (done: number, total: number) => void): Promise<SObject[]> {
        const ids = (await this.query(`SELECT Id FROM ${objectName}${where === '' ? '' : ` WHERE ${where}`}`)).map((record) => record.Id);
        let done = 0;
        onProgress(0, ids.length);
        const records = await this.retrieve(objectName, ids, fields, (count) => {
            done += count;
            onProgress(done, ids.length);
        });
        return records.filter((record) => record !== null);
    }

    /** @param allOrNone if one record fails, Salesforce changes no record of the same request */
    async update(objectName: string, records: ({ Id: string } & Record<string, FieldValue>)[], allOrNone: boolean): Promise<SaveResult[]> {
        return this.save('PATCH', records.map((record) => ({ attributes: { type: objectName }, ...record })), allOrNone);
    }

    async create(objectName: string, records: Record<string, FieldValue>[], allOrNone: boolean): Promise<SaveResult[]> {
        return this.save('POST', records.map((record) => ({ attributes: { type: objectName }, ...record })), allOrNone);
    }

    private async save(method: 'PATCH' | 'POST', records: object[], allOrNone: boolean): Promise<SaveResult[]> {
        checkSize(records);
        return records.length === 0 ? [] : this.data<SaveResult[]>('composite/sobjects', { method, body: { allOrNone, records } });
    }

    async remove(ids: string[], allOrNone: boolean): Promise<SaveResult[]> {
        checkSize(ids);
        return ids.length === 0
            ? []
            : this.data<SaveResult[]>(`composite/sobjects?ids=${ids.join(',')}&allOrNone=${allOrNone}`, { method: 'DELETE' });
    }

    describe(objectName: string): Promise<ObjectDescribe> {
        let found = this.describes.get(objectName);
        if (!found) {
            found = this.data<ObjectDescribe>(`sobjects/${objectName}/describe`);
            found.catch(() => this.describes.delete(objectName));
            this.describes.set(objectName, found);
        }
        return found;
    }

    /** Returns the objects that the user can see. The key is the name. */
    allObjects(): Promise<Map<string, ObjectSummary>> {
        if (this.objects === null) {
            this.objects = this.data<{ sobjects: ObjectSummary[] }>('sobjects')
                .then(({ sobjects }) => new Map(sobjects.map((item) => [item.name, item])));
            this.objects.catch(() => { this.objects = null; });
        }
        return this.objects;
    }

    private async soap(call: string, body: string, headers = '', canRepeat = false): Promise<SoapResult[]> {
        const { text } = await this.send(`/services/Soap/u/${API_VERSION}`, { canRepeat }, (token) => ({
            method: 'POST',
            headers: { 'Content-Type': 'text/xml; charset=UTF-8', SOAPAction: '""' },
            body: envelope(token, headers, body)
        }));
        return readResults(text, call);
    }

    /** Merges one or two records into the master. Salesforce does all of it, or none of it. */
    async merge(objectName: string, masterId: string, removeIds: string[], values: Record<string, FieldValue>): Promise<void> {
        const headers = '<DuplicateRuleHeader><allowSave>true</allowSave><includeRecordDetails>false</includeRecordDetails><runAsCurrentUser>true</runAsCurrentUser></DuplicateRuleHeader>';
        const [result] = await this.soap('merge', mergeBody(objectName, masterId, removeIds, values), headers);
        if (result?.success !== 'true') {
            const error = result?.errors?.[0];
            throw new SalesforceError(error?.statusCode ?? 'UNKNOWN', error?.message ?? 'Salesforce did not merge the records.');
        }
    }

    /** Brings records back from the Recycle Bin. */
    async undelete(ids: string[], allOrNone: boolean): Promise<SaveResult[]> {
        checkSize(ids);
        const headers = `<AllOrNoneHeader><allOrNone>${allOrNone}</allOrNone></AllOrNoneHeader>`;
        return (await this.soap('undelete', undeleteBody(ids), headers)).map((item) => ({
            id: item.id ?? null,
            success: item.success === 'true',
            errors: item.errors ?? []
        }));
    }

    async userInfo(): Promise<UserInfo> {
        const [info] = await this.soap('getUserInfo', '<getUserInfo/>', '', true);
        const text = (name: string) => String(info?.[name] ?? '');
        return {
            userId: text('userId'),
            userFullName: text('userFullName'),
            userName: text('userName'),
            organizationId: text('organizationId'),
            organizationName: text('organizationName'),
            currency: /^[A-Z]{3}$/.test(text('orgDefaultCurrencyIsoCode')) ? text('orgDefaultCurrencyIsoCode') : null,
            isMultiCurrency: text('organizationMultiCurrency') === 'true'
        };
    }
}
