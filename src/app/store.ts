/**
 * Keeps the scan results, the decisions, the settings and the change log in one SQLite file for
 * each Salesforce org. The file stays on this computer.
 */
import { chmodSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync, type SQLInputValue, type StatementSync } from 'node:sqlite';
import type { LogAction, LogStatus, MergeRequest, ObjectName, RecordData, Settings } from './types.ts';

const VERSION = 1;

const SCHEMA = `
CREATE TABLE users (id TEXT PRIMARY KEY, name TEXT NOT NULL, is_active INTEGER NOT NULL);
CREATE TABLE accounts (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, website TEXT, city TEXT, owner_id TEXT, creator_id TEXT, created TEXT NOT NULL,
    parent_id TEXT, score INTEGER NOT NULL, letter TEXT NOT NULL, missing TEXT NOT NULL,
    contacts INTEGER NOT NULL, opportunities INTEGER NOT NULL
);
CREATE INDEX accounts_score ON accounts (score, name);
CREATE TABLE contacts (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT, title TEXT, account_id TEXT, owner_id TEXT, creator_id TEXT,
    created TEXT NOT NULL, filled INTEGER NOT NULL
);
CREATE TABLE pairs (
    id TEXT PRIMARY KEY, object_name TEXT NOT NULL, first_id TEXT NOT NULL, second_id TEXT NOT NULL, score INTEGER NOT NULL,
    strength TEXT NOT NULL, reasons TEXT NOT NULL, is_family INTEGER NOT NULL, status TEXT NOT NULL
);
CREATE INDEX pairs_list ON pairs (object_name, status, score);
CREATE INDEX pairs_first ON pairs (first_id);
CREATE INDEX pairs_second ON pairs (second_id);
CREATE TABLE scans (id INTEGER PRIMARY KEY, at TEXT NOT NULL, grades TEXT NOT NULL);
CREATE TABLE settings (name TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE log (
    id INTEGER PRIMARY KEY, action TEXT NOT NULL, status TEXT NOT NULL, object_name TEXT NOT NULL, record_id TEXT,
    summary TEXT NOT NULL, details TEXT NOT NULL, person TEXT NOT NULL, at TEXT NOT NULL
);
CREATE TABLE research_runs (
    id INTEGER PRIMARY KEY, status TEXT NOT NULL, message TEXT, cost REAL NOT NULL, spending_limit REAL NOT NULL, started TEXT NOT NULL
);
CREATE TABLE research_accounts (
    id INTEGER PRIMARY KEY, run_id INTEGER NOT NULL, account_id TEXT NOT NULL, name TEXT NOT NULL, status TEXT NOT NULL, message TEXT
);
CREATE INDEX research_accounts_run ON research_accounts (run_id);
CREATE TABLE research_values (
    id INTEGER PRIMARY KEY, research_id INTEGER NOT NULL, field_name TEXT NOT NULL, found TEXT NOT NULL, value TEXT,
    source_url TEXT, quote TEXT NOT NULL, quote_checked INTEGER NOT NULL, status TEXT NOT NULL, at TEXT NOT NULL
);
CREATE INDEX research_values_research ON research_values (research_id);
`;

export type Row = Record<string, any>;

export interface FieldChange {
    id: string;
    saved: Record<string, string | null>;
    previous: Record<string, string | null>;
}

export interface Links {
    objectName: string;
    fieldName: string;
    parentId: string;
    recordIds: string[];
}

export interface RemovedRelation {
    accountId: string;
    contactId: string;
    roles: string | null;
}

/** What the app must know to explain a change, and to put it back. */
export interface Details {
    notes: string[];
    /** For Update, Nest and Reassign. */
    changes?: FieldChange[];
    /** For Update: where each researched value came from. */
    sources?: Record<string, string>;
    /** For Delete. */
    removedIds?: string[];
    /** For Merge. */
    merge?: { request: MergeRequest; records: RecordData[]; links: Links[]; removedRelations: RemovedRelation[] };
}

