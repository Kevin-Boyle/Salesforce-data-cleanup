import { phoneKey } from './accounts.ts';
import { Match } from './match.ts';
import { editDistance, isBlank, removeAccents } from './text.ts';
import { hasValue, isEmail } from './values.ts';

const SHARED_MAILBOXES = new Set([
    'info', 'sales', 'support', 'contact', 'admin', 'office', 'hello', 'help', 'marketing',
    'billing', 'accounts', 'accounting', 'hr', 'jobs', 'careers', 'press', 'team', 'noreply'
]);

/** Each line holds the short forms of one name. */
const NAME_FAMILIES = [
    'alexander,alexandra,alex,sasha', 'andrew,andy,drew', 'anthony,tony', 'barbara,barb',
    'benjamin,ben', 'catherine,katherine,kathryn,cathy,kathy,kate,katie', 'charles,charlie,chuck',
    'christopher,christine,christina,chris', 'daniel,dan,danny', 'david,dave', 'deborah,debbie,deb',
    'donald,don', 'edward,ed,eddie,ted', 'elizabeth,liz,beth,betsy,eliza', 'frederick,fred',
    'gregory,greg', 'james,jim,jimmy,jamie', 'jeffrey,jeff', 'jennifer,jen,jenny', 'john,jack,johnny',
    'jonathan,jon', 'joseph,joe,joey', 'joshua,josh', 'kenneth,ken', 'lawrence,larry',
    'margaret,maggie,meg,peggy', 'matthew,matt', 'michael,mike,mick', 'nathaniel,nathan,nate',
    'nicholas,nick', 'pamela,pam', 'patricia,patrick,pat,patty', 'peter,pete', 'philip,phillip,phil',
    'rebecca,becky', 'richard,rich,rick,dick', 'robert,rob,bob,bobby', 'ronald,ron',
    'samuel,samantha,sam', 'stephen,steven,steve', 'susan,sue', 'theodore,ted,theo',
    'thomas,tom,tommy', 'timothy,tim', 'victoria,vicky,tori', 'william,will,bill,billy', 'zachary,zach'
].map((line) => new Set(line.split(',')));

export interface ContactKeys {
    firstName: string;
    lastName: string;
    accountId: string | null;
    /**
     * The same value for the contacts of all accounts that are possible duplicates of each other.
     * It is the account ID if the account has no possible duplicate.
     */
    accountGroup: string | null;
    title: string | null;
    phone: string | null;
    linkedIn: string | null;
    emails: string[];
}

export interface ContactText {
    firstName: string | null;
    lastName: string | null;
    accountId: string | null;
    accountGroup?: string | null;
    title?: string | null;
    phone?: string | null;
    linkedIn?: string | null;
    emails?: (string | null | undefined)[];
}

export function contactKeys(source: ContactText): ContactKeys {
    const profile = /\/in\/([^/?#]+)/.exec((source.linkedIn ?? '').trim().toLowerCase());
    const emails = (source.emails ?? []).filter(isEmail).map((email) => email.trim().toLowerCase());
    return {
        firstName: nameKey(source.firstName),
        lastName: nameKey(source.lastName),
        accountId: source.accountId,
        accountGroup: source.accountGroup ?? source.accountId,
        title: source.title?.trim().toLowerCase() || null,
        phone: phoneKey(source.phone),
        linkedIn: profile?.[1] ?? null,
        emails: [...new Set(emails)]
    };
}

/** Compares two contacts and gives points for each piece of evidence. */
export function compareContacts(a: ContactKeys, b: ContactKeys): Match {
    const match = new Match();
    const hasSameEmail = addEmailEvidence(match, a, b);
    if (a.linkedIn !== null && a.linkedIn === b.linkedIn) {
        match.add(90, 'Same LinkedIn profile');
    }
    const level = nameLevel(a, b);
    const isSameAccount = a.accountId !== null && a.accountId === b.accountId;
    const isSameGroup = a.accountGroup !== null && a.accountGroup === b.accountGroup;
    const hasSamePhone = a.phone !== null && a.phone === b.phone;
    if (level > 0 && (isSameAccount || isSameGroup)) {
        if (isSameAccount) {
            match.add(level === 2 ? 50 : 40, level === 2 ? 'Same name on the same account' : 'Similar names on the same account');
        } else {
            // The accounts are only possible duplicates, so this evidence has fewer points than the same account.
            match.add(level === 2 ? 40 : 30, level === 2 ? 'Same name on two accounts that are possible duplicates' : 'Similar names on two accounts that are possible duplicates');
        }
        if (hasSamePhone) {
            match.add(25, 'Same phone number');
        }
        if (hasValue(a.title) && a.title === b.title) {
            match.add(20, 'Same job title');
        }
    } else if (level > 0 && hasSamePhone) {
        match.add(level === 2 ? 60 : 45, level === 2 ? 'Same name and phone number on different accounts' : 'Similar names and the same phone number on different accounts');
    }
    match.isExact = hasSameEmail && level === 2 && isSameAccount;
    return match.finish();
}

/** Returns true if the two contacts have the same personal address. */
function addEmailEvidence(match: Match, a: ContactKeys, b: ContactKeys): boolean {
    const personal = (keys: ContactKeys) => keys.emails.filter((email) => !isSharedMailbox(email));
    const same = personal(a).find((email) => b.emails.includes(email));
    if (same !== undefined) {
        match.add(90, `Same email: ${same}`);
        return true;
    }
    for (const first of personal(a)) {
        for (const second of personal(b)) {
            const firstKey = withoutTag(first);
            const secondKey = withoutTag(second);
            if (firstKey === secondKey) {
                match.add(80, `Same email without the +tag: ${firstKey}`);
                return false;
            }
            const sameDomain = firstKey.split('@')[1] === secondKey.split('@')[1];
            if (sameDomain && nameLevel(a, b) > 0 && editDistance(firstKey, secondKey, 2) <= 2) {
                match.add(45, `Almost the same email: ${first} and ${second}`);
                return false;
            }
        }
    }
    return false;
}

/** Returns 2 for the same name, 1 for a related name, and 0 for different names. */
export function nameLevel(a: ContactKeys, b: ContactKeys): 0 | 1 | 2 {
    if (a.lastName === '' || b.lastName === '') {
        return 0;
    }
    if (a.lastName === b.lastName) {
        if (a.firstName !== '' && a.firstName === b.firstName) {
            return 2;
        }
        return isRelatedFirstName(a.firstName, b.firstName) ? 1 : 0;
    }
    return a.firstName !== '' && a.firstName === b.lastName && a.lastName === b.firstName ? 1 : 0;
}

export function isRelatedFirstName(a: string, b: string): boolean {
    if (a === '' || b === '') {
        return false;
    }
    if (a.length === 1 || b.length === 1) {
        return a[0] === b[0];
    }
    const first = a.split(' ')[0]!;
    const second = b.split(' ')[0]!;
    return first === second
        || NAME_FAMILIES.some((family) => family.has(first) && family.has(second))
        || (first.length > 4 && editDistance(first, second, 1) === 1);
}

export function nameKey(name: string | null | undefined): string {
    return isBlank(name)
        ? ''
        : removeAccents(name.toLowerCase()).replace(/[.'’]/g, '').replace(/[^\p{L}]+/gu, ' ').trim();
}

export function isSharedMailbox(email: string): boolean {
    return SHARED_MAILBOXES.has(email.split('@')[0]!);
}

/** The scan uses this to compare addresses that are the same without the tag. */
export function withoutTag(email: string): string {
    const [name, domain] = email.split('@');
    return `${name!.split('+')[0]}@${domain}`;
}
