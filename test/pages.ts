/** Uses the pages in a browser with the sample data, as a person does. Run "npm run build" first. */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';

// Playwright is large, so it is not a dependency. Install it if you want to run this test.
const { chromium } = createRequire(import.meta.url)('playwright');
const pictures = process.env.PICTURES;

const child = spawn(process.execPath, [join(import.meta.dirname, '..', 'src', 'main.ts'), '--demo', '--no-open'], { stdio: ['ignore', 'pipe', 'inherit'] });
const url = await new Promise<string>((resolve, reject) => {
    let text = '';
    child.stdout.on('data', (part) => {
        text += part;
        const found = /http:\S+key=\S+/.exec(text);
        if (found) {
            resolve(found[0]);
        }
    });
    child.on('exit', () => reject(new Error('The app stopped.')));
});

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1360, height: 900 }, deviceScaleFactor: pictures ? 2 : 1 });
const problems: string[] = [];
page.on('pageerror', (error: Error) => problems.push(error.message));
page.on('console', (message: { type: () => string; text: () => string }) => {
    if (message.type() === 'error') {
        problems.push(message.text());
    }
});
const button = (name: string | RegExp) => page.getByRole('button', { name, exact: typeof name === 'string' });
const open = async (name: string) => {
    await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name }).click();
    await page.getByRole('heading', { level: 1, name }).waitFor();
};
const see = (text: string | RegExp) => page.getByText(text).first().waitFor({ timeout: 8000 });
async function picture(name: string): Promise<void> {
    const width = await page.evaluate(() => [document.documentElement.scrollWidth, innerWidth]);
    assert.equal(width[0] <= width[1], true, `${name} is wider than the window`);
    if (pictures) {
        mkdirSync(pictures, { recursive: true });
        await page.screenshot({ path: join(pictures, `${name}.png`) });
    }
}

