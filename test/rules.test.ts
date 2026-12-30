import assert from 'node:assert/strict';
import { test } from 'node:test';
import { accountKeys, compareAccounts, linkedInKey, phoneKey, type AccountText } from '../src/rules/accounts.ts';
import { compareContacts, contactKeys } from '../src/rules/contacts.ts';
import { companyDomain, emailDomain, mainWord } from '../src/rules/domains.ts';
import { gradeAccount, letterFor, type GradeInput } from '../src/rules/grades.ts';
import { cleanName, initialsOf, isNameInside, isVerySimilar } from '../src/rules/names.ts';
import { findAccountPairs, findContactPairs, groupsOf, MAX_SHARED } from '../src/rules/pairs.ts';
import { countryCode, countryKey } from '../src/rules/places.ts';
import { exactNumber, hasQuote, linkedInPage, pageKey } from '../src/rules/research.ts';
import { removeAccents } from '../src/rules/text.ts';
import { isPlaceholder } from '../src/rules/values.ts';

function compare(nameA: string, siteA: string | null, nameB: string, siteB: string | null, more: Partial<AccountText> = {}) {
    const a = accountKeys({ name: nameA, website: siteA, ...more });
    const b = accountKeys({ name: nameB, website: siteB, ...more });
    const forward = compareAccounts(a, b);
    const backward = compareAccounts(b, a);
    assert.equal(forward.score, backward.score, 'The order of the accounts changed the score');
    assert.equal(forward.isFamily, backward.isFamily);
    return forward;
}

test('accounts: finds pairs that a comparison of the names only misses', () => {
    assert.equal(compare('IBM', 'us.ibm.com', 'International Business Machines', 'ibm.com').strength, 'Likely');
    assert.equal(compare('The Boeing Company', 'boeing.com', 'Boeing', 'boeing.co.uk').strength, 'Possible');
    assert.equal(compare('JPMorgan Chase', 'jpmorganchase.com', 'J.P. Morgan Chase & Co.', 'www.jpmorganchase.com').strength, 'Likely');
    assert.equal(compare('Acme Co., Inc.', 'acme.com', 'Acme', 'https://acme.com/').strength, 'Likely');
    assert.equal(compare('Initech LLC', null, 'Initech', 'n/a').strength, 'Possible');
});

test('accounts: keeps different companies apart', () => {
    assert.equal(compare('Apex Group', 'apexgroup.com', 'Apex Solutions', 'apexsolutions.io').strength, 'Weak');
    assert.equal(compare('Delta Systems', null, 'Delta Partners', null).strength, 'Weak');
    assert.equal(compare('Mercury', 'mercury.com', 'Mercury', 'mercuryinsurance.com').strength, 'Weak');
    assert.equal(compare('Acme', 'gmail.com', 'Zenith', 'gmail.com').score, 0);
});

test('accounts: finds a parent company and its part', () => {
    assert.equal(compare('Globex', 'globex.com', 'Globex Research', 'research.globex.com').isFamily, true);
    assert.equal(compare('IBM', 'us.ibm.com', 'International Business Machines', 'ibm.com').isFamily, false);
    assert.equal(compare('Acme', 'acme.com', 'Acme Inc', 'www.acme.com').isFamily, false);
});

test('accounts: uses phone, LinkedIn page and contact domains', () => {
    const match = compare('Umbrella', null, 'Umbrella Holdings', null, {
        phone: '+1 (415) 555-0100', contactDomains: ['umbrella.com'], linkedIn: 'https://www.linkedin.com/company/Umbrella/about'
    });
    assert.equal(match.score, 85);
    assert.equal(phoneKey('415.555.0100'), phoneKey('+1 (415) 555-0100'));
    assert.equal(phoneKey('-'), null);
    assert.equal(linkedInKey('n/a'), null);
});

const contact = (firstName: string | null, lastName: string | null, accountId: string, email: string | null, title: string | null = null) =>
    contactKeys({ firstName, lastName, accountId, emails: [email], title });

