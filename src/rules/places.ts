import { plainText, removeAccents } from './text.ts';

/** The languages of the country names that the app knows. */
const LANGUAGES = ['en', 'de', 'fr', 'es', 'it', 'pt', 'nl'];

/** Names and short forms that people type, and that are not the official name in one of the languages. */
const OTHER_NAMES: Record<string, string> = {
    usa: 'US', 'u s a': 'US', 'u s': 'US', america: 'US', 'united states of america': 'US',
    uk: 'GB', 'u k': 'GB', gbr: 'GB', 'great britain': 'GB', britain: 'GB', england: 'GB', scotland: 'GB', wales: 'GB', 'northern ireland': 'GB',
    holland: 'NL', 'the netherlands': 'NL', uae: 'AE', 'south korea': 'KR', korea: 'KR', 'republic of korea': 'KR',
    russia: 'RU', 'russian federation': 'RU', 'czech republic': 'CZ', turkey: 'TR', 'viet nam': 'VN', 'hong kong': 'HK', macau: 'MO',
    'ivory coast': 'CI', 'republic of ireland': 'IE', 'peoples republic of china': 'CN', prc: 'CN', taiwan: 'TW', 'the bahamas': 'BS',
    can: 'CA', mex: 'MX', deu: 'DE', fra: 'FR', esp: 'ES', ita: 'IT', nld: 'NL', bel: 'BE', che: 'CH', aut: 'AT', swe: 'SE', nor: 'NO',
    dnk: 'DK', fin: 'FI', irl: 'IE', prt: 'PT', pol: 'PL', aus: 'AU', nzl: 'NZ', jpn: 'JP', chn: 'CN', ind: 'IN', bra: 'BR', arg: 'AR',
    zaf: 'ZA', sgp: 'SG', isr: 'IL', are: 'AE'
};

/** Codes that have a name but are not one country: unknown, European Union, United Nations, eurozone, test regions. */
const NOT_COUNTRIES = new Set(['ZZ', 'EU', 'UN', 'EZ', 'QO', 'XA', 'XB']);

/** An old code, for example DD for East Germany, has the name of the country that replaced it. Use only current codes. */
const isCurrent = (code: string) => !NOT_COUNTRIES.has(code) && new Intl.Locale(`und-${code}`).region === code;

const key = (text: string) => plainText(removeAccents(text.toLowerCase()));

let codes: Map<string, string> | null = null;

/** Makes the list of names from the country names that are part of Node.js. */
function allCodes(): Map<string, string> {
    const found = new Map<string, string>();
    const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
    const current = [...letters].flatMap((first) => [...letters].map((second) => first + second)).filter(isCurrent);
    const names = LANGUAGES.map((language) => new Intl.DisplayNames([language], { type: 'region', fallback: 'none' }));
    for (const code of current) {
        // English is first, so a name that two countries share in different languages keeps the English meaning.
        for (const name of names.map((list) => list.of(code))) {
            if (name !== undefined && !found.has(key(name))) {
                found.set(key(name), code);
            }
        }
    }
    for (const code of current) {
        // A two-letter code is a country only if the code has a name, and if no country name has the same letters.
        if (names[0]!.of(code) !== undefined && !found.has(code.toLowerCase())) {
            found.set(code.toLowerCase(), code);
        }
    }
    for (const [name, code] of Object.entries(OTHER_NAMES)) {
        found.set(name, code);
    }
    return found;
}

/**
 * Returns the two-letter code of a country, for example US for "USA", "U.S." and "United States".
 * Returns null if the text is not a country that the app knows.
 */
export function countryCode(text: string | null | undefined): string | null {
    codes ??= allCodes();
    return codes.get(key(text ?? '')) ?? null;
}

/** Returns the same value for all names of one country. A text that is not a known country stays as text. */
export function countryKey(text: string | null | undefined): string | null {
    const clean = text?.trim().toLowerCase() || null;
    return clean === null ? null : (countryCode(clean) ?? clean);
}
