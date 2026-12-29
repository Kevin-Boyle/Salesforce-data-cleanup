/**
 * Reads the Claude key from the secure storage of the operating system: the Keychain on a Mac, and the
 * Secret Service (for example GNOME Keyring) on Linux. The app only reads the key. The user saves it there.
 */
import { execFileSync } from 'node:child_process';

const NAME = 'salesforce-data-cleanup';

/** The commands ask for the key. Thus the key is not in the history of the terminal. */
const COMMANDS: Partial<Record<NodeJS.Platform, { read: [string, string[]]; save: string }>> = {
    darwin: {
        read: ['/usr/bin/security', ['find-generic-password', '-s', NAME, '-a', 'anthropic', '-w']],
        save: `security add-generic-password -U -s ${NAME} -a anthropic -w`
    },
    linux: {
        read: ['secret-tool', ['lookup', 'service', NAME, 'account', 'anthropic']],
        save: `secret-tool store --label="Salesforce data cleanup" service ${NAME} account anthropic`
    }
};

/** With one of these, the user selected a different key for this start of the app. */
const OTHER_SOURCES = ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_PROFILE'];

type Run = (command: string, args: string[]) => string;
// The app ignores the error text of the command, because it is not an error if no key is there.
const runCommand: Run = (command, args) => execFileSync(command, args, { encoding: 'utf8', timeout: 30_000, stdio: ['ignore', 'pipe', 'ignore'] });

/** Returns the command that saves the key, or null if the app cannot use the secure storage of this system. */
export const saveKeyCommand = (platform = process.platform): string | null => COMMANDS[platform]?.save ?? null;

/** Returns the saved key, or null if there is none. */
export function readSavedKey(platform = process.platform, env: NodeJS.ProcessEnv = process.env, run: Run = runCommand): string | null {
    const commands = COMMANDS[platform];
    if (!commands || OTHER_SOURCES.some((name) => env[name])) {
        return null;
    }
    try {
        return run(...commands.read).trim() || null;
    } catch {
        return null;
    }
}
