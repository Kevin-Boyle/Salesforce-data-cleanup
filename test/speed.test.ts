import assert from 'node:assert/strict';
import { test } from 'node:test';
import { listAccounts } from '../src/app/accounts.ts';
import { listPairs } from '../src/app/pairs.ts';
import { runScan } from '../src/app/scan.ts';
import { largeOrg } from '../src/simulated/data.ts';
import { startWorld } from './helpers.ts';

test('scans 13,000 accounts and 39,000 contacts', async (context) => {
    const world = await startWorld(largeOrg(13_000, 3), false);
    // A real answer takes some time. The app must send requests at the same time.
    world.salesforce.delayMs = 50;
    let longest = 0;
    let last = performance.now();
    const timer = setInterval(() => {
        longest = Math.max(longest, performance.now() - last);
        last = performance.now();
    }, 10);
    try {
        const start = performance.now();
        await runScan(world.app);
        const seconds = (performance.now() - start) / 1000;
        context.diagnostic(`${seconds.toFixed(1)} s, longest pause ${Math.round(longest)} ms, ${world.salesforce.requests.length} requests, ${world.salesforce.mostAtOnce} at the same time`);
        context.diagnostic(`${listPairs(world.app, { objectName: 'Account' }).total} account pairs, ${listPairs(world.app, { objectName: 'Contact' }).total} contact pairs`);
        assert.equal(listAccounts(world.app, {}).total, 13_000);
        assert.equal(world.salesforce.mostAtOnce, 10);
        assert.equal(seconds < 60, true);
        const listStart = performance.now();
        listAccounts(world.app, { grade: 'D,F', search: 'north', page: 2 });
        listPairs(world.app, { objectName: 'Contact', search: 'ada', page: 3 });
        assert.equal(performance.now() - listStart < 500, true);
    } finally {
        clearInterval(timer);
        world.close();
    }
});
