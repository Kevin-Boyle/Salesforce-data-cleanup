/**
 * Reads the small part of the Salesforce query language that the app uses. It refuses all
 * other queries, so a test finds a query that the simulation cannot check.
 */
export class QueryError extends Error {
    readonly code: string;
    constructor(message: string, code = 'MALFORMED_QUERY') {
        super(message);
        this.code = code;
    }
}

export type Value = string | number | boolean | null;

export type Condition =
    | { kind: 'and' | 'or'; parts: Condition[] }
    | { kind: 'compare'; field: string; operator: string; value: Value }
    | { kind: 'in'; field: string; values: Value[] };

export interface Query {
    fields: string[];
    /** Set for "COUNT(Id)". The text is the name of the result. */
    countAs: string | null;
    isCountOnly: boolean;
    objectName: string;
    where: Condition | null;
    groupBy: string | null;
    orderBy: { field: string; isDescending: boolean }[];
    limit: number | null;
}

const TOKEN = /\s*('(?:\\.|[^'\\])*'|\d{4}-\d\d-\d\dT[\d:.]+(?:Z|[+-]\d\d:?\d\d)|\d{4}-\d\d-\d\d|-?\d+(?:\.\d+)?|[A-Za-z_][\w.]*|<=|>=|!=|[(),=<>])/y;

export function parseQuery(text: string): Query {
    const tokens: string[] = [];
    TOKEN.lastIndex = 0;
    while (TOKEN.lastIndex < text.trimEnd().length) {
        const start = TOKEN.lastIndex;
        const found = TOKEN.exec(text);
        if (!found) {
            throw new QueryError(`unexpected token at ${start}: ${text.slice(start, start + 30)}`);
        }
        tokens.push(found[1]!);
    }

    let position = 0;
    const peek = () => tokens[position]?.toUpperCase();
    const take = () => {
        const token = tokens[position++];
        if (token === undefined) {
            throw new QueryError('unexpected end of query');
        }
        return token;
    };
    const accept = (word: string) => {
        if (peek() === word) {
            position++;
            return true;
        }
        return false;
    };
    const expect = (word: string) => {
        if (!accept(word)) {
            throw new QueryError(`expecting ${word}, found ${tokens[position] ?? 'the end'}`);
        }
    };

    function value(): Value {
        const token = take();
        if (token.startsWith("'")) {
            return token.slice(1, -1).replace(/\\(.)/g, '$1');
        }
        if (/^-?\d+(\.\d+)?$/.test(token)) {
            return Number(token);
        }
        if (/^\d{4}-/.test(token)) {
            return token;
        }
        const word = token.toLowerCase();
        if (word === 'true' || word === 'false') {
            return word === 'true';
        }
        if (word === 'null') {
            return null;
        }
        throw new QueryError(`unexpected value: ${token}`);
    }

    function comparison(): Condition {
        if (accept('(')) {
            const inner = condition();
            expect(')');
            return inner;
        }
        const field = take();
        if (accept('IN')) {
            expect('(');
            const values = [value()];
            while (accept(',')) {
                values.push(value());
            }
            expect(')');
            return { kind: 'in', field, values };
        }
        const operator = take().toUpperCase();
        if (!['=', '!=', '<', '>', '<=', '>='].includes(operator)) {
            throw new QueryError(`unknown operator: ${operator}`);
        }
        return { kind: 'compare', field, operator, value: value() };
    }

    function condition(): Condition {
        const parts = [comparison()];
        const kind = peek() === 'OR' ? 'or' : 'and';
        const word = kind.toUpperCase();
        while (accept(word)) {
            parts.push(comparison());
        }
        if (peek() === 'AND' || peek() === 'OR') {
            throw new QueryError('AND and OR need parentheses');
        }
        return parts.length === 1 ? parts[0]! : { kind, parts };
    }

    const query: Query = { fields: [], countAs: null, isCountOnly: false, objectName: '', where: null, groupBy: null, orderBy: [], limit: null };
    expect('SELECT');
    do {
        const field = take();
        if (field.toUpperCase() === 'COUNT') {
            expect('(');
            if (accept(')')) {
                query.isCountOnly = true;
            } else {
                take();
                expect(')');
                query.countAs = peek() === 'FROM' || peek() === ',' ? 'expr0' : take();
            }
        } else {
            query.fields.push(field);
        }
    } while (accept(','));
    expect('FROM');
    query.objectName = take();
    if (accept('WHERE')) {
        query.where = condition();
    }
    if (accept('GROUP')) {
        expect('BY');
        query.groupBy = take();
    }
    if (accept('ORDER')) {
        expect('BY');
        do {
            const field = take();
            const isDescending = accept('DESC');
            accept('ASC');
            query.orderBy.push({ field, isDescending });
        } while (accept(','));
    }
    if (accept('LIMIT')) {
        query.limit = Number(take());
    }
    if (position < tokens.length) {
        throw new QueryError(`unexpected token: ${tokens[position]}`);
    }
    return query;
}

/** Changes text so that comparisons work: Salesforce ignores the case, and dates compare as times. */
export function comparable(value: Value): string | number | boolean | null {
    if (typeof value !== 'string') {
        return value;
    }
    return /^\d{4}-\d\d-\d\dT/.test(value) ? Date.parse(value.replace(/([+-]\d\d)(\d\d)$/, '$1:$2')) : value.toLowerCase();
}

export function matches(condition: Condition | null, read: (field: string) => Value): boolean {
    if (condition === null) {
        return true;
    }
    if ('parts' in condition) {
        const test = (part: Condition) => matches(part, read);
        return condition.kind === 'and' ? condition.parts.every(test) : condition.parts.some(test);
    }
    const actual = comparable(read(condition.field));
    if (condition.kind === 'in') {
        return condition.values.some((value) => comparable(value) === actual);
    }
    const wanted = comparable(condition.value);
    if (condition.operator === '=') {
        return actual === wanted;
    }
    if (condition.operator === '!=') {
        return actual !== wanted;
    }
    if (actual === null || wanted === null) {
        return false;
    }
    switch (condition.operator) {
        case '<': return actual < wanted;
        case '>': return actual > wanted;
        case '<=': return actual <= wanted;
        default: return actual >= wanted;
    }
}
