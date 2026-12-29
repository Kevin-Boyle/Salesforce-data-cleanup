# Salesforce data cleanup

An app that runs on your computer and connects to Salesforce. It does two jobs:

- **Duplicates.** It finds accounts and contacts that are probably the same. You compare two or three records field by field, choose or type each value, and merge them. For accounts, you can put one under the other instead.
- **Account quality.** It gives each account a grade, shows who creates and owns the poor accounts, makes lists that you can open in a spreadsheet, and can look up missing company data with Claude. You approve each value before the app saves it.

## Status

The app is tested with sample data and a simulated Salesforce. **It has not run against a real Salesforce org, and it has not sent a real request to Claude.** [UNPROVEN.md](UNPROVEN.md) lists what a real org must confirm. Use a sandbox first.

## Try it with sample data

You need Node.js 22.18 or later.

```bash
npm install
npm run demo
```

The browser opens with an invented company. You can merge, restore, delete and research. Nothing leaves your computer, and the data is gone when you stop the app.

## Use it with an org

1. Install the [Salesforce CLI](https://developer.salesforce.com/tools/salesforcecli).
2. Sign in: `sf org login web --alias my-org`. For a sandbox, add `--instance-url https://test.salesforce.com`.
3. Start the app: `npm start -- --org my-org`
4. Open Setup and choose the fields that your org uses for LinkedIn pages and second email addresses. Then select **Scan now** on Home.

The app can only read until you turn on changes in Setup. This setting is separate for each org. The app has the same permissions in Salesforce as the user who signed in. To merge accounts, Salesforce requires permission to edit and delete them.

Research is optional and Anthropic bills it to your account. Sign in with `ant auth login`, or set `ANTHROPIC_API_KEY` ([ant CLI](https://platform.claude.com/docs/en/cli-sdks-libraries/cli/quickstart)). Then turn on research in Setup. Each run has a spending limit, which is $5 unless you change it.

## Where the data goes

- Scan results, decisions and the change log are in `~/.salesforce-data-cleanup`, in one file for each org. Only your user account can read the folder. The change log contains full copies of merged records, because restore needs them. The app removes these copies after 15 days, when Salesforce cannot restore the records. On the Change log page, you can save the list of changes as a file and clear the log. Delete the folder to remove all data.
- When a new version of the app changes the data file, it first saves a copy of the old file in the same folder. The name of the copy ends with `.version-` and a number.
- The app keeps no Salesforce password or token. It asks the Salesforce CLI for a token each time it starts.
- The web page is available only on this computer, and only through the address that the app prints.
- Research sends the account name, website domain, location and your list of industries to Claude. Nothing else goes to a different service.

## How it works

| Part | Folder |
| --- | --- |
| Matching, grading and merge rules. No network and no storage | `src/rules` |
| Salesforce connection: REST for data, SOAP for merge and undelete | `src/salesforce` |
| Scan, merge, restore, research, storage and the local web server | `src/app` |
| Simulated Salesforce and Claude, and the sample data | `src/simulated` |
| Pages | `web/src` |

A scan reads the accounts and contacts in groups of 500, with 10 requests at the same time. Matching then runs on your computer.

A merge has these steps:

1. Make sure that no record changed after you opened the page.
2. Save a full copy of the records and their links.
3. Move the linked records that you sent to a different record.
4. Merge in Salesforce. The values that you chose are part of the same request.
5. Read the surviving record and compare it with your choices.

If a step fails, the app reverses the steps before it. If the connection stops during a merge, the app looks in Salesforce to find out if the merge happened. You can restore a merge from the change log while the records are in the Salesforce Recycle Bin.

## Limits

- A merge can include up to 9,000 linked records.
- One delete can include up to 50 accounts. The app deletes only accounts with no linked records.
- One owner change can include up to 200 accounts. One research run can include up to 50.
- Person accounts are not included.

## Tests

```bash
npm run check        # types
npm test             # rules, Salesforce connection, merge, restore, research, server, speed
npm run test:pages   # the pages in a browser. Needs Playwright and `npm run build`
node scripts/preview.ts <folder>   # a preview of the pages with recorded sample answers
```

The speed test scans 13,000 accounts and 39,000 contacts from the simulated Salesforce.
