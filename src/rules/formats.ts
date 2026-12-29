import { countryCode } from './places.ts';
import { plainText, removeAccents } from './text.ts';

/** Finds different spellings of one value: countries, states, phone numbers and industries. */

/** choice: the field has a list of values, and the text is almost the same as one of them. */
export type FormatKind = 'country' | 'state' | 'phone' | 'choice';

/** The states of the countries where people mix short and long names. */
const STATES: Record<string, string> = {
    US: 'AL Alabama,AK Alaska,AZ Arizona,AR Arkansas,CA California,CO Colorado,CT Connecticut,DE Delaware,DC District of Columbia,FL Florida,GA Georgia,HI Hawaii,ID Idaho,IL Illinois,IN Indiana,IA Iowa,KS Kansas,KY Kentucky,LA Louisiana,ME Maine,MD Maryland,MA Massachusetts,MI Michigan,MN Minnesota,MS Mississippi,MO Missouri,MT Montana,NE Nebraska,NV Nevada,NH New Hampshire,NJ New Jersey,NM New Mexico,NY New York,NC North Carolina,ND North Dakota,OH Ohio,OK Oklahoma,OR Oregon,PA Pennsylvania,PR Puerto Rico,RI Rhode Island,SC South Carolina,SD South Dakota,TN Tennessee,TX Texas,UT Utah,VT Vermont,VA Virginia,WA Washington,WV West Virginia,WI Wisconsin,WY Wyoming',
    CA: 'AB Alberta,BC British Columbia,MB Manitoba,NB New Brunswick,NL Newfoundland and Labrador,NS Nova Scotia,NT Northwest Territories,NU Nunavut,ON Ontario,PE Prince Edward Island,QC Quebec,SK Saskatchewan,YT Yukon',
    AU: 'ACT Australian Capital Territory,NSW New South Wales,NT Northern Territory,QLD Queensland,SA South Australia,TAS Tasmania,VIC Victoria,WA Western Australia'
};

const key = (text: string) => plainText(removeAccents(text.toLowerCase()));
/** People also write short names with points, for example "N.Y." */
const shortKey = (text: string) => text.toLowerCase().replace(/[^a-z]/g, '');

const states = Object.entries(STATES).flatMap(([country, list]) => list.split(',').map((item) => {
    const space = item.indexOf(' ');
    return { code: `${country}-${item.slice(0, space)}`, name: item.slice(space + 1) };
}));
const stateNames = new Map(states.map(({ code, name }) => [code, name]));
const stateCodes = new Map(states.flatMap(({ code, name }) => [[`${code.slice(0, 2)}:${key(name)}`, code], [`${code.slice(0, 2)}:${shortKey(code.slice(3))}`, code]]));

/** Returns for example US-CO for "Colorado", "CO" and "C.O." Without the country, "CA" and "WA" are not clear. */
export function stateCode(text: string, country: string | null): string | null {
    const place = countryCode(country);
    return place === null ? null : (stateCodes.get(`${place}:${key(text)}`) ?? stateCodes.get(`${place}:${shortKey(text)}`) ?? null);
}

/** The forms of a phone number in the United States and Canada. The number has ten digits. */
const PHONE_STYLES = {
    '(303) 555-0142': (a: string, b: string, c: string) => `(${a}) ${b}-${c}`,
    '303-555-0142': (a: string, b: string, c: string) => `${a}-${b}-${c}`,
    '303.555.0142': (a: string, b: string, c: string) => `${a}.${b}.${c}`,
    '+1 303 555 0142': (a: string, b: string, c: string) => `+1 ${a} ${b} ${c}`,
    '+1 303-555-0142': (a: string, b: string, c: string) => `+1 ${a}-${b}-${c}`,
    '+13035550142': (a: string, b: string, c: string) => `+1${a}${b}${c}`
};
export type PhoneStyle = keyof typeof PHONE_STYLES;
export const PHONE_STYLE_NAMES = Object.keys(PHONE_STYLES) as PhoneStyle[];
export const OTHER_STYLE = 'Other forms';
/** The code of all phone numbers that the app can write in a different form. */
export const PHONE_CODE = '1';

/** Returns the ten digits, or null if the number is not clearly a number in the United States or Canada. */
function phoneDigits(text: string, country: string | null): string | null {
    // Letters are usually an extension.
    if (/\p{L}/u.test(text)) {
        return null;
    }
    const digits = text.replace(/\D/g, '');
    const hasCode = digits.length === 11 && digits.startsWith('1');
    const isHere = digits.length === 10 && !text.trim().startsWith('+') && ['US', 'CA'].includes(countryCode(country) ?? '');
    const ten = hasCode ? digits.slice(1) : digits;
    return (hasCode || isHere) && /^[2-9]\d\d[2-9]\d{6}$/.test(ten) ? ten : null;
}

export function writePhone(text: string, country: string | null, style: string): string | null {
    const digits = phoneDigits(text, country);
    const write = Object.hasOwn(PHONE_STYLES, style) ? PHONE_STYLES[style as PhoneStyle] : undefined;
    return digits === null || !write ? null : write(digits.slice(0, 3), digits.slice(3, 6), digits.slice(6));
}

export interface Spelling {
    /** The same for all spellings of one value. */
    code: string;
    /** The text, or the name of the form for a phone number. */
    spelling: string;
}

/** @param choices the values of the list, for a field with a list */
export function spellingOf(kind: FormatKind, text: string, country: string | null, choices: string[] = []): Spelling | null {
    switch (kind) {
        case 'country': {
            const code = countryCode(text);
            return code === null ? null : { code, spelling: text };
        }
        case 'state': {
            const code = stateCode(text, country);
            return code === null ? null : { code, spelling: text };
        }
        case 'phone':
            return phoneDigits(text, country) === null
                ? null
                : { code: PHONE_CODE, spelling: PHONE_STYLE_NAMES.find((style) => writePhone(text, country, style) === text) ?? OTHER_STYLE };
        case 'choice': {
            const wanted = choiceKey(text);
            const found = choices.includes(text) ? [] : choices.filter((choice) => choiceKey(choice) === wanted);
            return found.length === 1 ? { code: found[0]!, spelling: text } : null;
        }
    }
}

const choiceKey = (text: string) => key(text.replaceAll('&', ' and '));

/** The usual name of a value, for the page. */
export function nameOfCode(kind: FormatKind, code: string): string {
    switch (kind) {
        case 'country': return new Intl.DisplayNames(['en'], { type: 'region' }).of(code) ?? code;
        case 'state': return stateNames.get(code) ?? code;
        case 'phone': return 'United States and Canada';
        case 'choice': return code;
    }
}

/** Returns the new text, or null if the app cannot change this value to the target. */
export function writeAs(kind: FormatKind, text: string, country: string | null, target: string): string | null {
    return kind === 'phone' ? writePhone(text, country, target) : target;
}
