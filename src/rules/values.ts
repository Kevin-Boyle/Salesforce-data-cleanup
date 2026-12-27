import { isBlank, plainText } from './text.ts';

/** Values that fill a field but give no information. */
const PLACEHOLDERS = new Set([
    'na', 'n a', 'none', 'null', 'nil', 'unknown', 'tbd', 'tbc', 'test', 'testing', 'xxx', 'xx', 'x',
    'not available', 'not applicable', 'not known', 'no website', 'no phone', 'asdf', 'other'
]);

export function isPlaceholder(value: string | null | undefined): boolean {
    if (isBlank(value)) {
        return true;
    }
    const key = plainText(value);
    return key === '' || PLACEHOLDERS.has(key) || /^(0+|1234567890|(.)\2{4,})$/u.test(key.replaceAll(' ', ''));
}

export function hasValue(value: string | null | undefined): value is string {
    return !isPlaceholder(value);
}

export function isEmail(value: string | null | undefined): value is string {
    return !isBlank(value) && /^[^\s@]+@([a-z0-9-]+\.)+[a-z]{2,}$/.test(value.trim().toLowerCase());
}
