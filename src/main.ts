/**
 * Starts the app.
 *
 *   npm run demo                      sample data, no Salesforce org
 *   npm start -- --org my-org         an org that the Salesforce CLI is signed in to
 *   npm run report -- --org my-org    one scan and a report file, without the pages
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { createApi } from './app/api.ts';
import { App } from './app/app.ts';
import { makeClaude } from './app/claude.ts';
import { closeUnfinished } from './app/merge.ts';
import { writeReport } from './app/report.ts';
import { ResearchRunner } from './app/research.ts';
import { runScan } from './app/scan.ts';
import { AppServer } from './app/server.ts';
import { DEFAULT_SETTINGS, Store } from './app/store.ts';
import { CliSession } from './salesforce/cli.ts';
import { SalesforceClient } from './salesforce/client.ts';
import { messageOf, UserError } from './salesforce/errors.ts';
import type { SessionSource } from './salesforce/types.ts';
import { SimulatedClaude } from './simulated/claude.ts';
import { demoOrg } from './simulated/data.ts';
import { SimulatedSalesforce } from './simulated/server.ts';

const HELP = `Usage:
  npm run demo                        Try the app with sample data. Nothing leaves this computer.
  npm start -- --org <name>           Use an org. The name is a username or an alias in the Salesforce CLI.

  npm run report -- --org <name>      Scan the org, write a report file, and stop. A scheduler can start this.

Options:
  --report <folder> The folder for the report. The default is the reports folder in the folder for the data.
  --port <number>   The port on this computer. The default is a free port.
  --no-open         Do not open the browser.
  --data <folder>   The folder for the data. The default is ~/.salesforce-data-cleanup`;

function openBrowser(url: string): void {
    const [command, args] = process.platform === 'darwin'
        ? ['open', [url]]
        : process.platform === 'win32' ? ['rundll32', ['url.dll,FileProtocolHandler', url]] : ['xdg-open', [url]];
    const child = spawn(command as string, args as string[], { stdio: 'ignore', detached: true });
    // The terminal also shows the address, so this is not a problem.
    child.on('error', () => undefined);
    child.unref();
}

async function main(): Promise<void> {
    const { values: options } = parseArgs({
        options: {
            demo: { type: 'boolean' }, org: { type: 'string' }, port: { type: 'string' }, 'no-open': { type: 'boolean' },
            data: { type: 'string' }, report: { type: 'string' }, 'scan-only': { type: 'boolean' }, help: { type: 'boolean', short: 'h' }
        }
    });
    if (options.help || (!options.demo && !options.org)) {
        console.log(HELP);
        process.exitCode = options.help ? 0 : 1;
        return;
    }
    const pages = join(import.meta.dirname, '..', 'web', 'dist');
    const isReport = options['scan-only'] === true || options.report !== undefined;
    if (!isReport && !existsSync(join(pages, 'index.html'))) {
        throw new UserError('The pages are not built. Run: npm run build');
    }

    let sessions: SessionSource;
    let claudeUrl: string | undefined;
    if (options.demo) {
        const salesforce = new SimulatedSalesforce(demoOrg());
        const claude = new SimulatedClaude();
        claude.delayMs = 700;
        await Promise.all([salesforce.start(), claude.start()]);
        sessions = salesforce.sessions;
        claudeUrl = claude.url;
    } else {
        sessions = new CliSession(options.org!);
        console.log('Connecting to Salesforce...');
    }
    const client = new SalesforceClient(sessions);
    const user = await client.userInfo();
    const [organization] = await client.query('SELECT Id, IsSandbox FROM Organization');
    const folder = options.data ?? join(homedir(), '.salesforce-data-cleanup');
    const store = new Store(options.demo ? ':memory:' : join(folder, `${user.organizationId}.sqlite`));
    if (!isReport) {
        // A scheduler can start a report while the app is open. A merge of the open app is not unfinished then.
        closeUnfinished(store);
    }
    store.endOldRestores();
    if (options.demo) {
        store.saveSettings({ ...DEFAULT_SETTINGS, changesEnabled: true, researchEnabled: true, accountLinkedInField: 'LinkedIn_Page__c', alternateEmailField: 'Personal_Email__c' });
    }
    const app = new App({ client, store, user, instanceUrl: await client.instanceUrl(), isSandbox: organization?.IsSandbox === true, isDemo: options.demo === true });
    if (isReport) {
        await runScan(app);
        const file = writeReport(app, options.report ?? join(folder, 'reports'));
        console.log(`The report is in ${file}`);
        store.close();
        // The simulated servers of the sample data keep the process open.
        process.exit(0);
    }
    const claude = () => makeClaude(claudeUrl);
    const server = new AppServer(createApi(app, new ResearchRunner(app, claude), claude), pages);
    const url = await server.start(Number(options.port ?? 0));
    if (options.demo) {
        await runScan(app);
    }
    console.log(`Org: ${user.organizationName}${options.demo ? ' (sample data)' : ''}\nUser: ${user.userFullName}\n\nOpen this address in your browser:\n${url}\n\nTo stop the app, press Ctrl+C.`);
    if (!options['no-open']) {
        openBrowser(server.addressForBrowser());
    }
}

main().catch((error: unknown) => {
    console.error(error instanceof UserError ? error.message : `The app could not start. ${messageOf(error)}`);
    process.exit(1);
});
