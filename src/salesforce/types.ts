/** The parts of the Salesforce answers that the app uses. */

export type FieldValue = string | number | boolean | null;

export interface SObject {
    attributes?: { type: string };
    Id: string;
    [field: string]: unknown;
}

export interface FieldDescribe {
    name: string;
    label: string;
    type: string;
    length: number;
    custom: boolean;
    nillable: boolean;
    updateable: boolean;
    createable: boolean;
    calculated: boolean;
    nameField: boolean;
    defaultedOnCreate: boolean;
    referenceTo: string[];
    picklistValues: { active: boolean; label: string; value: string }[];
}

export interface ChildRelationship {
    childSObject: string;
    field: string;
    deprecatedAndHidden: boolean;
}

export interface ObjectDescribe {
    name: string;
    keyPrefix: string | null;
    fields: FieldDescribe[];
    childRelationships: ChildRelationship[];
}

export interface ObjectSummary {
    name: string;
    label: string;
    labelPlural: string;
    queryable: boolean;
    updateable: boolean;
    keyPrefix: string | null;
}

export interface SaveResult {
    id: string | null;
    success: boolean;
    errors: { statusCode: string; message: string }[];
}

export interface Session {
    instanceUrl: string;
    accessToken: string;
}

/** Gives the client a session. The client asks again if Salesforce says that the token is too old. */
export interface SessionSource {
    get(isOld: boolean): Promise<Session>;
}

export interface UserInfo {
    userId: string;
    userFullName: string;
    userName: string;
    organizationId: string;
    organizationName: string;
    currency: string | null;
    isMultiCurrency: boolean;
}