test('contacts: compares emails', () => {
    assert.equal(compareContacts(contact('Pat', 'Lee', 'A', 'PAT@acme.com'), contact('P', 'Lee', 'B', 'pat@acme.com ')).strength, 'Likely');
    assert.equal(compareContacts(contact('Pat', 'Lee', 'A', 'pat+news@acme.com'), contact('Pat', 'Lee', 'B', 'pat@acme.com')).strength, 'Likely');
    assert.equal(compareContacts(contact('Pat', 'Lee', 'A', 'pat.lee@acme.com'), contact('Pat', 'Lee', 'B', 'patlee@acme.com')).strength, 'Possible');
    assert.equal(compareContacts(contact('Pat', 'Lee', 'A', 'info@acme.com'), contact('Sam', 'Roe', 'A', 'info@acme.com')).score, 0);
});

test('contacts: compares names on one account only', () => {
    assert.equal(compareContacts(contact('Robert', 'Smith', 'A', null), contact('Bob', 'Smith', 'A', null)).strength, 'Possible');
    assert.equal(compareContacts(contact('Lee', 'Pat', 'A', null), contact('Pat', 'Lee', 'A', null)).strength, 'Possible');
    assert.equal(compareContacts(contact('Robert', 'Smith', 'A', null), contact('Robert', 'Smith', 'B', null)).score, 0);
    assert.equal(compareContacts(contact('Anna', 'Smith', 'A', null), contact('Bob', 'Smith', 'A', null)).score, 0);
    assert.equal(compareContacts(contact('José', "O'Neil", 'A', null, 'CTO'), contact('Jose', 'ONeil', 'A', null, 'CTO')).strength, 'Likely');
    assert.equal(compareContacts(contact(null, null, 'A', null), contact(null, null, 'A', null)).score, 0);
    assert.equal(compareContacts(contact(null, 'Lee', 'A', null), contact(null, 'Lee', 'A', null)).score, 0);
});

test('pairs: finds initials, names in the wrong order and emails that are almost the same', async () => {
    const accounts = new Map([
        ['1', accountKeys({ name: 'IBM', website: 'us.ibm.com' })],
        ['2', accountKeys({ name: 'International Business Machines', phone: '914 499 1900' })],
        ['3', accountKeys({ name: 'Zenith', phone: '+1 914 499 1900' })],
        ['4', accountKeys({ name: 'International Business Machines Corp' })]
    ]);
    assert.deepEqual((await findAccountPairs(accounts)).map((pair) => pair.ids), [['2', '4']]);
    const contacts = new Map([
        ['1', contact('Lee', 'Pat', 'A', null)], ['2', contact('Pat', 'Lee', 'A', null)],
        ['3', contact('Ana', 'Roe', 'B', 'ana.roe@acme.com')], ['4', contact('Ana', 'Roe', 'C', 'anaroe@acme.com')]
    ]);
    assert.deepEqual((await findContactPairs(contacts)).map((pair) => pair.ids).sort(), [['1', '2'], ['3', '4']]);
});

test('pairs: ignores a value that too many records share', async () => {
    const many = new Map(Array.from({ length: MAX_SHARED + 1 }, (_, i) => [String(i), accountKeys({ name: `${i}x`, website: 'acme.com' })]));
    assert.equal((await findAccountPairs(many)).length, 0);
});

const full: GradeInput = {
    website: 'acme.com', industry: 'Manufacturing', employees: 250, city: 'Boston', country: 'United States', description: 'Makes anvils',
    linkedIn: 'linkedin.com/company/acme', type: 'Customer', ownerIsActive: true, contactsWithEmail: 2, hasRecentActivity: true, hasOpenOpportunity: false
};

test('grades: a complete account gets an A and an empty account gets an F', () => {
    assert.deepEqual(gradeAccount(full), { score: 100, letter: 'A', missing: [] });
    const empty = gradeAccount({
        website: null, industry: null, employees: null, city: null, country: null, description: null, linkedIn: null, type: null,
        ownerIsActive: false, contactsWithEmail: 0, hasRecentActivity: false, hasOpenOpportunity: false
    });
    assert.deepEqual([empty.score, empty.letter, empty.missing.length], [0, 'F', 10]);
});

