import { editDistance, isBlank, removeAccents } from './text.ts';

const LEGAL_ENDINGS = new Set([
    'inc', 'incorporated', 'llc', 'llp', 'lp', 'ltd', 'limited', 'corp', 'corporation',
    'co', 'company', 'plc', 'gmbh', 'ag', 'kg', 'sa', 'sas', 'sarl', 'srl', 'spa',
    'bv', 'nv', 'ab', 'as', 'oy', 'oyj', 'aps', 'pty', 'pte', 'pvt', 'kk'
]);
const SMALL_WORDS = new Set(['and', 'of', 'the', 'for', 'de', 'la']);

/**
 * Returns the name in lowercase, without accents, punctuation, a first "the",
 * or legal endings. Descriptive words such as "group" stay in the name.
 */
export function cleanName(name: string | null | undefined): string {
    if (isBlank(name)) {
        return '';
    }
    const words = removeAccents(name.toLowerCase())
        .replace(/[&+]/g, ' and ')
        .replace(/[.'’]/g, '')
        .replace(/[^\p{L}\p{N}]+/gu, ' ')
        .trim()
        .split(' ')
        .filter((word) => word !== '');
    if (words.length > 1 && words[0] === 'the') {
        words.shift();
    }
    while (words.length > 1 && LEGAL_ENDINGS.has(words.at(-1)!)) {
        words.pop();
        if (words.length > 1 && words.at(-1) === 'and') {
            words.pop();
        }
    }
    return words.join(' ');
}

/** Returns the first letters of a cleaned name that has three or more words. */
export function initialsOf(clean: string): string | null {
    const letters = clean.split(' ').filter((word) => word !== '' && !SMALL_WORDS.has(word)).map((word) => word[0]);
    return letters.length >= 3 ? letters.join('') : null;
}

/** Returns the first word that is not a small word. The scan uses it to select pairs. */
export function firstWord(clean: string): string | null {
    return clean.split(' ').find((word) => word.length > 1 && !SMALL_WORDS.has(word)) ?? null;
}

/** Tells if the names are at least 85 percent the same. Spaces do not change the result. */
export function isVerySimilar(first: string, second: string): boolean {
    const a = first.replaceAll(' ', '');
    const b = second.replaceAll(' ', '');
    if (a === '' || b === '') {
        return false;
    }
    const most = Math.floor(0.15 * Math.max(a.length, b.length) + 1e-9);
    return editDistance(a, b, most) <= most;
}

/** Tells if all words of the shorter name are, in order, at the start or end of the longer name. */
export function isNameInside(first: string, second: string): boolean {
    const [shorter, longer] = first.length < second.length ? [first, second] : [second, first];
    return first !== second && shorter.length >= 4 && (longer.startsWith(`${shorter} `) || longer.endsWith(` ${shorter}`));
}
