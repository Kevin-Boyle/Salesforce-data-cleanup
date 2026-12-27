import { linkedInKey } from './accounts.ts';
import { companyDomain } from './domains.ts';
import { hasValue } from './values.ts';

export const GRADES = ['A', 'B', 'C', 'D', 'F'] as const;
export type Letter = (typeof GRADES)[number];

export interface GradeInput {
    website: string | null;
    industry: string | null;
    employees: number | null;
    city: string | null;
    country: string | null;
    description: string | null;
    linkedIn: string | null;
    type: string | null;
    ownerIsActive: boolean;
    contactsWithEmail: number;
    hasRecentActivity: boolean;
    hasOpenOpportunity: boolean;
}

export interface Grade {
    score: number;
    letter: Letter;
    missing: string[];
}

/** Gives an account a grade from A to F and lists the missing items. */
export function gradeAccount(value: GradeInput): Grade {
    const hasDomain = companyDomain(value.website) !== null;
    const items: [present: boolean, points: number, label: string][] = [
        [hasDomain, 25, 'Website'],
        [hasValue(value.industry), 10, 'Industry'],
        [value.employees !== null && value.employees > 0, 10, 'Employees'],
        [hasValue(value.city) && hasValue(value.country), 10, 'Location'],
        [hasValue(value.description), 5, 'Description'],
        [linkedInKey(value.linkedIn) !== null, 5, 'LinkedIn page'],
        [hasValue(value.type), 5, 'Type'],
        [value.ownerIsActive, 5, 'Active owner'],
        [value.contactsWithEmail > 0, 15, 'Contact with email'],
        [value.hasRecentActivity || value.hasOpenOpportunity, 10, 'Recent activity']
    ];
    const score = items.reduce((sum, [present, points]) => sum + (present ? points : 0), 0);
    return {
        score,
        letter: letterFor(score, hasDomain),
        missing: items.filter(([present]) => !present).map(([, , label]) => label)
    };
}

/** An account without a valid company domain cannot get a grade above D. */
export function letterFor(points: number, hasDomain: boolean): Letter {
    if (points < 30) {
        return 'F';
    }
    if (points < 50 || !hasDomain) {
        return 'D';
    }
    if (points < 70) {
        return 'C';
    }
    return points < 85 ? 'B' : 'A';
}
