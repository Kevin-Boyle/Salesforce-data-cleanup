/** The functions that the pages can call. The page gets the types of these functions from this file. */
import type Anthropic from '@anthropic-ai/sdk';
import type { App } from './app.ts';
import { csvCell, daysAgo, deleteAccounts, exportAccounts, listAccounts, listOwners, listPeople, nestAccount, reassignAccounts } from './accounts.ts';
import { checkKey } from './claude.ts';
import { mergeRecords } from './merge.ts';
import { countGrades, decidePair, findRecords, listPairs, type PairFilters } from './pairs.ts';
import { countLinks, readFields, readLinkedRecords, readRecords } from './records.ts';
import { approveResearch, listResearch, listRuns, planResearch, rejectResearch, type ResearchRunner } from './research.ts';
import { canRestore, restoreChange } from './restore.ts';
import { runScan } from './scan.ts';
import { readSetup, saveSetup } from './setup.ts';
import type { AccountFilters, LogEntry, MergeRequest, ObjectName, Page, PairStatus, ResearchDecision, Settings, Summary } from './types.ts';

const LOG_PAGE_SIZE = 50;

function summary(app: App): Summary {
    const { store } = app;
    const count = (sql: string, ...values: string[]) => store.one(`SELECT COUNT(*) AS total FROM ${sql}`, ...values)!.total as number;
    const [last, earlier] = store.all('SELECT at, grades FROM scans ORDER BY id DESC LIMIT 2');
    const likely = "pairs WHERE status = 'Open' AND strength = 'Likely' AND object_name = ?";
    return {
        org: { name: app.user.organizationName, user: app.user.userFullName, url: app.instanceUrl, isSandbox: app.isSandbox, isDemo: app.isDemo },
        changesEnabled: store.settings().changesEnabled,
        scan: app.scan,
        lastScan: last?.at ?? null,
        likelyAccounts: count(likely, 'Account'),
        likelyContacts: count(likely, 'Contact'),
        newAccounts7: count('accounts WHERE created >= ?', daysAgo(7)),
        newAccounts30: count('accounts WHERE created >= ?', daysAgo(30)),
        accounts: count('accounts'),
        grades: countGrades(app),
        earlier: earlier ? { at: earlier.at, grades: JSON.parse(earlier.grades) } : null,
        toApprove: count("research_accounts WHERE status = 'Review'")
    };
}

function listLog(app: App, page: number): Page<LogEntry> {
    // The app can stay open for many days, so do this each time the page opens.
    app.store.endOldRestores();
    return {
        total: app.store.one('SELECT COUNT(*) AS total FROM log')!.total,
        rows: app.store.all(`SELECT * FROM log ORDER BY id DESC LIMIT ${LOG_PAGE_SIZE} OFFSET ?`, Math.max(0, Math.trunc(page)) * LOG_PAGE_SIZE).map((row) => ({
            id: row.id,
            action: row.action,
            status: row.status,
            objectName: row.object_name,
            recordId: row.record_id,
            summary: row.summary,
            notes: JSON.parse(row.details).notes,
            person: row.person,
            at: row.at,
            canRestore: canRestore(row.action, row.status, row.restore_ended === 1)
        }))
    };
}

/** Makes a file for a spreadsheet with all entries of the change log. It has no copies of records. */
function exportLog(app: App): string {
    const header = ['Time', 'Action', 'Result', 'Object', 'Record ID', 'Change', 'Notes', 'Person'];
    const lines = app.store.all('SELECT * FROM log ORDER BY id').map((row) => [
        row.at, row.action, row.status, row.object_name, row.record_id, row.summary, (JSON.parse(row.details).notes as string[]).join(' '), row.person
    ]);
    return `\uFEFF${[header, ...lines].map((line) => line.map(csvCell).join(',')).join('\r\n')}\r\n`;
}

/**
 * Removes all entries of the change log, and the copies of records in them. After this, the app
 * cannot put these changes back. A change that is in progress stays.
 * @returns the number of entries that the app removed
 */
function clearLog(app: App): number {
    return app.store.together(() => {
        const { total } = app.store.one("SELECT COUNT(*) AS total FROM log WHERE status <> 'Started'")!;
        app.store.run("DELETE FROM log WHERE status <> 'Started'");
        return total as number;
    });
}

export function createApi(app: App, runner: ResearchRunner, makeClaude: () => Anthropic) {
    return {
        summary: async () => summary(app),
        startScan: async () => {
            // The page asks for the summary to see the progress and the errors.
            const scan = runScan(app);
            scan.catch(() => undefined);
        },
        listPairs: async (filters: PairFilters) => listPairs(app, filters),
        decidePair: async (id: string, status: PairStatus) => decidePair(app, id, status),
        findRecords: async (objectName: ObjectName, search: string) => findRecords(app, objectName, search),
        openRecords: async (objectName: ObjectName, ids: string[]) => ({
            fields: await readFields(app, objectName),
            records: await readRecords(app, objectName, ids)
        }),
        countLinks: (objectName: ObjectName, ids: string[]) => countLinks(app, objectName, ids),
        readLinkedRecords: (objectName: ObjectName, id: string, childName: string, fieldName: string) =>
            readLinkedRecords(app, objectName, id, childName, fieldName),
        merge: (request: MergeRequest) => mergeRecords(app, request),
        nest: (childId: string, parentId: string, currentParentId: string | null) => nestAccount(app, childId, parentId, currentParentId),
        listAccounts: async (filters: AccountFilters) => listAccounts(app, filters),
        exportAccounts: async (filters: AccountFilters) => exportAccounts(app, filters),
        listOwners: async () => listOwners(app),
        reassign: (ids: string[], ownerId: string) => reassignAccounts(app, ids, ownerId),
        deleteAccounts: (ids: string[]) => deleteAccounts(app, ids),
        listPeople: async (days: number | null) => listPeople(app, days),
        listLog: async (page: number) => listLog(app, page),
        exportLog: async () => exportLog(app),
        clearLog: async () => clearLog(app),
        restore: (logId: number) => restoreChange(app, logId),
        planResearch: (ids: string[]) => planResearch(app, ids),
        startResearch: (ids: string[], limit: number) => runner.start(ids, limit),
        stopResearch: async (runId: number) => runner.stop(runId),
        listRuns: async () => listRuns(app),
        listResearch: (page: number) => listResearch(app, page),
        approveResearch: (researchId: number, decisions: ResearchDecision[]) => approveResearch(app, researchId, decisions),
        rejectResearch: async (researchId: number, valueIds: number[]) => rejectResearch(app, researchId, valueIds),
        readSetup: () => readSetup(app),
        saveSetup: (settings: Settings) => saveSetup(app, settings),
        checkClaudeKey: () => checkKey(makeClaude)
    };
}

export type Api = ReturnType<typeof createApi>;
