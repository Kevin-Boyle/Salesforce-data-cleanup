import { getDomain } from 'tldts';
import { isBlank } from './text.ts';

/** Many unrelated companies use these domains. */
const SHARED_DOMAINS = new Set([
    'gmail.com', 'googlemail.com', 'yahoo.com', 'outlook.com', 'hotmail.com', 'live.com',
    'msn.com', 'aol.com', 'icloud.com', 'me.com', 'mac.com', 'proton.me', 'protonmail.com',
    'gmx.com', 'gmx.de', 'web.de', 'mail.com', 'mail.ru', 'yandex.ru', 'qq.com', '163.com',
    'comcast.net', 'verizon.net', 'att.net', 'sbcglobal.net',
    'linkedin.com', 'facebook.com', 'twitter.com', 'x.com', 'instagram.com', 'youtube.com',
    'crunchbase.com', 'wikipedia.org', 'bit.ly', 'linktr.ee',
    'wixsite.com', 'wordpress.com', 'blogspot.com', 'weebly.com', 'squarespace.com',
    'myshopify.com', 'github.io', 'herokuapp.com', 'webflow.io', 'godaddysites.com',
    'example.com', 'test.com', 'none.com', 'na.com', 'unknown.com'
]);

/** Returns the host name, or null if the value is not a website. */
export function hostOf(website: string | null | undefined): string | null {
    if (isBlank(website)) {
        return null;
    }
    const value = website
        .trim()
        .toLowerCase()
        .replace(/^[a-z][a-z0-9+.-]*:\/\//, '')
        .replace(/[/?#].*$/s, '')
        .replace(/^.*@/, '')
        .replace(/:[0-9]+$/, '')
        .replace(/^www[0-9]?\./, '')
        .replace(/\.$/, '');
    return /^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9]$/.test(value) ? value : null;
}

/** Returns the registered domain, or null if many companies share it. For us.example.co.uk, this is example.co.uk. */
export function companyDomain(website: string | null | undefined): string | null {
    const host = hostOf(website);
    const domain = host === null ? null : getDomain(host);
    return domain === null || SHARED_DOMAINS.has(domain) ? null : domain;
}

/** Returns the first part of the company domain. For acme.co.uk, this is acme. */
export function mainWord(website: string | null | undefined): string | null {
    return companyDomain(website)?.split('.')[0] ?? null;
}

export function emailDomain(email: string | null | undefined): string | null {
    return isBlank(email) || !email.includes('@') ? null : companyDomain(email.slice(email.lastIndexOf('@') + 1));
}