test('grades: placeholders get no points', () => {
    const grade = gradeAccount({ ...full, website: 'n/a', industry: 'Unknown', description: '-', city: 'TBD' });
    assert.deepEqual([grade.score, grade.letter, grade.missing.length], [50, 'D', 4]);
    for (const value of [null, '', ' ', '-', 'N/A', 'n.a.', 'none', '0000', 'zzzzzz', '???']) {
        assert.equal(isPlaceholder(value), true, `Value: ${value}`);
    }
    for (const value of ['Acme', '3M', '415-555-0100', '株式会社']) {
        assert.equal(isPlaceholder(value), false, `Value: ${value}`);
    }
});

test('grades: uses the limits', () => {
    const letters = [85, 84, 70, 69, 50, 49, 30, 29].map((points) => letterFor(points, true)).join('');
    assert.equal(letters, 'ABBCCDDF');
    assert.equal(letterFor(75, false), 'D');
});

test('domains: gets the registered domain', () => {
    assert.equal(companyDomain('https://us.ibm.com/products?x=1'), 'ibm.com');
    assert.equal(companyDomain('WWW.Boeing.co.uk/'), 'boeing.co.uk');
    assert.equal(companyDomain('http://user@shop.acme.com:8080#top'), 'acme.com');
    assert.equal(companyDomain('shop.acme.com.pl'), 'acme.com.pl');
    assert.equal(mainWord('boeing.co.uk'), 'boeing');
    assert.equal(emailDomain('Pat@mail.ACME.com'), 'acme.com');
    for (const value of [null, '', 'n/a', '-', 'acme', 'co.uk', 'gmail.com', 'https://www.linkedin.com/company/acme', 'acme.wixsite.com', 'not a site.com', '10.0.0.1']) {
        assert.equal(companyDomain(value), null, `Value: ${value}`);
    }
});

test('names: cleans names, and a second cleaning changes nothing', () => {
    const names = {
        'Acme Co., Inc.': 'acme', 'The Boeing Company': 'boeing', 'J.P. Morgan Chase & Co.': 'jp morgan chase', 'Société Générale S.A.': 'societe generale',
        'Apex Group Ltd': 'apex group', 'The Company': 'company', '  ': '', 株式会社: '株式会社', 'The The': 'the', 'Co Co Inc': 'co'
    };
    for (const [name, clean] of Object.entries(names)) {
        assert.equal(cleanName(name), clean);
        assert.equal(cleanName(clean), clean);
    }
    assert.equal(removeAccents('àçéîñøüßłőř'), 'aceinousslor'.replace('ss', removeAccents('ß')));
});

test('names: finds initials, similar names and names inside other names', () => {
    assert.equal(initialsOf('international business machines'), 'ibm');
    assert.equal(initialsOf('acme tools'), null);
    assert.equal(isVerySimilar('jpmorgan chase', 'jp morgan chase'), true);
    assert.equal(isVerySimilar('', 'acme'), false);
    assert.equal(isNameInside('globex', 'globex research'), true);
    assert.equal(isNameInside('globex', 'globexia'), false);
});

test('research: checks addresses, quotes, numbers and LinkedIn pages', () => {
    assert.equal(pageKey('https://www.Acme.com/about/#team'), 'acme.com/about');
    assert.equal(pageKey('javascript:alert(1)'), null);
    const page = 'About us.\n\nAcme has  “240 people” in Denver, Colorado.';
    assert.equal(hasQuote(page, 'Acme has "240 people" in Denver'), true);
    for (const quote of ['Acme has 2400 people', 'me has 240', '...']) {
        assert.equal(hasQuote(page, quote), false, quote);
    }
    assert.equal(exactNumber(' 1,200 '), '1200');
    for (const value of [null, '', '201-500', '1,000+', 'about 250', '0', '1.5', '12,34']) {
        assert.equal(exactNumber(value), null, `Value: ${value}`);
    }
    assert.equal(linkedInPage('https://uk.linkedin.com/company/Acme-Inc/about?x=1'), 'https://www.linkedin.com/company/acme-inc');
    for (const url of ['https://www.linkedin.com/in/some-person', 'https://linkedin.com.example.org/company/acme', 'acme']) {
        assert.equal(linkedInPage(url), null, url);
    }
});

