/**
 * Puts the simulated org behind the same web addresses as Salesforce. Thus the app and the tests
 * use the real client, with real requests, and only the other end is different.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { XMLParser } from 'fast-xml-parser';
import { API_VERSION } from '../salesforce/client.ts';
import { escapeXml } from '../salesforce/soap.ts';
import type { SaveResult, Session, SessionSource } from '../salesforce/types.ts';
import type { SimulatedOrg } from './org.ts';
import { QueryError } from './soql.ts';

const PAGE_SIZE = 2000;
const MAX_ADDRESS = 16_384;
const parser = new XMLParser({ ignoreAttributes: false, removeNSPrefix: true, parseTagValue: false, trimValues: false, isArray: (name) => ['ids', 'recordToMergeIds', 'fieldsToNull'].includes(name) });

/** expired: the token is too old. busy: 503. lostBefore and lostAfter: no answer, before or after the change. */
export type Fault = 'expired' | 'busy' | 'lostBefore' | 'lostAfter';

export class SimulatedSalesforce {
    readonly org: SimulatedOrg;
    readonly requests: string[] = [];
    /** The next request with this text in its address or body gets the fault. */
    faults: { text: string; fault: Fault }[] = [];
    /** Waits this long before each answer. A test of the speed uses it. */
    delayMs = 0;
    /** The largest number of requests at the same time. */
    mostAtOnce = 0;
    private atOnce = 0;
    private token = 'simulated-token-1';
    private pages = new Map<string, Record<string, unknown>[]>();
    private server: Server | null = null;
    private url = '';

    constructor(org: SimulatedOrg) {
        this.org = org;
    }

    async start(): Promise<void> {
        this.server = createServer((request, response) => { void this.handle(request, response); });
        await new Promise<void>((resolve) => { this.server!.listen(0, '127.0.0.1', resolve); });
        this.url = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
    }

    stop(): void {
        this.server?.closeAllConnections();
        this.server?.close();
    }

    get sessions(): SessionSource {
        return {
            get: async (isOld): Promise<Session> => {
                if (isOld) {
                    this.token = `simulated-token-${Number(this.token.split('-').at(-1)) + 1}`;
                }
                return { instanceUrl: this.url, accessToken: this.token };
            }
        };
    }

