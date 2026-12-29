import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import type Anthropic from '@anthropic-ai/sdk';
import { checkKey, costOf, makeClaude, readReply } from '../src/app/claude.ts';
import { approveResearch, listResearch, listRuns, planResearch, rejectResearch, ResearchRunner } from '../src/app/research.ts';
import { restoreChange } from '../src/app/restore.ts';
import { SimulatedClaude } from '../src/simulated/claude.ts';
import { find, idOf, startWorld, type World } from './helpers.ts';

let world: World;
let claude: SimulatedClaude;
let runner: ResearchRunner;
beforeEach(async () => {
    world = await startWorld();
    claude = new SimulatedClaude();
    await claude.start();
    runner = new ResearchRunner(world.app, () => makeClaude(claude.url), 1);
});
afterEach(() => {
    claude.stop();
    world.close();
});

async function research(names: string[], limit = 5) {
    await runner.start(names.map((name) => idOf(world.org, name)), limit);
    await runner.current;
    return { run: listRuns(world.app)[0]!, accounts: (await listResearch(world.app, 0)).rows };
}

test('finds values with a source, and leaves a range and a different currency for a person', async () => {
    const { run, accounts } = await research(['Saltmarsh Robotics']);
    assert.deepEqual([run.status, run.completed, run.notes], ['Completed', 1, []]);
    // Two requests: 2 x (9,000 x 0.0000001 + 600 x 0.0000005) + one search.
    assert.equal(run.cost.toFixed(4), '0.0124');
    const values = Object.fromEntries(accounts[0]!.values.map((value) => [value.fieldName, value]));
    assert.equal(values.Industry!.value, 'Manufacturing');
    assert.deepEqual([values.NumberOfEmployees!.found, values.NumberOfEmployees!.value], ['51-200', null]);
    assert.deepEqual([values.AnnualRevenue!.found, values.AnnualRevenue!.value], ['GBP 7400000', null]);
    assert.deepEqual([values.Description!.quoteChecked, values.NumberOfEmployees!.quoteChecked], [true, false]);
});

test('sends only the name, the domain and the location to Claude', async () => {
    await research(['Meridian Oat Company']);
    const text = JSON.stringify(claude.requests);
    assert.match(text, /meridianoat\.example/);
    for (const secret of ['Robin', 'Sam Okoro', 'ada.brook', '001000', 'Sample company']) {
        assert.equal(text.includes(secret), false, secret);
    }
});

test('uses the email domain of the contacts if there is no website, and stops for a different company', async () => {
    const larkspur = (await research(['Larkspur Instruments'])).accounts[0]!;
    const website = larkspur.values.find((value) => value.fieldName === 'Website')!;
    assert.deepEqual([website.value, website.quote], ['https://larkspurinstruments.example', '2 of 2 company email addresses on this account use larkspurinstruments.example.']);
    const { run } = await research(['TBD']);
    assert.match(run.notes[0]!, /could not confirm/);
});

test('saves only approved values, refuses a value that changed, and can put the old values back', async () => {
    const { accounts } = await research(['Saltmarsh Robotics']);
    const id = idOf(world.org, 'Saltmarsh Robotics');
    const [industry, employees] = ['Industry', 'NumberOfEmployees'].map((name) => accounts[0]!.values.find((value) => value.fieldName === name)!);
    await assert.rejects(approveResearch(world.app, accounts[0]!.id, [{ valueId: employees!.id, value: '', current: null }]), /Enter a value/);
    await assert.rejects(approveResearch(world.app, accounts[0]!.id, [{ valueId: employees!.id, value: 'many', current: null }]), /Enter a number/);
    await assert.rejects(approveResearch(world.app, accounts[0]!.id, [{ valueId: industry!.id, value: 'Retail', current: 'Energy' }]), /changed after this page opened/);
    await approveResearch(world.app, accounts[0]!.id, [{ valueId: industry!.id, value: 'Manufacturing', current: null }, { valueId: employees!.id, value: '120', current: null }]);
    assert.deepEqual([world.org.get(id)!.Industry, world.org.get(id)!.NumberOfEmployees, world.org.get(id)!.Description], ['Manufacturing', 120, null]);
    await assert.rejects(approveResearch(world.app, accounts[0]!.id, [{ valueId: industry!.id, value: 'Retail', current: 'Manufacturing' }]), /not open now/);
    rejectResearch(world.app, accounts[0]!.id, (await listResearch(world.app, 0)).rows[0]!.values.map((value) => value.id));
    assert.equal((await listResearch(world.app, 0)).total, 0);
    await restoreChange(world.app, 1);
    assert.deepEqual([world.org.get(id)!.Industry, world.org.get(id)!.NumberOfEmployees], [null, null]);
});

