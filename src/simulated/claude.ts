/**
 * A simulated Claude API with fixed answers about the invented sample companies. It is for the
 * demonstration and the tests. It costs nothing.
 */
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { MODEL } from '../app/claude.ts';

interface Fact {
    field: string;
    value: string;
    currency?: string;
    quote: string;
}

/** The key is the start of the company name. A fact with the step "search" comes from a different website. */
const COMPANIES: Record<string, { site: string | null; page: string; facts: Fact[]; search: Fact[] }> = {
    'Quillfeather Labs': {
        site: 'https://quillfeather.example/about',
        page: 'About Quillfeather Labs. We make handwriting recognition software for museums and archives. Our office is in Utrecht, Netherlands. Today 34 people work at Quillfeather.',
        facts: [
            { field: 'description', value: 'Makes handwriting recognition software for museums and archives.', quote: 'We make handwriting recognition software for museums and archives' },
            { field: 'city', value: 'Utrecht', quote: 'Our office is in Utrecht, Netherlands' },
            { field: 'country', value: 'Netherlands', quote: 'Our office is in Utrecht, Netherlands' },
            { field: 'employees', value: '34', quote: 'Today 34 people work at Quillfeather' }
        ],
        search: [{ field: 'linkedin', value: 'https://www.linkedin.com/company/quillfeather-example', quote: 'Quillfeather Labs. Software for archives. 11-50 employees' }]
    },
    'Saltmarsh Robotics': {
        site: 'https://saltmarsh.example/',
        page: 'Saltmarsh Robotics builds small robots that inspect tidal walls and harbors. Contact us in Norwich, United Kingdom. Saltmarsh Robotics is a division of Harbor and Pine Logistics.',
        facts: [
            { field: 'description', value: 'Builds small robots that inspect tidal walls and harbors.', quote: 'Saltmarsh Robotics builds small robots that inspect tidal walls and harbors' },
            { field: 'industry', value: 'Manufacturing', quote: 'builds small robots that inspect tidal walls' },
            { field: 'city', value: 'Norwich', quote: 'Contact us in Norwich, United Kingdom' },
            { field: 'country', value: 'United Kingdom', quote: 'Contact us in Norwich, United Kingdom' },
            { field: 'parent', value: 'Harbor and Pine Logistics', quote: 'Saltmarsh Robotics is a division of Harbor and Pine Logistics' }
        ],
        search: [
            { field: 'employees', value: '51-200', quote: 'Saltmarsh Robotics has 51-200 employees' },
            { field: 'revenue', value: '7400000', currency: 'GBP', quote: 'reported revenue of 7.4 million pounds for the last year' }
        ]
    },
    'Larkspur Instruments': {
        site: 'https://larkspurinstruments.example/',
        page: 'Larkspur Instruments makes precision scales for laboratories. Made in Lyon, France since 1988.',
        facts: [
            { field: 'description', value: 'Makes precision scales for laboratories.', quote: 'Larkspur Instruments makes precision scales for laboratories' },
            { field: 'city', value: 'Lyon', quote: 'Made in Lyon, France since 1988' },
            { field: 'country', value: 'France', quote: 'Made in Lyon, France since 1988' }
        ],
        search: []
    }
};

export class SimulatedClaude {
    readonly requests: any[] = [];
    /** The next requests get these errors. The number is the HTTP status. */
    failures: number[] = [];
    /** Waits this long before each answer, so the demonstration shows the progress. */
    delayMs = 0;
    private server: Server | null = null;
    url = '';

    async start(): Promise<void> {
        this.server = createServer(async (request, response) => {
            const parts: Buffer[] = [];
            for await (const part of request) {
                parts.push(part as Buffer);
            }
            const body = request.method === 'POST' ? JSON.parse(Buffer.concat(parts).toString('utf8')) : null;
            if (body !== null) {
                this.requests.push(body);
            }
            await new Promise((resolve) => { setTimeout(resolve, this.delayMs); });
            const send = (status: number, body: object) => response.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(body));
            const failure = this.failures.shift();
            if (failure) {
                send(failure, { type: 'error', error: { type: 'api_error', message: `Simulated error ${failure}` } });
            } else if (body === null) {
                send(200, { type: 'model', id: MODEL, display_name: 'Simulated', created_at: '2026-01-01T00:00:00Z' });
            } else {
                send(200, answer(body));
            }
        });
        await new Promise<void>((resolve) => { this.server!.listen(0, '127.0.0.1', resolve); });
        this.url = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
    }

    stop(): void {
        this.server?.closeAllConnections();
        this.server?.close();
    }
}

function answer(body: any): object {
    const question: string = body.messages[0].content;
    const name = /^Company: (.*)$/m.exec(question)![1]!;
    const isSearch = body.tools.some((tool: { name: string }) => tool.name === 'web_search');
    const company = Object.entries(COMPANIES).find(([start]) => name.startsWith(start))?.[1];
    const wanted: string[] = body.output_config.format.schema.properties.values.items.properties.field.enum;
    const url = isSearch ? 'https://directory.example/companies' : (company?.site ?? 'https://unknown.example/');
    const facts = (isSearch ? company?.search : company?.facts) ?? [];
    const result = {
        same_company: company !== undefined,
        reason: company ? '' : 'The search shows more than one company with this name.',
        values: facts.filter((fact) => wanted.includes(fact.field)).map(({ field, value, currency, quote }) => ({ field, value, currency: currency ?? null, source_url: url, quote }))
    };
    const steps = isSearch
        ? [
            { type: 'server_tool_use', id: 'srvtoolu_1', name: 'web_search', input: { query: name }, caller: { type: 'direct' } },
            { type: 'web_search_tool_result', tool_use_id: 'srvtoolu_1', caller: { type: 'direct' }, content: [{ type: 'web_search_result', url, title: name, encrypted_content: '', page_age: null }] }
        ]
        : [
            { type: 'server_tool_use', id: 'srvtoolu_1', name: 'web_fetch', input: { url }, caller: { type: 'direct' } },
            {
                type: 'web_fetch_tool_result', tool_use_id: 'srvtoolu_1', caller: { type: 'direct' },
                content: { type: 'web_fetch_result', url, retrieved_at: null, content: { type: 'document', title: name, citations: null, source: { type: 'text', media_type: 'text/plain', data: company?.page ?? '' } } }
            }
        ];
    return {
        id: 'msg_simulated', type: 'message', role: 'assistant', model: MODEL, stop_reason: 'end_turn', stop_sequence: null,
        content: [...steps, { type: 'text', text: JSON.stringify(result), citations: null }],
        usage: {
            input_tokens: 9000, output_tokens: 600, cache_read_input_tokens: 0, cache_creation_input_tokens: 0,
            server_tool_use: { web_search_requests: isSearch ? 1 : 0, web_fetch_requests: isSearch ? 0 : 1 }
        }
    };
}
