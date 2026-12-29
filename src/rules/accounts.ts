import { companyDomain, hostOf, mainWord } from './domains.ts';
import { Match } from './match.ts';
import { cleanName, firstWord, initialsOf, isNameInside, isVerySimilar } from './names.ts';
import { countryKey } from './places.ts';
import { isBlank } from './text.ts';
import { isPlaceholder } from './values.ts';

/** The values of an account that the matching uses. */
export interface AccountKeys {
    clean: string;
    firstWord: string | null;
    initials: string | null;
    host: string | null;
    domain: string | null;
    mainWord: string | null;
    phone: string | null;
    linkedIn: string | null;
    city: string | null;
    /** The two-letter code of the country, or the text if the app does not know the country. */
    country: string | null;
    contactDomains: Set<string>;
}

export interface AccountText {
    name: string | null;
    website?: string | null;
    phone?: string | null;
    linkedIn?: string | null;
    city?: string | null;
    country?: string | null;
    contactDomains?: Iterable<string>;
}

export function accountKeys(source: AccountText): AccountKeys {
    const clean = cleanName(source.name);
    return {
        clean,
        firstWord: firstWord(clean),
        initials: initialsOf(clean),
        host: hostOf(source.website),
        domain: companyDomain(source.website),
        mainWord: mainWord(source.website),
        phone: phoneKey(source.phone),
        linkedIn: linkedInKey(source.linkedIn),
        city: source.city?.trim().toLowerCase() || null,
        country: countryKey(source.country),
        contactDomains: new Set(source.contactDomains ?? [])
    };
}

const isSame = (a: string | null, b: string | null) => !isBlank(a) && a === b;
/** People write one name with and without a space, for example "Data Works" and "DataWorks". */
const joined = (keys: AccountKeys) => keys.clean.replaceAll(' ', '');
const isInitials = (short: AccountKeys, long: AccountKeys) => long.initials !== null && short.clean === long.initials;

/**
 * Compares two accounts and gives points for each piece of evidence.
 * The points are starting values. Test them on pairs that a person has labelled.
 */
export function compareAccounts(a: AccountKeys, b: AccountKeys): Match {
    const match = new Match();
    let hasLink = false;

    if (isSame(a.domain, b.domain)) {
        match.add(50, `Same domain: ${a.domain}`);
        hasLink = true;
    } else if (isSame(a.mainWord, b.mainWord) && a.mainWord!.length > 2) {
        match.add(15, `Similar domains: ${a.domain} and ${b.domain}`);
        hasLink = true;
    }
    if (isSame(a.linkedIn, b.linkedIn)) {
        match.add(50, 'Same LinkedIn company page');
        hasLink = true;
    }

    if (isSame(joined(a), joined(b))) {
        match.add(40, 'Same name after removing legal endings and spaces');
    } else if (isVerySimilar(a.clean, b.clean)) {
        match.add(25, 'Very similar names');
    } else if (isInitials(a, b) || isInitials(b, a)) {
        match.add(20, 'One name is the initials of the other');
    }

    const shared = [...a.contactDomains].find((domain) => b.contactDomains.has(domain));
    if (shared !== undefined) {
        match.add(20, `Contacts on both accounts use ${shared}`);
        hasLink = true;
    }
    if (isSame(a.phone, b.phone)) {
        match.add(15, 'Same main phone number');
        hasLink = true;
    }
    if (isSame(a.city, b.city) && isSame(a.country, b.country)) {
        match.add(5, 'Same city and country');
    }
    if (!hasLink && a.domain !== null && b.domain !== null) {
        match.add(-25, `Different domains: ${a.domain} and ${b.domain}`);
    }
    const isOtherCountry = a.country !== null && b.country !== null && a.country !== b.country;
    if (isOtherCountry) {
        match.reasons.push('Check before you merge: the countries are different');
    }

    match.isFamily = isFamily(a, b, hasLink);
    if (match.isFamily) {
        match.reasons.push('These accounts can be a parent company and a part of it');
    }
    match.isExact = isSame(a.clean, b.clean) && isSame(a.domain, b.domain) && !isOtherCountry && !match.isFamily;
    return match.finish();
}

function isFamily(a: AccountKeys, b: AccountKeys, hasLink: boolean): boolean {
    if (isNameInside(a.clean, b.clean)) {
        return true;
    }
    // Two hosts of one domain are a sign only when the names are different.
    return hasLink && isSame(a.domain, b.domain) && a.host !== b.host && a.clean !== b.clean
        && !isInitials(a, b) && !isInitials(b, a);
}

/** Keeps the last ten digits, so a country code does not hide a match. */
export function phoneKey(phone: string | null | undefined): string | null {
    const digits = (phone ?? '').replace(/[^0-9]/g, '');
    return digits.length < 7 || isPlaceholder(digits) ? null : digits.slice(-10);
}

/** Returns the company name in a LinkedIn address, or a LinkedIn company number. */
export function linkedInKey(value: string | null | undefined): string | null {
    if (isBlank(value)) {
        return null;
    }
    let key = value.trim().toLowerCase();
    const start = key.indexOf('/company/');
    if (start >= 0) {
        key = key.slice(start + '/company/'.length).replace(/[/?#].*$/s, '');
    }
    return /^[\p{L}\p{N}%_-]{2,}$/u.test(key) && !isPlaceholder(key) ? key : null;
}