test('parent company: looks for it only if the user asks, and saves an existing account', async () => {
    const [id, parentId] = [idOf(world.org, 'Saltmarsh Robotics'), idOf(world.org, 'Harbor & Pine Logistics')];
    const { accounts } = await research(['Saltmarsh Robotics']);
    assert.equal(accounts[0]!.values.some((value) => value.fieldName === 'ParentId'), false);
    assert.equal(JSON.stringify(claude.requests).includes('subsidiary'), false);

    await runner.start([id], 5, true);
    await runner.current;
    const item = (await listResearch(world.app, 0)).rows.find((row) => row.values.some((value) => value.fieldName === 'ParentId'))!;
    const parent = item.values.find((value) => value.fieldName === 'ParentId')!;
    assert.deepEqual([parent.found, parent.value, parent.names[parentId]], ['Harbor and Pine Logistics', parentId, 'Harbor & Pine Logistics']);
    // An account cannot be under itself, and also not under an account that is below it.
    await assert.rejects(approveResearch(world.app, item.id, [{ valueId: parent.id, value: id, current: null }]), /cannot be its own parent/);
    world.org.get(parentId)!.ParentId = id;
    await assert.rejects(approveResearch(world.app, item.id, [{ valueId: parent.id, value: parentId, current: null }]), /cannot be its own parent/);
    world.org.get(parentId)!.ParentId = null;
    await approveResearch(world.app, item.id, [{ valueId: parent.id, value: parentId, current: null }]);
    assert.equal(world.org.get(id)!.ParentId, parentId);
    await restoreChange(world.app, 1);
    assert.equal(world.org.get(id)!.ParentId, null);
});

test('plan: leaves out accounts that have a likely duplicate or no empty fields', async () => {
    const plan = await planResearch(world.app, ['Northwind Turbines', 'Quillfeather Labs'].map((name) => idOf(world.org, name)));
    assert.deepEqual([plan.accountIds, plan.notes], [[idOf(world.org, 'Quillfeather Labs')], ['Northwind Turbines has a likely duplicate. Merge it first.']]);
    await assert.rejects(runner.start([idOf(world.org, 'TBD')], 6), /not more than 5/);
});

test('never goes over the spending limit, also with accounts at the same time', async () => {
    const { run } = await research(['Saltmarsh Robotics', 'Quillfeather Labs', 'Larkspur Instruments', 'asdf test'], 0.02);
    assert.equal(run.status, 'Stopped');
    assert.match(run.message!, /spending limit/);
    assert.equal(run.cost <= 0.02, true);
    assert.equal(run.completed, 4);
});

test('tries again after a temporary error, and stops the run for an error of the key', async () => {
    claude.failures = [529, 429];
    assert.equal((await research(['Saltmarsh Robotics'])).run.notes.length, 0);
    claude.failures = [401];
    const { run } = await research(['Quillfeather Labs']);
    assert.deepEqual([run.status, run.cost], ['Failed', 0]);
    assert.match(run.message!, /refused the key/);
    claude.failures = [401];
    assert.match((await checkKey(() => makeClaude(claude.url)))!, /refused the key/);
    assert.equal(await checkKey(() => makeClaude(claude.url)), null);
});

test('stop: keeps the cost of a request that is in progress', async () => {
    claude.delayMs = 30;
    const runId = await runner.start([idOf(world.org, 'Saltmarsh Robotics')], 5);
    while (claude.requests.length === 0) {
        await new Promise((resolve) => { setTimeout(resolve, 2); });
    }
    runner.stop(runId);
    await runner.current;
    const run = listRuns(world.app)[0]!;
    assert.equal(run.status, 'Stopped');
    assert.equal(run.cost > 0, true);
    assert.equal(claude.requests.length, 1);
    assert.equal(find(world.org, 'Account', 'Saltmarsh Robotics').Industry, null);
});

const usage = { input_tokens: 1000, output_tokens: 1000 } as Anthropic.Usage;
const reply = (values: object[], more: object = {}) => readReply({
    stop_reason: 'end_turn', usage, ...more,
    content: [
        { type: 'server_tool_use', id: 't', name: 'web_fetch', input: { url: 'https://acme.example/' } },
        { type: 'web_fetch_tool_result', tool_use_id: 't', content: { type: 'web_fetch_result', url: 'https://www.acme.example/home', content: { source: { type: 'text', data: 'Acme has 240 people in Oslo.' } } } },
        { type: 'text', text: JSON.stringify({ same_company: true, reason: '', values }) }
    ]
} as unknown as Anthropic.Message, ['city', 'employees']);
const value = (more: object) => ({ field: 'city', value: 'Oslo', currency: null, source_url: 'https://acme.example', quote: '240 people in Oslo', ...more });

test('reply: accepts a value only with a page that Claude opened and a quote that is on the page', () => {
    assert.equal(reply([value({})]).values.length, 1);
    assert.equal(reply([value({ source_url: 'https://other.example' })]).values.length, 0);
    assert.equal(reply([value({ quote: '900 people in Oslo' })]).values.length, 0);
    assert.equal(reply([value({ field: 'revenue' })]).values.length, 0);
    assert.equal(reply([value({ field: 'employees', value: 'many' })]).values.length, 0);
    assert.equal(reply([value({}), value({ value: 'Rome' })]).values.length, 1);
    assert.match(reply([], { stop_reason: 'refusal' }).problem!, /declined/);
    assert.match(reply([], { stop_reason: 'max_tokens' }).problem!, /max_tokens/);
});

test('cost: uses the high price for a long prompt', () => {
    assert.equal(costOf(usage).toFixed(6), '0.000600');
    assert.equal(costOf({ ...usage, input_tokens: 200_000 }).toFixed(4), '0.1025');
});
