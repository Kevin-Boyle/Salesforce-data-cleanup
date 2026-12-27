/** The data that the server and the pages send to each other. */
import type { Letter } from '../rules/grades.ts';
import type { Strength } from '../rules/match.ts';

export type ObjectName = 'Account' | 'Contact';

export interface Choice {
    label: string;
    value: string;
}

export interface FieldInfo {
    name: string;
    label: string;
    /** The Salesforce field type in lowercase, for example "picklist". */
    type: string;
    canEdit: boolean;
    isRequired: boolean;
    maxLength: number;
    lookupObject: string | null;
    choices: Choice[] | null;
}

export interface RecordData {
    id: string;
    name: string;
    /** The time of the last change. The merge stops if this is different later. */
    version: string;
    values: Record<string, string | null>;
    /** Names of the records that lookup fields point to. The key is the field name. */
    names: Record<string, string>;
}

export interface LinkedObject {
    objectName: string;
    fieldName: string;
}

export interface Relation extends LinkedObject {
    label: string;
    /** One count for each record, in the order of the record IDs. */
    counts: number[];
    canRedirect: boolean;
    /** Set when the app could not count the linked records. */
    problem: string | null;
}

export interface LinkedRecord {
    id: string;
    name: string;
}

export interface Redirect extends LinkedObject {
    recordId: string;
    newParentId: string;
}

export interface MergeRequest {
    objectName: ObjectName;
    masterId: string;
    removeIds: string[];
    /** The versions that the user saw, by record ID. */
    versions: Record<string, string>;
    /** The final value of each field that must change on the master. */
    values: Record<string, string | null>;
    redirects: Redirect[];
    /** The relationships that have linked records. The snapshot saves their IDs. */
    linkedObjects: LinkedObject[];
}

export type LogStatus = 'Started' | 'Completed' | 'Check' | 'Failed' | 'Restored';
export type LogAction = 'Merge' | 'Nest' | 'Reassign' | 'Delete' | 'Update' | 'Restore';

export interface Outcome {
    /** Completed: done. Check: done, but a person must look at it. Failed: nothing was changed. */
    status: 'Completed' | 'Check' | 'Failed';
    notes: string[];
}

export interface MergeOutcome extends Outcome {
    isMerged: boolean;
}

export interface LogEntry {
    id: number;
    action: LogAction;
    status: LogStatus;
    objectName: ObjectName;
    recordId: string | null;
    summary: string;
    notes: string[];
    person: string;
    at: string;
    canRestore: boolean;
}

export interface Summary {
    org: { name: string; user: string; url: string; isSandbox: boolean; isDemo: boolean };
    changesEnabled: boolean;
    scan: ScanProgress | null;
    lastScan: string | null;
    likelyAccounts: number;
    likelyContacts: number;
    newAccounts7: number;
    newAccounts30: number;
    accounts: number;
    grades: Record<Letter, number>;
    /** The number of accounts in each grade at the scan before the last one. */
    earlier: { at: string; grades: Record<Letter, number> } | null;
    toApprove: number;
}

export interface ScanProgress {
    isRunning: boolean;
    step: string;
    done: number;
    total: number;
    error: string | null;
}

export type PairStatus = 'Open' | 'Later' | 'Dismissed' | 'Nested';

export interface PairSide {
    id: string;
    name: string;
    detail: string | null;
    owner: string | null;
    creator: string | null;
    created: string;
    grade: Letter | null;
    contacts: number | null;
    opportunities: number | null;
    parentId: string | null;
    parentName: string | null;
}

export interface Pair {
    id: string;
    score: number;
    strength: Strength;
    reasons: string[];
    isFamily: boolean;
    status: PairStatus;
    first: PairSide;
    second: PairSide;
    suggestedId: string;
    suggestedReason: string;
}

export interface Page<T> {
    rows: T[];
    total: number;
}

export type AccountOrder = 'worst' | 'best' | 'name' | 'newest';

export interface AccountFilters {
    grade?: string;
    search?: string;
    ownerId?: string;
    creatorId?: string;
    /** Shows only accounts created in this number of days. */
    createdDays?: number | null;
    inactiveOwner?: boolean;
    order?: AccountOrder;
    page?: number;
}

export interface AccountRow {
    id: string;
    name: string;
    website: string | null;
    grade: Letter;
    score: number;
    missing: string;
    owner: string | null;
    ownerIsActive: boolean;
    creator: string | null;
    created: string;
    contacts: number;
    opportunities: number;
}

export interface PersonRow {
    id: string;
    name: string;
    isActive: boolean;
    /** Accounts that this person created in the period, and how many of these have a D or F now. */
    created: number;
    createdPoor: number;
    createdScore: number | null;
    /** All accounts that this person owns, and how many of these have a D or F now. */
    owned: number;
    ownedPoor: number;
}

export interface ActionResult {
    changed: number;
    notes: string[];
}

export interface Settings {
    changesEnabled: boolean;
    accountLinkedInField: string | null;
    contactLinkedInField: string | null;
    alternateEmailField: string | null;
    activeDays: number;
    researchEnabled: boolean;
    researchLimit: number;
}

export interface Setup {
    settings: Settings;
    /** Fields that look correct for a setting that has no value. The user must confirm them. */
    suggestions: Pick<Settings, 'accountLinkedInField' | 'contactLinkedInField' | 'alternateEmailField'>;
    accountTextFields: Choice[];
    contactTextFields: Choice[];
    contactEmailFields: Choice[];
    dataFile: string;
}

export interface ResearchPlan {
    accountIds: string[];
    estimate: number;
    highestLimit: number;
    /** The accounts that this run leaves out, and why. */
    notes: string[];
}

export interface ResearchRun {
    id: number;
    status: 'Running' | 'Completed' | 'Stopped' | 'Failed';
    message: string | null;
    accounts: number;
    completed: number;
    cost: number;
    limit: number;
    started: string;
    /** The accounts that have no result, and why. */
    notes: string[];
}

export interface ResearchValue {
    id: number;
    fieldName: string;
    label: string;
    type: string;
    choices: Choice[] | null;
    found: string;
    /** The value to save, or null if a person must choose it, for example when the source gives a range. */
    value: string | null;
    current: string | null;
    sourceUrl: string | null;
    quote: string;
    quoteChecked: boolean;
    foundAt: string;
}

export interface ResearchedAccount {
    id: number;
    accountId: string;
    name: string;
    message: string | null;
    values: ResearchValue[];
}

export interface ResearchDecision {
    valueId: number;
    value: string;
    /** The value that the page showed for the field. The save stops if the field is different now. */
    current: string | null;
}
