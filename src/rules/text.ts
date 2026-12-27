/** Small text functions that the rules share. */

export function isBlank(value: string | null | undefined): value is null | undefined | '' {
    return value === null || value === undefined || value.trim() === '';
}

/** Returns the text in lowercase, without accents. */
export function removeAccents(value: string): string {
    return value
        .replaceAll('ß', 'ss')
        .replaceAll('æ', 'ae')
        .replaceAll('œ', 'oe')
        .replaceAll('ø', 'o')
        .replaceAll('ł', 'l')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .normalize('NFC');
}

/** Returns only letters and digits, with one space between words. */
export function plainText(value: string | null | undefined): string {
    return (value ?? '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

/**
 * Counts the single-letter changes between two texts.
 * @param most stops early and returns a larger number when the distance is more than this
 */
export function editDistance(a: string, b: string, most = Infinity): number {
    if (a === b) {
        return 0;
    }
    if (Math.abs(a.length - b.length) > most) {
        return most + 1;
    }
    let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
        const row = [i];
        let lowest = i;
        for (let j = 1; j <= b.length; j++) {
            const cost = a[i - 1] === b[j - 1] ? 0 : 1;
            const value = Math.min(previous[j]! + 1, row[j - 1]! + 1, previous[j - 1]! + cost);
            row.push(value);
            lowest = Math.min(lowest, value);
        }
        if (lowest > most) {
            return most + 1;
        }
        previous = row;
    }
    return previous[b.length]!;
}
