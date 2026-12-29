/** Writes the results of a scan to a file that a person can open in a browser. */
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { GRADES } from '../rules/grades.ts';
import { listLoads, listPeople } from './accounts.ts';
import type { App } from './app.ts';
import { countGrades, readSide } from './pairs.ts';
import type { PairKind } from './types.ts';

/** The number of rows in each list. The app shows all of them. */
const MOST = 50;
const PERIOD = 30;

const KINDS: Record<PairKind, string> = {
    Account: 'accounts that are likely duplicates', Contact: 'contacts that are likely duplicates', Lead: 'leads that are likely duplicates',
    LeadMatch: 'leads that likely belong to a contact or an account'
};

const escape = (value: unknown) => String(value ?? '').replace(/[&<>"']/g, (mark) => `&#${mark.charCodeAt(0)};`);
const table = (header: string[], rows: unknown[][]) =>
    `<table><thead><tr>${header.map((name) => `<th>${escape(name)}</th>`).join('')}</tr></thead><tbody>${rows.map((row) => `<tr>${row.map((cell) => `<td>${escape(cell)}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
const timeOf = (time: string) => new Date(time).toLocaleString('en', { dateStyle: 'medium', timeStyle: 'short' });

export function makeReport(app: App): string {
    const { store } = app;
    const [last] = store.all('SELECT at FROM scans ORDER BY id DESC LIMIT 1');
    // The user can also scan in the app, so compare with the last report and not with the last scan.
    const since = store.lastReport ?? '';
    const before = store.one('SELECT grades FROM scans WHERE at <= ? ORDER BY id DESC LIMIT 1', since);
    const isSince = since === '' ? 'in this first report' : `since the report of ${timeOf(since)}`;
    const sections = (Object.keys(KINDS) as PairKind[]).map((kind) => {
        const where = "FROM pairs WHERE object_name = ? AND status = 'Open' AND strength = 'Likely'";
        const all = store.one(`SELECT COUNT(*) AS total ${where}`, kind)!.total;
        const total = store.one(`SELECT COUNT(*) AS total ${where} AND found > ?`, kind, since)!.total;
        const rows = store.all(`SELECT * ${where} AND found > ? ORDER BY score DESC, id LIMIT ${MOST}`, kind, since).map((row) => {
            const [first, second] = [row.first_id, row.second_id].map((id: string) =>
                readSide(app, id.startsWith('001') ? 'Account' : id.startsWith('003') ? 'Contact' : 'Lead', id)!);
            return [first!.name, second!.name, row.score, row.reasons.replaceAll('\n', '. '), second!.creator];
        });
        return `<h2>New pairs of ${KINDS[kind]}: ${total}</h2><p>New ${escape(isSince)}. All open pairs: ${all}.</p>${rows.length === 0 ? '' : table(['First record', 'Second record', 'Score', 'Reasons', 'Second record created by'], rows)}${total > MOST ? `<p>The list has the first ${MOST}.</p>` : ''}`;
    });
    const grades = countGrades(app);
    const earlier = before ? JSON.parse(before.grades) : null;
    const people = listPeople(app, PERIOD).filter((person) => person.createdPoor > 0).sort((a, b) => b.createdPoor - a.createdPoor).slice(0, MOST);
    const loads = listLoads(app, PERIOD).slice(0, MOST);
    return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Data cleanup report</title>
<style>
:root { color-scheme: light dark; }
body { font: 15px/1.5 system-ui, sans-serif; max-width: 1080px; margin: 32px auto; padding: 0 20px; }
h1 { font-size: 24px; } h2 { font-size: 17px; margin-top: 34px; }
table { border-collapse: collapse; width: 100%; } th, td { text-align: left; vertical-align: top; padding: 6px 10px; border-bottom: 1px solid #8886; }
</style></head><body>
<h1>Data cleanup report: ${escape(app.user.organizationName)}</h1>
<p>Scan of ${escape(timeOf(last!.at))}. To decide about a pair, open the app.</p>
<h2>Grades</h2>
${table(['Grade', 'Accounts', ...(earlier ? ['At the last report'] : [])], GRADES.map((letter) => [letter, grades[letter], ...(earlier ? [earlier[letter]] : [])]))}
${sections.join('\n')}
<h2>Who created accounts with a grade of D or F in the last ${PERIOD} days</h2>
${people.length === 0 ? '<p>Nobody.</p>' : table(['Person', 'Created', 'With D or F', 'Likely copies'], people.map((person) => [person.name, person.created, person.createdPoor, person.createdCopies]))}
<h2>Accounts that came in groups in the last ${PERIOD} days</h2>
${loads.length === 0 ? '<p>None.</p>' : table(['Start', 'User', 'Accounts', 'With D or F', 'Likely copies'], loads.map((load) => [timeOf(load.from), load.creator ?? 'Not known', load.accounts, load.poor, load.copies]))}
</body></html>
`;
}

/** Returns the path of the new file. The file has names from Salesforce, so only this user can read it. */
export function writeReport(app: App, folder: string): string {
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    const time = new Date().toISOString().slice(0, 19).replace('T', '-').replaceAll(':', '');
    const file = resolve(join(folder, `report-${app.user.organizationId}-${time}.html`));
    writeFileSync(file, makeReport(app), { mode: 0o600 });
    chmodSync(file, 0o600);
    app.store.lastReport = new Date().toISOString();
    return file;
}
