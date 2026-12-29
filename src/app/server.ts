/**
 * Gives the pages to the browser on this computer only.
 *
 * Other websites that are open in the browser can send requests to this server. The checks of the
 * host, the origin and the session cookie stop these requests.
 */
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { extname, join, normalize, sep } from 'node:path';
import { NoAnswerError, SalesforceError, UserError } from '../salesforce/errors.ts';
import type { Api } from './api.ts';

const MAX_BODY = 5_000_000;
const TYPES: Record<string, string> = {
    '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml'
};
const HEADERS = {
    'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Cache-Control': 'no-store'
};

const isSame = (a: string, b: string) => {
    const hash = (text: string) => createHash('sha256').update(text).digest();
    return timingSafeEqual(hash(a), hash(b));
};

export class AppServer {
    private readonly api: Api;
    private readonly folder: string;
    private readonly key = randomBytes(32).toString('base64url');
    /** The key of the address that the app gives to the browser. It is null after its first use. */
    private browserKey: string | null = null;
    private server: Server | null = null;
    private port = 0;

    /** @param folder the folder with the built pages */
    constructor(api: Api, folder: string) {
        this.api = api;
        this.folder = folder;
    }

    /** Starts the server and returns the address to open. The key in the address works for this start only. */
    async start(port: number): Promise<string> {
        this.server = createServer((request, response) => { void this.handle(request, response); });
        await new Promise<void>((resolve, reject) => {
            this.server!.once('error', reject);
            this.server!.listen(port, '127.0.0.1', resolve);
        });
        this.port = (this.server.address() as AddressInfo).port;
        return `http://127.0.0.1:${this.port}/?key=${this.key}`;
    }

    /**
     * Returns an address that works one time. While the browser starts, other users of this computer can see
     * its address in the list of processes. The address from start() must not be in that list.
     */
    addressForBrowser(): string {
        this.browserKey = randomBytes(32).toString('base64url');
        return `http://127.0.0.1:${this.port}/?key=${this.browserKey}`;
    }

    /** Returns true for the key of this start, and one time for the key that the browser got. */
    private isKey(key: string): boolean {
        if (this.browserKey !== null && isSame(key, this.browserKey)) {
            this.browserKey = null;
            return true;
        }
        return isSame(key, this.key);
    }

    stop(): void {
        this.server?.closeAllConnections();
        this.server?.close();
    }

    private async handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
        const send = (status: number, type: string, body: string | Buffer, more: Record<string, string> = {}) =>
            response.writeHead(status, { ...HEADERS, 'Content-Type': type, ...more }).end(body);
        try {
            if (request.headers.host !== `127.0.0.1:${this.port}`) {
                send(403, 'text/plain', 'Open the address that the app shows in the terminal.');
                return;
            }
            const url = new URL(request.url ?? '/', `http://127.0.0.1:${this.port}`);
            // The port is in the name, because browsers share cookies between ports.
            const cookieName = `cleanup_${this.port}`;
            const key = url.searchParams.get('key');
            if (key !== null && this.isKey(key)) {
                send(303, 'text/plain', '', { Location: '/', 'Set-Cookie': `${cookieName}=${this.key}; HttpOnly; SameSite=Strict; Path=/` });
                return;
            }
            const cookie = (request.headers.cookie ?? '').split('; ').find((item) => item.startsWith(`${cookieName}=`))?.slice(cookieName.length + 1);
            if (cookie === undefined || !isSame(cookie, this.key)) {
                send(403, 'text/plain; charset=utf-8', 'This page is from an earlier start of the app. Open the address that the app shows in the terminal.');
                return;
            }
            if (url.pathname.startsWith('/api/')) {
                const { status, body } = await this.callApi(request, url.pathname.slice('/api/'.length));
                send(status, 'application/json', JSON.stringify(body ?? null));
                return;
            }
            await this.sendFile(url.pathname, send);
        } catch (error) {
            console.error(error);
            send(500, 'application/json', JSON.stringify({ error: 'The app had an unexpected problem. The terminal shows the details.' }));
        }
    }

    private async callApi(request: IncomingMessage, name: string): Promise<{ status: number; body: unknown }> {
        const isOurs = request.method === 'POST'
            && request.headers['content-type'] === 'application/json'
            && request.headers.origin === `http://127.0.0.1:${this.port}`;
        if (!isOurs || !Object.hasOwn(this.api, name)) {
            return { status: 403, body: { error: 'This request is not from a page of the app.' } };
        }
        const parts: Buffer[] = [];
        let size = 0;
        for await (const part of request) {
            size += (part as Buffer).length;
            if (size > MAX_BODY) {
                return { status: 413, body: { error: 'The request is too large.' } };
            }
            parts.push(part as Buffer);
        }
        try {
            const handler = this.api[name as keyof Api] as (...values: unknown[]) => Promise<unknown>;
            return { status: 200, body: await handler(...(JSON.parse(Buffer.concat(parts).toString('utf8')) as unknown[])) };
        } catch (error) {
            if (error instanceof UserError || error instanceof SalesforceError || error instanceof NoAnswerError) {
                return { status: 400, body: { error: error.message } };
            }
            throw error;
        }
    }

    private async sendFile(path: string, send: (status: number, type: string, body: string | Buffer) => void): Promise<void> {
        const file = normalize(join(this.folder, path === '/' ? 'index.html' : path));
        const type = TYPES[extname(file)];
        if (!file.startsWith(this.folder + sep) || !type) {
            send(404, 'text/plain', 'Not found');
            return;
        }
        try {
            send(200, type, await readFile(file));
        } catch {
            send(404, 'text/plain', 'Not found');
        }
    }
}
