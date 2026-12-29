/** Reads and writes files for a spreadsheet. */

/**
 * A spreadsheet runs a cell that starts with one of these marks as a formula. The quotation mark stops this.
 * A phone number, for example +1 303 555 0142, stays as it is.
 */
export function csvCell(value: unknown): string {
    const text = String(value ?? '');
    const safe = typeof value === 'string' && /^[=+\-@\t\r]/.test(text) && !/^[+-][\d ().-]*$/.test(text) ? `'${text}` : text;
    return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

export function makeCsv(lines: unknown[][]): string {
    return `\uFEFF${lines.map((line) => line.map(csvCell).join(',')).join('\r\n')}\r\n`;
}

/** Older versions of Excel do not save UTF-8. */
export function decodeText(bytes: ArrayBuffer): string {
    try {
        return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
        return new TextDecoder('windows-1252').decode(bytes);
    }
}

/** Uses the mark that is in the first line most often. In some countries, Excel puts a semicolon between the values. */
function separatorOf(text: string): string {
    const first = (/^[^\r\n]*/.exec(text)?.[0] ?? '').replace(/"[^"]*"/g, '');
    const counts = [',', ';', '\t'].map((mark) => ({ mark, count: first.split(mark).length }));
    return counts.reduce((best, item) => (item.count > best.count ? item : best)).mark;
}

/** Returns the lines of a file, without the lines that are empty. A value between quotation marks can have more than one line. */
export function parseCsv(source: string): string[][] {
    const text = source.replace(/^\uFEFF/, '');
    const separator = separatorOf(text);
    const lines: string[][] = [];
    let line: string[] = [];
    let cell = '';
    let isQuoted = false;
    const endCell = () => {
        line.push(cell.trim());
        cell = '';
    };
    const endLine = () => {
        endCell();
        if (line.some((value) => value !== '')) {
            lines.push(line);
        }
        line = [];
    };
    for (let i = 0; i < text.length; i++) {
        const mark = text[i]!;
        if (isQuoted) {
            if (mark !== '"') {
                cell += mark;
            } else if (text[i + 1] === '"') {
                cell += '"';
                i++;
            } else {
                isQuoted = false;
            }
        } else if (mark === '"' && cell.trim() === '') {
            cell = '';
            isQuoted = true;
        } else if (mark === separator) {
            endCell();
        } else if (mark === '\n' || mark === '\r') {
            if (mark === '\r' && text[i + 1] === '\n') {
                i++;
            }
            endLine();
        } else {
            cell += mark;
        }
    }
    endLine();
    return lines;
}

export type CheckKind = 'Account' | 'Person';

/** The names that people use for each column. The names have only letters. */
const COLUMN_NAMES = {
    company: ['company', 'companyname', 'account', 'accountname', 'organization', 'organisation', 'employer'],
    fullName: ['fullname', 'contactname', 'leadname', 'name'],
    firstName: ['firstname', 'first', 'givenname', 'forename'],
    lastName: ['lastname', 'last', 'surname', 'familyname'],
    email: ['email', 'emailaddress', 'workemail', 'businessemail'],
    title: ['title', 'jobtitle', 'position', 'role'],
    website: ['website', 'domain', 'url', 'web', 'companywebsite', 'companydomain', 'websiteurl'],
    phone: ['phone', 'phonenumber', 'telephone', 'businessphone', 'companyphone', 'mainphone', 'mobile', 'mobilephone'],
    linkedIn: ['linkedin', 'linkedinurl', 'linkedinpage', 'linkedinprofile', 'companylinkedin'],
    city: ['city', 'billingcity', 'town', 'mailingcity'],
    country: ['country', 'billingcountry', 'mailingcountry', 'countryregion']
};
export type CheckColumn = keyof typeof COLUMN_NAMES;
export const CHECK_COLUMNS: Record<CheckKind, CheckColumn[]> = {
    Account: ['company', 'website', 'phone', 'linkedIn', 'city', 'country'],
    Person: ['fullName', 'firstName', 'lastName', 'email', 'company', 'title', 'phone', 'linkedIn', 'website', 'city', 'country']
};

/** Finds the position of each column from the first line of the file. The user can change the result. */
export function guessColumns(kind: CheckKind, header: string[]): Partial<Record<CheckColumn, number>> {
    const names = header.map((name) => name.toLowerCase().replace(/[^a-z]/g, ''));
    return Object.fromEntries(CHECK_COLUMNS[kind].flatMap((column) => {
        // In a file of accounts, a column with only "Name" has the names of the companies.
        const known = kind === 'Account' && column === 'company' ? [...COLUMN_NAMES.company, 'name'] : COLUMN_NAMES[column];
        const position = known.map((name) => names.indexOf(name)).find((index) => index >= 0);
        return position === undefined ? [] : [[column, position]];
    }));
}
