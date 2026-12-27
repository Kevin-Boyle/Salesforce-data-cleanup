import { linkedInKey } from './accounts.ts';
import { hostOf } from './domains.ts';
import { isBlank, plainText } from './text.ts';

/** Checks for the values that research finds, before a person sees them. */

/** Returns the same text for two addresses of the same page. */
export function pageKey(url: string | null | undefined): string | null {
    const key = (url ?? '').trim().toLowerCase();
    return /^https?:\/\//.test(key)
        ? key.replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/#.*$/s, '').replace(/\/$/, '')
        : null;
}

/** Looks for a quote in the text of a page. Spaces, punctuation and case can be different. */
export function hasQuote(pageText: string | null, quote: string): boolean {
    const wanted = plainText(quote);
    return wanted.length >= 3 && ` ${plainText(pageText)} `.includes(` ${wanted} `);
}

/** Returns the digits of a whole number, or null if the text has a range or other words. */
export function exactNumber(text: string | null): string | null {
    let digits = (text ?? '').trim();
    if (/^[0-9]{1,3}(,[0-9]{3})+$/.test(digits)) {
        digits = digits.replaceAll(',', '');
    }
    return /^[1-9][0-9]{0,14}$/.test(digits) ? digits : null;
}

/** Returns the short address of a LinkedIn company page, or null for other pages. */
export function linkedInPage(url: string | null): string | null {
    if (isBlank(url) || !url.toLowerCase().includes('/company/')) {
        return null;
    }
    const host = hostOf(url);
    const key = linkedInKey(url);
    const isLinkedIn = host === 'linkedin.com' || (host ?? '').endsWith('.linkedin.com');
    return isLinkedIn && key !== null ? `https://www.linkedin.com/company/${key}` : null;
}