test('countries: gives one code to all names of a country', () => {
    for (const name of ['USA', 'U.S.', 'us', 'United States', ' united states of america ', 'Vereinigte Staaten']) {
        assert.equal(countryCode(name), 'US', name);
    }
    assert.equal(countryCode('Deutschland'), 'DE');
    assert.equal(countryCode('Germany'), 'DE');
    assert.equal(countryCode('UK'), 'GB');
    assert.equal(countryCode('España'), 'ES');
    assert.equal(countryCode('Türkiye'), countryCode('Turkey'));
    for (const name of ['Narnia', 'n/a', '', null, 'EU', 'ZZ']) {
        assert.equal(countryCode(name), null, String(name));
    }
    assert.equal(countryKey('Narnia '), 'narnia');
    assert.equal(countryKey(' '), null);
});

test('accounts: two names of one country are the same country', () => {
    const keys = (country: string) => accountKeys({ name: 'Acme', website: 'acme.com', city: 'Denver', country });
    const same = compareAccounts(keys('United States'), keys('USA'));
    assert.equal(same.reasons.includes('Same city and country'), true);
    assert.equal(same.reasons.some((reason) => reason.includes('countries are different')), false);
    const different = compareAccounts(keys('United States'), keys('Canada'));
    assert.equal(different.reasons.some((reason) => reason.includes('countries are different')), true);
});

test('contacts: finds one person on two accounts', async () => {
    const person = (accountId: string, accountGroup: string | undefined, phone: string | null, firstName = 'Dana') =>
        contactKeys({ firstName, lastName: 'Holt', accountId, accountGroup, phone, emails: [] });
    // The accounts are possible duplicates.
    assert.deepEqual(compareContacts(person('A', 'A', null), person('B', 'A', null)).reasons, ['Same name on two accounts that are possible duplicates']);
    assert.equal(compareContacts(person('A', 'A', null), person('B', 'A', null)).strength, 'Possible');
    assert.equal(compareContacts(person('A', 'A', '415 555 0100'), person('B', 'A', '+1 415 555 0100')).score, 65);
    assert.equal(compareContacts(person('A', 'A', null, 'Dan'), person('B', 'A', null, 'Daniel')).strength, 'Weak');
    // The accounts are not duplicates. The name is not sufficient without the phone number.
    assert.equal(compareContacts(person('A', undefined, null), person('B', undefined, null)).score, 0);
    assert.equal(compareContacts(person('A', undefined, '415 555 0100'), person('B', undefined, '415 555 0100')).score, 60);
    assert.equal(compareContacts(person('A', undefined, '415 555 0100'), person('B', undefined, '415 555 0199')).score, 0);
    // The same account gives the same result as before.
    assert.equal(compareContacts(person('A', undefined, null), person('A', undefined, null)).score, 50);

    const found = await findContactPairs(new Map([
        ['1', person('A', 'A', null)], ['2', person('B', 'A', null)], ['3', person('C', undefined, '415 555 0100')], ['4', person('D', undefined, '415 555 0100')]
    ]));
    assert.deepEqual(found.map((pair) => pair.ids.join('-')).sort(), ['1-2', '3-4']);
});

test('groups: puts accounts that are linked by pairs in one group', () => {
    const groups = groupsOf([['B', 'C'], ['A', 'B'], ['X', 'Y']]);
    assert.equal(groups.get('A'), groups.get('C'));
    assert.equal(groups.get('B'), 'A');
    assert.equal(groups.get('X'), groups.get('Y'));
    assert.notEqual(groups.get('A'), groups.get('X'));
    assert.equal(groups.get('Z'), undefined);
});