export const DEFAULT_SETTINGS: Settings = {
    changesEnabled: false,
    accountLinkedInField: null,
    contactLinkedInField: null,
    alternateEmailField: null,
    activeDays: 180,
    researchEnabled: false,
    researchLimit: 5
};

export class Store {
    readonly file: string;
    private readonly database: DatabaseSync;
    private readonly statements = new Map<string, StatementSync>();

    /** @param file the path of the file, or ":memory:" */
    constructor(file: string) {
        this.file = file;
        if (file !== ':memory:') {
            mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
        }
        this.database = new DatabaseSync(file);
        if (file !== ':memory:') {
            chmodSync(file, 0o600);
        }
        this.database.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 3000;');
        const version = this.one('PRAGMA user_version')!.user_version;
        if (version === 0) {
            this.together(() => this.database.exec(`${SCHEMA} PRAGMA user_version = ${VERSION};`));
        } else if (version !== VERSION) {
            throw new Error(`A different version of this app made ${file}. Move the file to a different folder to start again.`);
        }
    }

    close(): void {
        this.statements.clear();
        this.database.close();
    }

    private statement(sql: string): StatementSync {
        let found = this.statements.get(sql);
        if (!found) {
            found = this.database.prepare(sql);
            this.statements.set(sql, found);
        }
        return found;
    }

    all<T = Row>(sql: string, ...values: SQLInputValue[]): T[] {
        return this.statement(sql).all(...values) as T[];
    }

    one<T = Row>(sql: string, ...values: SQLInputValue[]): T | undefined {
        return this.statement(sql).get(...values) as T | undefined;
    }

    /** Returns the ID of the new row, if the statement adds one. */
    run(sql: string, ...values: SQLInputValue[]): number {
        return Number(this.statement(sql).run(...values).lastInsertRowid);
    }

    /** Saves all changes in the work, or none of them. */
    together<T>(work: () => T): T {
        this.database.exec('BEGIN IMMEDIATE');
        try {
            const result = work();
            this.database.exec('COMMIT');
            return result;
        } catch (error) {
            this.database.exec('ROLLBACK');
            throw error;
        }
    }

    /** Adds rows, or replaces rows that have the same ID. */
    put(table: string, rows: Record<string, SQLInputValue>[]): void {
        const names = Object.keys(rows[0] ?? {});
        const sql = `INSERT OR REPLACE INTO ${table} (${names.join(', ')}) VALUES (${names.map(() => '?').join(', ')})`;
        rows.forEach((row) => this.run(sql, ...names.map((name) => row[name]!)));
    }

    settings(): Settings {
        const saved = this.all('SELECT name, value FROM settings').map(({ name, value }) => [name, JSON.parse(value)]);
        return { ...DEFAULT_SETTINGS, ...Object.fromEntries(saved) };
    }

    saveSettings(settings: Settings): void {
        this.together(() => this.put('settings', Object.entries(settings).map(([name, value]) => ({ name, value: JSON.stringify(value) }))));
    }

    addLog(action: LogAction, status: LogStatus, objectName: ObjectName, recordId: string | null, summary: string, person: string, details: Details): number {
        return this.run(
            'INSERT INTO log (action, status, object_name, record_id, summary, details, person, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
            action, status, objectName, recordId, summary, JSON.stringify(details), person, new Date().toISOString()
        );
    }

    changeLog(id: number, status: LogStatus, details: Details): void {
        this.run('UPDATE log SET status = ?, details = ? WHERE id = ?', status, JSON.stringify(details), id);
    }

    /** Removes records that are not in Salesforce now, and the open work for them. */
    removeRecords(ids: string[]): void {
        const list = JSON.stringify(ids);
        const isIn = 'IN (SELECT value FROM json_each(?))';
        this.run(`DELETE FROM accounts WHERE id ${isIn}`, list);
        this.run(`DELETE FROM contacts WHERE id ${isIn}`, list);
        this.run(`DELETE FROM pairs WHERE first_id ${isIn} OR second_id ${isIn}`, list, list);
        this.run(`UPDATE research_accounts SET status = 'Done', message = 'The account was removed.' WHERE status = 'Review' AND account_id ${isIn}`, list);
    }
}
