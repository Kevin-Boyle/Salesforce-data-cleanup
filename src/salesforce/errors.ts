/** An error that the page can show to the user as it is. */
export class UserError extends Error {}

/** Salesforce answered, and refused the request. Nothing was changed by it. */
export class SalesforceError extends Error {
    readonly code: string;

    constructor(code: string, message: string) {
        super(message);
        this.code = code;
    }
}

/** The request had no answer. For a change, the result is not known. */
export class NoAnswerError extends Error {}

export function messageOf(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}
