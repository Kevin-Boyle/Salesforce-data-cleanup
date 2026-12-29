/**
 * Keeps the scan results, the decisions, the settings and the change log in one SQLite file for
 * each Salesforce org. The file stays on this computer.
 */
import { chmodSync, closeSync, mkdirSync, openSync, readdirSync, rmSync, statSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { DatabaseSync, type SQLInputValue, type StatementSync } from 'node:sqlite';
import type { LogAction, LogStatus, MergeRequest, ObjectName, RecordData, Settings } from './types.ts';

/** Salesforce keeps removed records in the Recycle Bin for this many days. A restore is not possible after that. */
export const RESTORE_DAYS = 15;
const DAY = 86_400_000;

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

/**
 * The steps that make the tables. Step 1 makes a new file. Each later step changes the tables of
 * the version before it. Add a new step at the end. Do not change a step after a release, because
 * the files of the users already have it.
 */
export const UPGRADES = [
    SCHEMA,
    // 1 if the restore period ended and the app removed its saved copies of the records.
    'ALTER TABLE log ADD COLUMN restore_ended INTEGER NOT NULL DEFAULT 0;',
    // Leads, the source of each account, exact pairs, and the values for the checks of new records and of formats.
    `
    ALTER TABLE accounts ADD COLUMN source TEXT;
    CREATE INDEX accounts_creator ON accounts (creator_id, created);
    ALTER TABLE pairs ADD COLUMN is_exact INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE pairs ADD COLUMN found TEXT NOT NULL DEFAULT '';
    CREATE TABLE leads (
        id TEXT PRIMARY KEY, name TEXT NOT NULL, company TEXT, email TEXT, title TEXT, owner_id TEXT, creator_id TEXT,
        created TEXT NOT NULL, source TEXT, filled INTEGER NOT NULL
    );
    CREATE TABLE match_keys (id TEXT PRIMARY KEY, object_name TEXT NOT NULL, keys TEXT NOT NULL);
    CREATE INDEX match_keys_object ON match_keys (object_name);
    CREATE TABLE formats (
        record_id TEXT NOT NULL, field_name TEXT NOT NULL, object_name TEXT NOT NULL, kind TEXT NOT NULL, code TEXT NOT NULL,
        spelling TEXT NOT NULL, text TEXT NOT NULL, PRIMARY KEY (record_id, field_name)
    );
    CREATE INDEX formats_group ON formats (object_name, field_name, code, spelling);
    `
];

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

/** Makes an empty file that only this user can read, if there is no file. SQLite then keeps these permissions. */
function makePrivate(file: string): void {
    closeSync(openSync(file, 'a', 0o600));
    chmodSync(file, 0o600);
}

export class Store {
    readonly file: string;
    private keyChanges = 0;
    private readonly database: DatabaseSync;
    private readonly statements = new Map<string, StatementSync>();

    /** @param file the path of the file, or ":memory:" */
    constructor(file: string) {
        this.file = file;
        if (file !== ':memory:') {
            mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
            makePrivate(file);
        }
        this.database = new DatabaseSync(file);
        // With this setting, SQLite writes zeros over data that the app removes.
        this.database.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 3000; PRAGMA secure_delete = ON;');
        this.upgrade();
    }

    /** Changes when the saved match keys change, also if a different process changes the file. The check of new records then reads them again. */
    get keysVersion(): string {
        return `${this.one('PRAGMA data_version')!.data_version}:${this.keyChanges}`;
    }

    markKeysChanged(): void {
        this.keyChanges++;
    }

    /** Changes the tables of an older file to the tables of this version. Keeps all data. */
    private upgrade(): void {
        const version = Number(this.one('PRAGMA user_version')!.user_version);
        if (version > UPGRADES.length) {
            throw new Error(`A newer version of this app made ${this.file}. Install the newest version of the app, or use a different data folder.`);
        }
        if (version > 0 && version < UPGRADES.length && this.file !== ':memory:') {
            // If an upgrade step has a mistake, the user still has the data in this copy.
            const copy = `${this.file}.version-${version}`;
            rmSync(copy, { force: true });
            makePrivate(copy);
            this.database.prepare('VACUUM INTO ?').run(copy);
        }
        for (let step = version; step < UPGRADES.length; step++) {
            this.together(() => this.database.exec(`${UPGRADES[step]} PRAGMA user_version = ${step + 1};`));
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
        const saved = this.all('SELECT name, value FROM settings').filter(({ name }) => Object.hasOwn(DEFAULT_SETTINGS, name)).map(({ name, value }) => [name, JSON.parse(value)]);
        return { ...DEFAULT_SETTINGS, ...Object.fromEntries(saved) };
    }

    saveSettings(settings: Settings): void {
        this.together(() => this.put('settings', Object.entries(settings).map(([name, value]) => ({ name, value: JSON.stringify(value) }))));
    }

    /** The time of the last report file, or null. It is in the settings table, but the user cannot change it. */
    get lastReport(): string | null {
        return this.one("SELECT value FROM settings WHERE name = 'lastReport'")?.value ?? null;
    }

    set lastReport(at: string) {
        this.put('settings', [{ name: 'lastReport', value: at }]);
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

    /**
     * Removes the saved copies of merged records when the restore period ended. Salesforce cannot
     * bring the records back after that time, so the copies have no use. The summary and the notes stay.
     * @returns the number of log entries that changed
     */
    endOldRestores(now = Date.now()): number {
        this.removeCopies(now - RESTORE_DAYS * DAY);
        const oldest = new Date(now - RESTORE_DAYS * DAY).toISOString();
        const rows = this.all("SELECT id, action, details FROM log WHERE restore_ended = 0 AND action IN ('Merge', 'Delete') AND at < ?", oldest);
        if (rows.length === 0) {
            return 0;
        }
        this.together(() => {
            for (const { id, action, details } of rows) {
                const { notes } = JSON.parse(details) as Details;
                const note = action === 'Merge'
                    ? `The restore period of ${RESTORE_DAYS} days ended. The app removed its saved copy of the records.`
                    : `The restore period of ${RESTORE_DAYS} days ended.`;
                this.run('UPDATE log SET details = ?, restore_ended = 1 WHERE id = ?', JSON.stringify({ notes: [...notes, note] }), id);
            }
        });
        this.eraseRemoved();
        return rows.length;
    }

    /**
     * Removes the copies from before an upgrade. They have the full change log of that time.
     * @param before removes only the copies that are older than this time
     */
    private removeCopies(before: number): void {
        if (this.file === ':memory:') {
            return;
        }
        const folder = dirname(this.file);
        const start = `${basename(this.file)}.version-`;
        for (const name of readdirSync(folder)) {
            const copy = join(folder, name);
            if (name.startsWith(start) && /^[0-9]+$/.test(name.slice(start.length)) && statSync(copy).mtimeMs < before) {
                rmSync(copy, { force: true });
            }
        }
    }

    /** Removes the old data also from the second file of SQLite, which keeps it until the file is full. */
    private eraseRemoved(): void {
        this.database.exec('PRAGMA wal_checkpoint(TRUNCATE);');
    }

    /**
     * Removes all entries of the change log except a change in progress, and all copies of these entries.
     * @returns the number of entries that it removed
     */
    clearLog(): number {
        const removed = this.together(() => {
            const { total } = this.one("SELECT COUNT(*) AS total FROM log WHERE status <> 'Started'")!;
            this.run("DELETE FROM log WHERE status <> 'Started'");
            return total as number;
        });
        this.removeCopies(Infinity);
        this.eraseRemoved();
        return removed;
    }

    /** Removes records that are not in Salesforce now, and the open work for them. */
    removeRecords(ids: string[]): void {
        const list = JSON.stringify(ids);
        const isIn = 'IN (SELECT value FROM json_each(?))';
        this.run(`DELETE FROM accounts WHERE id ${isIn}`, list);
        this.run(`DELETE FROM contacts WHERE id ${isIn}`, list);
        this.run(`DELETE FROM leads WHERE id ${isIn}`, list);
        this.run(`DELETE FROM match_keys WHERE id ${isIn}`, list);
        this.run(`DELETE FROM formats WHERE record_id ${isIn}`, list);
        this.markKeysChanged();
        this.run(`DELETE FROM pairs WHERE first_id ${isIn} OR second_id ${isIn}`, list, list);
        this.run(`UPDATE research_accounts SET status = 'Done', message = 'The account was removed.' WHERE status = 'Review' AND account_id ${isIn}`, list);
    }
}
