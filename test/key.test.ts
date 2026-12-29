import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readSavedKey, saveKeyCommand } from '../src/app/key.ts';

test('reads the Claude key from the secure storage of the system', () => {
    const calls: string[] = [];
    const run = (command: string, args: string[]) => {
        calls.push([command, ...args].join(' '));
        return 'saved-key\n';
    };
    assert.equal(readSavedKey('darwin', {}, run), 'saved-key');
    assert.equal(readSavedKey('linux', {}, run), 'saved-key');
    assert.deepEqual(calls, [
        '/usr/bin/security find-generic-password -s salesforce-data-cleanup -a anthropic -w',
        'secret-tool lookup service salesforce-data-cleanup account anthropic'
    ]);
});

test('uses no saved key if there is none, or if the user selected a different source', () => {
    const fail = () => { throw new Error('The item is not there.'); };
    assert.equal(readSavedKey('darwin', {}, fail), null);
    assert.equal(readSavedKey('darwin', {}, () => '\n'), null);
    assert.equal(readSavedKey('win32', {}, () => 'saved-key'), null);
    assert.equal(readSavedKey('darwin', { ANTHROPIC_API_KEY: 'other' }, () => 'saved-key'), null);
    assert.equal(readSavedKey('darwin', { ANTHROPIC_PROFILE: 'work' }, () => 'saved-key'), null);
    assert.equal(saveKeyCommand('win32'), null);
});
