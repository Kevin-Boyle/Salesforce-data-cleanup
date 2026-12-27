/** Changes field values between Salesforce values and the text that the pages use. */
import type { FieldDescribe, FieldValue } from '../salesforce/types.ts';

const NUMBER_TYPES = ['int', 'long', 'double', 'currency', 'percent'];

export function toText(value: unknown): string | null {
    if (value === null || value === undefined || value === '' || typeof value === 'object') {
        return null;
    }
    return String(value);
}

export function toValue(field: FieldDescribe, text: string | null): FieldValue {
    if (field.type === 'boolean') {
        return text === 'true';
    }
    if (text === null || text === '') {
        return null;
    }
    return NUMBER_TYPES.includes(field.type) ? Number(text) : text;
}

/** Compares two texts of one field. Salesforce can change the form of a value when it saves it. */
export function isSameValue(type: string, a: string | null, b: string | null): boolean {
    if (type === 'boolean') {
        return (a ?? 'false') === (b ?? 'false');
    }
    if (a === null || b === null) {
        return (a ?? '') === (b ?? '');
    }
    if (NUMBER_TYPES.includes(type)) {
        return Number(a) === Number(b);
    }
    if (type === 'datetime') {
        return Date.parse(a) === Date.parse(b);
    }
    const clean = (text: string) => text.replaceAll('\r\n', '\n').trim();
    return clean(a) === clean(b);
}
