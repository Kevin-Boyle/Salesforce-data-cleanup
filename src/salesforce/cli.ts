/**
 * Gets a session from the Salesforce CLI. The user signs in there, so this app never sees a
 * password, and it saves no Salesforce key.
 */
import { execFile } from 'node:child_process';
import { UserError } from './errors.ts';
import type { Session, SessionSource } from './types.ts';

const SIGN_IN_HELP = 'Sign in with: sf org login web --alias my-org';

function run(args: string[]): Promise<Record<string, any>> {
    return new Promise((resolve, reject) => {
        const isWindows = process.platform === 'win32';
        execFile(isWindows ? 'sf.cmd' : 'sf', [...args, '--json'], { timeout: 60_000, maxBuffer: 10_000_000, shell: isWindows }, (error, stdout) => {
            if ((error as NodeJS.ErrnoException | null)?.code === 'ENOENT') {
                reject(new UserError('The Salesforce CLI is not installed. Get it from https://developer.salesforce.com/tools/salesforcecli'));
                return;
            }
            try {
                const answer = JSON.parse(stdout);
                if (answer.status === 0) {
                    resolve(answer.result);
                } else {
                    reject(new UserError(`Salesforce CLI: ${answer.message ?? 'The command failed.'} ${SIGN_IN_HELP}`));
                }
            } catch {
                reject(new UserError(`The Salesforce CLI gave no readable answer. ${SIGN_IN_HELP}`));
            }
        });
    });
}

export class CliSession implements SessionSource {
    private readonly org: string;
    private current: Promise<Session> | null = null;

    /** @param org the username or alias from the Salesforce CLI */
    constructor(org: string) {
        // On Windows the command goes through a shell, so permit only the characters of a name.
        if (!/^[A-Za-z0-9._@+-]+$/.test(org) || org.startsWith('-')) {
            throw new UserError(`This is not a username or an alias: ${org}`);
        }
        this.org = org;
    }

    get(isOld: boolean): Promise<Session> {
        if (this.current === null || isOld) {
            const next = this.read();
            next.catch(() => {
                if (this.current === next) {
                    this.current = null;
                }
            });
            this.current = next;
        }
        return this.current;
    }

    private async read(): Promise<Session> {
        // Both commands get a new token if the old one expired, so they must not run at the same time.
        const info = await run(['org', 'display', '--target-org', this.org]);
        let { accessToken } = info;
        // New versions of the CLI hide the token here and have a separate command for it.
        if (typeof accessToken !== 'string' || !/^[\x21-\x7e]+$/.test(accessToken) || accessToken.includes('REDACTED')) {
            ({ accessToken } = await run(['org', 'auth', 'show-access-token', '--target-org', this.org]));
        }
        if (!info.instanceUrl?.startsWith('https://') || !accessToken) {
            throw new UserError(`The Salesforce CLI has no session for ${this.org}. ${SIGN_IN_HELP}`);
        }
        return { instanceUrl: info.instanceUrl.replace(/\/$/, ''), accessToken };
    }
}
