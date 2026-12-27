/**
 * Makes a preview of the pages that needs no app and no Salesforce: node scripts/preview.ts <folder>
 * It records the answers of the app for the sample data. The pages then read these answers.
 * Run "npm run build" first.
 */
import { copyFileSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import Anthropic from '@anthropic-ai/sdk';
import { createApi } from '../src/app/api.ts';
import { ResearchRunner } from '../src/app/research.ts';
import type { ObjectName, PairStatus } from '../src/app/types.ts';
import { SimulatedClaude } from '../src/simulated/claude.ts';
import { find, startWorld } from '../test/helpers.ts';

const folder = process.argv[2];
if (!folder) {
    throw new Error('Give the folder for the preview.');
}
const world = await startWorld();
const simulator = new SimulatedClaude();
await simulator.start();
const claude = () => new Anthropic({ apiKey: 'simulated', baseURL: simulator.url });
const api = createApi(world.app, new ResearchRunner(world.app, claude), claude);

// Some work, so that the Research page and the change log are not empty.
const id = (name: string) => find(world.org, 'Account', name).Id as string;
const plan = await api.planResearch([id('Larkspur Instruments'), id('Saltmarsh Robotics')]);
await api.startResearch(plan.accountIds, 1);
while ((await api.listRuns())[0]?.status === 'Running') {
    await new Promise((resolve) => setTimeout(resolve, 50));
}
const owner = (await api.listOwners())[0]!;
await api.reassign([id('Saltmarsh Robotics')], owner.value);

const answers: Record<string, unknown> = {};
const record = async (name: string, values: unknown[]) => {
    const work = (api as unknown as Record<string, (...values: unknown[]) => Promise<unknown>>)[name]!;
    const answer = await work(...values);
    answers[`${name} ${JSON.stringify(values)}`] = answer;
    return answer;
};
for (const name of ['summary', 'listRuns', 'listOwners', 'readSetup']) {
    await record(name, []);
}
await record('listLog', [0]);
await record('listResearch', [0]);
const people = (await api.listPeople(null)).map((person) => person.id);
for (const days of [null, 7, 30, 90]) {
    await record('listPeople', [days]);
    for (const order of ['worst', 'best', 'newest', 'name'] as const) {
        for (const [ownerId, creatorId] of [['', ''], ...people.flatMap((person) => [[person, ''], ['', person]])]) {
            await record('listAccounts', [{ grade: '', search: '', ownerId, creatorId, createdDays: days, inactiveOwner: false, order, page: 0 }]);
        }
    }
}
const relations = new Map<string, unknown[]>();
for (const objectName of ['Account', 'Contact'] as ObjectName[]) {
    const ids = [...world.org.table(objectName).rows.keys()];
    const { fields, records } = await api.openRecords(objectName, ids.slice(0, 1));
    answers[`fields ${objectName}`] = fields;
    answers[`records ${objectName}`] = [...records, ...(await Promise.all(ids.slice(1).map(async (item) => (await api.openRecords(objectName, [item])).records[0])))];
    for (const item of ids) {
        const links = await api.countLinks(objectName, [item]);
        relations.set(item, links);
        for (const link of links) {
            if (link.canRedirect && link.counts[0]! > 0) {
                await record('readLinkedRecords', [objectName, item, link.objectName, link.fieldName]);
            }
        }
    }
    for (const status of ['Open', 'Later', 'Dismissed', 'Nested'] as PairStatus[]) {
        for (const strength of ['', 'Likely', 'Possible']) {
            await record('listPairs', [{ objectName, status, strength, search: '', page: 0 }]);
        }
    }
}
answers.links = Object.fromEntries(relations);
const estimates: Record<string, unknown> = {};
for (const account of world.org.table('Account').rows.keys()) {
    estimates[account] = await api.planResearch([account]);
}
answers.plans = estimates;
world.close();
simulator.stop();

const pages = join(import.meta.dirname, '..', 'web', 'dist', 'assets');
const fileOf = (end: string) => join(pages, readdirSync(pages).find((name) => name.endsWith(end))!);
mkdirSync(folder, { recursive: true });
copyFileSync(fileOf('.js'), join(folder, 'app.js'));
copyFileSync(join(import.meta.dirname, 'preview-answers.js'), join(folder, 'preview.js'));
writeFileSync(join(folder, 'answers.json'), JSON.stringify(answers));

// The place that shows the preview can set the theme on the root element.
let css = readFileSync(join(import.meta.dirname, '..', 'web', 'src', 'style.css'), 'utf8');
const dark = /@media \(prefers-color-scheme: dark\) \{\s*:root (\{[^}]*\})\s*\}/.exec(css)!;
css = css.replace(dark[0], `@media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) ${dark[1]} }\n:root[data-theme="dark"] ${dark[1]}\n:root[data-theme="light"] { color-scheme: light; }\n:root[data-theme="dark"] { color-scheme: dark; }`);
css += '\n.preview-note { margin: 0; padding: 7px 16px; font-size: 13px; background: var(--warn-back); color: var(--warn); }\n';
writeFileSync(join(folder, 'style.css'), css);
writeFileSync(join(folder, 'index.html'), `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>Data cleanup preview</title>
    <meta name="claude:search" content="Clickable preview of an app that finds and merges duplicate Salesforce accounts and contacts, grades account data and reviews researched values. It uses invented sample data and does not save changes. Pages: Home, Duplicates, Accounts, Research, People, Change log and Setup.">
    <link rel="stylesheet" href="style.css">
</head>
<body>
    <p class="preview-note">Preview with invented companies. You can open every page and try the choices, but it does not save changes.</p>
    <div id="root"></div>
    <script src="preview.js"></script>
    <script type="module" src="app.js"></script>
</body>
</html>
`);
console.log(`The preview is in ${folder}`);
