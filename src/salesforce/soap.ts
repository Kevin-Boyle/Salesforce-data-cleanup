/**
 * Makes and reads SOAP messages. Salesforce has merge and undelete in the SOAP API only,
 * not in the REST API.
 */
import { XMLParser } from 'fast-xml-parser';
import { NoAnswerError, SalesforceError } from './errors.ts';
import type { FieldValue } from './types.ts';

const parser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: '@',
    removeNSPrefix: true,
    // Keep text as text. An ID or a name can look like a number.
    parseTagValue: false,
    isArray: (name) => ['result', 'errors', 'mergedRecordIds', 'updatedRelatedIds'].includes(name)
});

const MARKS: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };

export function escapeXml(value: string): string {
    // XML does not permit these control characters, also not as a code.
    return value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/[&<>"]/g, (mark) => MARKS[mark]!);
}

export function envelope(accessToken: string, headers: string, body: string): string {
    return `<?xml version="1.0" encoding="UTF-8"?>
<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns="urn:partner.soap.sforce.com" xmlns:s="urn:sobject.partner.soap.sforce.com" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
<soapenv:Header><SessionHeader><sessionId>${escapeXml(accessToken)}</sessionId></SessionHeader>${headers}</soapenv:Header>
<soapenv:Body>${body}</soapenv:Body>
</soapenv:Envelope>`;
}

export function mergeBody(objectName: string, masterId: string, removeIds: string[], values: Record<string, FieldValue>): string {
    const names = Object.keys(values);
    // The order of the elements is fixed by the schema: type, fieldsToNull, Id, then the fields.
    const cleared = names.filter((name) => values[name] === null).map((name) => `<s:fieldsToNull>${name}</s:fieldsToNull>`);
    const filled = names
        .filter((name) => values[name] !== null)
        .map((name) => `<s:${name}>${escapeXml(String(values[name]))}</s:${name}>`);
    const removed = removeIds.map((id) => `<recordToMergeIds>${id}</recordToMergeIds>`).join('');
    return `<merge><request><masterRecord><s:type>${objectName}</s:type>${cleared.join('')}<s:Id>${masterId}</s:Id>${filled.join('')}</masterRecord>${removed}</request></merge>`;
}

export function undeleteBody(ids: string[]): string {
    return `<undelete>${ids.map((id) => `<ids>${id}</ids>`).join('')}</undelete>`;
}

export interface SoapResult {
    id?: string;
    success?: string;
    errors?: { message: string; statusCode: string }[];
    [name: string]: unknown;
}

/** Returns the results of a call. Throws an exception if the answer is a fault. */
export function readResults(xml: string, call: string): SoapResult[] {
    let body: Record<string, any> | undefined;
    try {
        body = parser.parse(xml)?.Envelope?.Body;
    } catch {
        // The check below reports this.
    }
    if (body?.Fault) {
        const code = String(body.Fault.faultcode ?? 'UNKNOWN').replace(/^.*:/, '');
        const message = String(body.Fault.faultstring ?? 'Salesforce refused the request.').replace(`${code}: `, '');
        throw new SalesforceError(code, message);
    }
    const results = body?.[`${call}Response`]?.result;
    if (!Array.isArray(results)) {
        throw new NoAnswerError('Salesforce sent an answer that the app cannot read.');
    }
    return results;
}