try {
    await page.goto(url);
    await see('pairs of accounts are likely duplicates');
    assert.equal(page.url().includes('key='), false);
    await picture('1-home');
    await button('Scan now').click();
    await see(/fewer|more|Last scan just now/);

    await open('Duplicates');
    await see('Same domain: northwindturbines.example');
    await picture('2-duplicates');
    await page.getByRole('link', { name: 'Compare and merge' }).first().click();
    await see('Different values (');
    await see('Site Visits (Client)');
    // Choose a value from the second record, type a value, and send one opportunity to a different account.
    await page.getByRole('radio', { name: /^Use Account Phone of Northwind Turbines$/ }).check();
    await button('Type a value for Account Description').click();
    await page.getByRole('textbox', { name: 'Account Description' }).fill('Typed by the test');
    await button('Done').click();
    await picture('3-merge');
    const row = page.getByRole('row', { name: /^Opportunities/ });
    await row.getByRole('button').click();
    await button('Change').click();
    await page.getByRole('searchbox', { name: 'Find a different record' }).fill('saltmarsh');
    await button(/Saltmarsh Robotics/).click();
    await see('1 to other records');
    await picture('4-linked-records');
    await button('Merge').click();
    await see('Typed by the test');
    await picture('5-confirm');
    await page.getByRole('dialog').getByRole('button', { name: 'Merge' }).click();
    await see(/is merged into/);
    await picture('6-merged');

    await page.getByRole('link', { name: 'Next pair' }).click();
    const family = page.getByRole('listitem').filter({ hasText: 'Hamburg' }).first();
    await family.getByRole('button', { name: 'Put one under the other' }).click();
    await page.getByRole('dialog').getByRole('button', { name: /^Put .* under Harbor & Pine Logistics$/ }).click();
    await family.waitFor({ state: 'detached' });
    await button('Contacts').click();
    await see('Same name on the same account');
    await page.getByRole('listitem').filter({ hasText: 'Amir' }).first().getByRole('button', { name: 'Not duplicates' }).click();
    await see(/^\d+ pairs?$/);

    await open('Accounts');
    await page.getByRole('searchbox').fill('asdf');
    await see('1 account');
    await page.getByRole('checkbox', { name: 'Select asdf test' }).check();
    await button('Delete').click();
    await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click();
    await see('1 account is deleted');
    await page.getByRole('searchbox').fill('');
    await page.getByRole('checkbox', { name: 'Select TBD' }).check();
    await picture('7-accounts');
    await button('Change owner').click();
    await page.getByRole('combobox', { name: 'New owner' }).selectOption({ label: 'Jo Castell' });
    await page.getByRole('dialog').getByRole('button', { name: 'Change owner' }).click();
    await see('Jo Castell owns 1 more account now.');
    const [download] = await Promise.all([page.waitForEvent('download'), button('Save this list for a spreadsheet').click()]);
    assert.match(download.suggestedFilename(), /^accounts-.*\.csv$/);
    for (const name of ['Saltmarsh Robotics', 'Larkspur Instruments']) {
        await page.getByRole('checkbox', { name: `Select ${name}` }).check();
    }
    await button('Research').click();
    await see('The estimate is $0.040');
    await button('Start research').click();
    await see(/Last run .*completed/);
    await see('The source says 51-200');
    await picture('8-research');
    const card = page.locator('.review').filter({ hasText: 'Saltmarsh' });
    await card.getByRole('spinbutton', { name: 'New value for Employees' }).fill('120');
    await card.getByRole('button', { name: /^Save \d values$/ }).click();
    // The revenue is in a different currency, so it has no value to save yet.
    await card.getByRole('button', { name: 'Save 0 values' }).waitFor();
    await card.getByRole('button', { name: 'Reject all' }).click();
    await card.waitFor({ state: 'detached' });

    await open('People');
    await see('Lee Marsh');
    await picture('9-people');
    await open('Change log');
    await page.getByRole('row', { name: /Merge Northwind/ }).getByRole('button', { name: 'Put back' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Put back' }).click();
    await see('The change is put back.');
    await picture('10-log');
    await button('Save and clear the log').click();
    await picture('10-log-clear');
    const saved = page.waitForEvent('download');
    await page.getByRole('dialog').getByRole('button', { name: 'Save and clear' }).click();
    assert.match((await saved).suggestedFilename(), /^change-log-.*\.csv$/);
    await see(/removed 6 entries from the change log/);
    await see('There are no changes yet.');

    // Approve exact pairs together. The pair with two different numbers of employees starts without a check mark.
    await open('Duplicates');
    await button('Accounts').click();
    await page.getByRole('link', { name: 'Look at them together and approve them' }).click();
    await see('Pebblecrest Dairy, Inc.');
    assert.equal(await page.getByRole('checkbox', { name: 'Merge Vellum Paper Works, Inc. into Vellum Paper Works' }).isChecked(), false);
    assert.equal(await page.getByRole('checkbox', { name: 'Merge Pebblecrest Dairy, Inc. into Pebblecrest Dairy' }).isChecked(), true);
    await picture('12-exact');
    await button(/^Merge \d pairs$/).click();
    await see(/merges are done/);
    await page.getByRole('row', { name: /Pebblecrest/ }).getByText('Merged', { exact: true }).waitFor();
    await picture('13-exact-done');

    await open('Duplicates');
    await button('Leads').click();
    await see('Milo Trent');
    await page.getByRole('link', { name: 'Compare and merge' }).click();
    await page.getByRole('heading', { level: 1, name: 'Merge leads' }).waitFor();
    await button('Merge').click();
    await page.getByRole('dialog').getByRole('button', { name: 'Merge' }).click();
    await see(/is merged into/);
    await open('Duplicates');
    await button('Leads you already know').click();
    await see('Noor Sato');
    await picture('14-lead-matches');
    await page.getByRole('listitem').filter({ hasText: 'Noor' }).first().getByRole('button', { name: 'Not a match' }).click();

    await open('Check new records');
    await page.getByRole('textbox', { name: 'Company' }).fill('Saltmarsh Robotics Ltd');
    await button('Check').click();
    await see(/in Salesforce already/);
    const rows = ['Company,Website,Note', 'Saltmarsh Robotics,saltmarsh.example,known', 'Osprey Optics,ospreyoptics.example,new', '"Osprey Optics, Inc",www.ospreyoptics.example,new'];
    await page.getByLabel('File to check').setInputFiles({ name: 'trade-show.csv', mimeType: 'text/csv', buffer: Buffer.from(rows.join('\n')) });
    await button('Check 3 rows').click();
    await see('Likely the same as row 3');
    await picture('15-check');
    const [newRows] = await Promise.all([page.waitForEvent('download'), button('Save only the 1 new row').click()]);
    assert.equal(readFileSync(await newRows.path(), 'utf8'), '\uFEFFCompany,Website,Note\r\nOsprey Optics,ospreyoptics.example,new\r\n');
    await button('People').click();
    await page.getByRole('textbox', { name: 'Email' }).fill('kruiz@northwindturbines.example');
    await button('Check').click();
    await see(/This person is .* in Salesforce already/);

    await open('People and sources');
    await button('Imports').click();
    await page.getByRole('row', { name: /Jo Castell/ }).getByRole('link', { name: '12' }).first().click();
    await see('Accounts that came together from');
    await see('12 accounts');
    await open('People and sources');
    await button('Source field').click();
    await see('Purchased List');
    await picture('16-sources');

    await open('Formats');
    const country = page.getByRole('row', { name: /^United States/ }).first();
    await country.getByRole('combobox').selectOption('United States');
    await picture('17-formats');
    await country.getByRole('button', { name: /^Change \d+ records$/ }).click();
    await see(/values are changed to United States/);

    await open('Setup');
    await button('Check the key').click();
    await see('The key works.');
    await page.getByRole('checkbox', { name: /Let the app change records/ }).uncheck();
    await button('Save').click();
    await see('Changes are off');
    await picture('11-setup');

    await page.setViewportSize({ width: 390, height: 844 });
    for (const [i, name] of ['Home', 'Duplicates', 'Check new records', 'Accounts', 'Formats', 'Research', 'People and sources', 'Change log', 'Setup'].entries()) {
        await open(name);
        await page.waitForTimeout(300);
        await picture(`phone-${i + 1}`);
    }
    await page.setViewportSize({ width: 1360, height: 900 });
    await page.emulateMedia({ colorScheme: 'dark' });
    await open('Duplicates');
    await page.waitForTimeout(300);
    await picture('dark-duplicates');
    await page.getByRole('link', { name: 'Compare and merge' }).first().click();
    await see('Different values (');
    await picture('dark-merge');
    assert.deepEqual(problems, []);
    console.log('The pages work.');
} catch (error) {
    if (pictures) {
        await page.screenshot({ path: join(pictures, 'failure.png') });
    }
    console.error(problems);
    throw error;
} finally {
    await browser.close();
    child.kill();
}
