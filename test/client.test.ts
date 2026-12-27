import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { quote } from '../src/salesforce/client.ts';
import { CliSession } from '../src/salesforce/cli.ts';
import { NoAnswerError, SalesforceError } from '../src/salesforce/errors.ts';
import { readResults } from '../src/salesforce/soap.ts';
import { largeOrg } from '../src/simulated/data.ts';
import { find, startWorld, type World } from './helpers.ts';

let world: World;
before(async () => { world = await startWorld(largeOrg(2500, 0), false); });
after(() => world.close());

test('reads all pages of a query, and all records', async () => {
    assert.equal((await world.client.query('SELECT Id FROM Account')).length, 2500);
    const steps: number[] = [];
    const records = await world.client.readAll('Account', ['Name'], '', (done) => steps.push(done));
    assert.equal(new Set(records.map((record) => record.Name)).size > 2000, true);
    assert.equal(steps.at(-1), 2500);
});

test('gets a new token when the old one expires, for REST and SOAP', async () => {
    world.salesforce.faults = [{ text: 'FROM User', fault: 'expired' }];
    assert.equal((await world.client.query('SELECT Id FROM User')).length, 4);
    world.salesforce.faults = [{ text: 'getUserInfo', fault: 'expired' }];
    assert.equal((await world.client.userInfo()).userFullName, 'Robin Vale');
});

test('repeats a read, but never a change that has no answer', async () => {
    world.salesforce.faults = [{ text: 'FROM User', fault: 'busy' }, { text: 'FROM User', fault: 'lostBefore' }];
    assert.equal((await world.client.query('SELECT Id FROM User')).length, 4);
    const [account] = await world.client.query('SELECT Id FROM Account LIMIT 1');
    for (const fault of ['busy', 'lostBefore', 'lostAfter'] as const) {
        world.salesforce.faults = [{ text: 'PATCH TEST', fault }];
        const count = world.salesforce.requests.length;
        await assert.rejects(world.client.update('Account', [{ Id: account!.Id, Phone: 'PATCH TEST' }], true), NoAnswerError);
        assert.equal(world.salesforce.requests.length, count + 1, fault);
    }
});

test('keeps marks in names from changing a query or a SOAP message', async () => {
    const name = `O'Brien \\ 50%_<b>&"x"`;
    world.org.add('Account', { Name: name });
    assert.equal((await world.client.query(`SELECT Id FROM Account WHERE Name = ${quote(name)}`)).length, 1);
    const id = find(world.org, 'Account', name).Id as string;
    const other = world.org.add('Account', { Name: 'Other' });
    await world.client.merge('Account', id, [other], { Description: name, Phone: null });
    assert.equal(world.org.get(id)!.Description, name);
});

test('gives the error of Salesforce', async () => {
    await assert.rejects(world.client.query('SELECT Nothing__c FROM Account'), (error) => error instanceof SalesforceError && error.code === 'INVALID_FIELD');
    const [good, bad] = await world.client.queryMany(['SELECT COUNT() FROM User', 'SELECT COUNT() FROM Nothing__c']);
    assert.equal(good instanceof SalesforceError ? null : good!.totalSize, 4);
    assert.equal(bad instanceof SalesforceError, true);
    assert.throws(() => readResults('<html>Maintenance</html>', 'merge'), NoAnswerError);
});

test('accepts only a name for the org', () => {
    for (const name of ['a b', '--help', 'x;rm', '$(x)', '']) {
        assert.throws(() => new CliSession(name));
    }
    assert.ok(new CliSession('robin+test@simulated.example'));
});