    private async handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
        this.mostAtOnce = Math.max(this.mostAtOnce, ++this.atOnce);
        try {
            const parts: Buffer[] = [];
            for await (const part of request) {
                parts.push(part as Buffer);
            }
            const body = Buffer.concat(parts).toString('utf8');
            const address = decodeURIComponent(request.url!);
            this.requests.push(`${request.method} ${address}`);
            if (this.delayMs > 0) {
                await new Promise((resolve) => { setTimeout(resolve, this.delayMs); });
            }
            const position = this.faults.findIndex(({ text }) => address.includes(text) || body.includes(text));
            const fault = position < 0 ? null : this.faults.splice(position, 1)[0]!.fault;
            if (fault === 'lostBefore') {
                request.socket.destroy();
                return;
            }
            if (fault === 'busy') {
                response.writeHead(503).end('<html>Service Unavailable</html>');
                return;
            }
            if (fault === 'expired') {
                this.token = 'the app does not know this token';
            }
            const answer = request.url!.startsWith('/services/Soap/') ? this.soap(body) : this.rest(request, body);
            if (fault === 'lostAfter') {
                request.socket.destroy();
                return;
            }
            response.writeHead(answer.status, { 'Content-Type': answer.type }).end(answer.text);
        } catch (error) {
            response.writeHead(500).end(String(error));
        } finally {
            this.atOnce--;
        }
    }

    private rest(request: IncomingMessage, body: string): { status: number; type: string; text: string } {
        const type = 'application/json';
        const refuse = (status: number, errorCode: string, message: string) => ({ status, type, text: JSON.stringify([{ errorCode, message }]) });
        if (request.headers.authorization !== `Bearer ${this.token}`) {
            return refuse(401, 'INVALID_SESSION_ID', 'Session expired or invalid');
        }
        if (request.url!.length > MAX_ADDRESS) {
            return refuse(414, 'URI_TOO_LONG', 'The address is too long.');
        }
        const url = new URL(request.url!, this.url);
        try {
            const result = this.route(request.method!, url.pathname.replace(`/services/data/v${API_VERSION}/`, ''), url.searchParams, body === '' ? null : JSON.parse(body));
            return { status: 200, type, text: JSON.stringify(result) };
        } catch (error) {
            if (error instanceof QueryError) {
                return refuse(400, error.code, error.message);
            }
            throw error;
        }
    }

    private route(method: string, path: string, search: URLSearchParams, body: any): unknown {
        if (path === 'query' || path === 'queryAll') {
            const { records, total } = this.org.query(search.get('q')!, path === 'queryAll');
            return this.page(records, total, 0);
        }
        const next = /^query\/(\w+)-(\d+)$/.exec(path);
        if (next) {
            const records = this.pages.get(next[1]!)!;
            return this.page(records, records.length, Number(next[2]), next[1]);
        }
        if (path === 'sobjects') {
            return { sobjects: this.org.summaries() };
        }
        const described = /^sobjects\/(\w+)\/describe$/.exec(path);
        if (described) {
            return this.org.describe(described[1]!);
        }
        const retrieved = /^composite\/sobjects\/(\w+)$/.exec(path);
        if (retrieved && method === 'POST') {
            check(body.ids.length <= 2000, 'At most 2000 records');
            return this.org.retrieve(retrieved[1]!, body.ids, body.fields);
        }
        if (path === 'composite/batch') {
            check(body.batchRequests.length <= 25, 'At most 25 requests');
            return { hasErrors: false, results: body.batchRequests.map((item: any) => this.batchItem(item.url)) };
        }
        if (path === 'composite/sobjects') {
            const ids = search.get('ids')?.split(',') ?? [];
            check((body?.records ?? ids).length <= 200, 'At most 200 records');
            switch (method) {
                case 'PATCH': return this.org.update(body.records, body.allOrNone);
                case 'POST': return this.org.create(body.records, body.allOrNone);
                case 'DELETE': return this.org.remove(ids, search.get('allOrNone') === 'true');
            }
        }
        throw new QueryError(`The simulation does not have this address: ${method} ${path}`, 'NOT_FOUND');
    }

    private batchItem(address: string): { statusCode: number; result: unknown } {
        const soql = new URL(address, this.url).searchParams.get('q')!;
        try {
            const { records, total } = this.org.query(soql, false);
            return { statusCode: 200, result: this.page(records, total, 0) };
        } catch (error) {
            if (error instanceof QueryError) {
                return { statusCode: 400, result: [{ errorCode: error.code, message: error.message }] };
            }
            throw error;
        }
    }

    private page(records: Record<string, unknown>[], totalSize: number, start: number, key = `q${this.pages.size}`): object {
        const done = start + PAGE_SIZE >= records.length;
        if (!done) {
            this.pages.set(key, records);
        }
        return {
            totalSize, done, records: records.slice(start, start + PAGE_SIZE),
            ...(done ? {} : { nextRecordsUrl: `/services/data/v${API_VERSION}/query/${key}-${start + PAGE_SIZE}` })
        };
    }

    private soap(xml: string): { status: number; type: string; text: string } {
        const { Header, Body } = parser.parse(xml).Envelope;
        const wrap = (text: string) => `<?xml version="1.0" encoding="UTF-8"?><soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns="urn:partner.soap.sforce.com"><soapenv:Body>${text}</soapenv:Body></soapenv:Envelope>`;
        const type = 'text/xml; charset=UTF-8';
        if (Header.SessionHeader.sessionId !== this.token) {
            return { status: 500, type, text: wrap('<soapenv:Fault><faultcode>sf:INVALID_SESSION_ID</faultcode><faultstring>INVALID_SESSION_ID: Invalid Session ID found in SessionHeader</faultstring></soapenv:Fault>') };
        }
        const resultText = (result: SaveResult) => `<result>${result.success ? '' : result.errors.map((error) => `<errors><message>${escapeXml(error.message)}</message><statusCode>${error.statusCode}</statusCode></errors>`).join('')}${result.id ? `<id>${result.id}</id>` : '<id xsi:nil="true" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"/>'}<success>${result.success}</success></result>`;
        if (Body.merge) {
            const { masterRecord, recordToMergeIds } = Body.merge.request;
            const { type: objectName, Id, fieldsToNull = [], ...values } = masterRecord;
            delete values['#text'];
            const cleared = Object.fromEntries((fieldsToNull as string[]).map((name) => [name, null]));
            return { status: 200, type, text: wrap(`<mergeResponse>${resultText(this.org.merge(objectName, Id, recordToMergeIds, { ...values, ...cleared }))}</mergeResponse>`) };
        }
        if (Body.undelete) {
            const results = this.org.undelete(Body.undelete.ids, Header.AllOrNoneHeader?.allOrNone === 'true');
            return { status: 200, type, text: wrap(`<undeleteResponse>${results.map(resultText).join('')}</undeleteResponse>`) };
        }
        const user = this.org.get(this.org.userId)!;
        return {
            status: 200, type,
            text: wrap(`<getUserInfoResponse><result><organizationId>00DSIM000000001AAA</organizationId><organizationMultiCurrency>false</organizationMultiCurrency><organizationName>${escapeXml(this.org.name)}</organizationName><orgDefaultCurrencyIsoCode>USD</orgDefaultCurrencyIsoCode><userFullName>${escapeXml(String(user.Name))}</userFullName><userId>${user.Id}</userId><userName>robin@simulated.example</userName></result></getUserInfoResponse>`)
        };
    }
}

function check(isTrue: boolean, message: string): void {
    if (!isTrue) {
        throw new QueryError(message, 'LIMIT_EXCEEDED');
    }
}
