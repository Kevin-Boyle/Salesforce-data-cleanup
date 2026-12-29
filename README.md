# Salesforce data cleanup

Find and merge duplicate records, see which accounts are missing basic information, and fix them, so that the teams who manage and grow your customers can rely on what Salesforce says.

It is an app that runs on your own computer and connects to your Salesforce org. It is built for post-sale and go-to-market teams, and for the operations people who support them.

![The home page: a to-do list of duplicate accounts, contacts and leads, and the number of accounts with each grade](docs/images/home.png)

> **Status: tested only with sample data and a simulated Salesforce.** It has not run against a real Salesforce org, and its research feature has not sent a real request to Claude. Use a sandbox first. [UNPROVEN.md](UNPROVEN.md) lists what a real org must confirm.

## Why this exists

After a sale, the account record is where a team looks to see who the customer is, who they know there, what is open and who is responsible. Renewals, expansion plans, territories and handoffs all start from it. When the record is wrong, the work built on it is wrong too:

- **One customer is split across several accounts.** The contacts are on one, the open opportunity is on another, and nobody sees the whole relationship. Two people can contact the same customer without knowing it.
- **Parent companies and subsidiaries are not connected.** A team cannot see that it already sells to another part of the same company, so it can miss a natural place to expand.
- **Accounts have no website, industry, size or usable contact.** They cannot be segmented or assigned sensibly, and someone has to research each one before they can act on it.
- **The owner has left.** The account still has a name in the owner field, but nobody is looking after it.
- **The same problems come back.** Imports and manual entry keep adding poor records, and nobody can see where they come from.

Fixing this by hand is slow, and a careless merge can discard information that a team needs. This app does the searching and sorting, shows the evidence for each suggestion, and leaves the decision to a person. It keeps a copy of the records before each merge, so that you can reverse a mistake.

## What each team gets

| Team | What the app helps them do |
| --- | --- |
| **Customer success and account management** | See a customer's contacts, opportunities and other linked records on one account. Find accounts with no contact email or no recent activity. |
| **Account executives and expansion teams** | Put subsidiaries under their parent company. See when a new lead belongs to an account you already have. |
| **Sales development** | Start from a list of accounts that shows what is missing from each one, and fill the gaps before outreach. |
| **Revenue and sales operations** | Work through duplicates in order, see which people and imports create poor accounts, check a file before it is imported, and schedule a report. |

## What it does

### Find and merge duplicates

The app finds accounts, contacts and leads that are probably the same, and gives the reasons: the same website domain, very similar names, a shared phone number and so on. You compare two or three records field by field, choose which value to keep or type a new one, and see how many linked records will move.

![Two versions of one account side by side, with a third column that shows the record after the merge](docs/images/merge.png)

Two similar accounts are not always duplicates. You can also put one under the other as parent and subsidiary, or mark the pair as separate. When the name and website domain match exactly, or the name, email and company for people, you can review and approve the merges together.

You can restore a merge from the change log while the removed record is in the Salesforce Recycle Bin, usually for 15 days.

### See which accounts need work

Each account gets a grade from A to F. The grade depends on whether the account has a website, industry, employee count, location, description, LinkedIn page and type, an active owner, a contact with an email, and recent activity or an open opportunity. Next to the grade, the app lists what is missing. An account without a valid company website cannot get a grade above D.

You can filter the list, save it for a spreadsheet, change the owner of many accounts at once, and delete accounts that have no linked records.

### Fill in missing company information

Research is optional. Claude looks for the empty fields on the company's website and in a web search, and can look for the parent company. Each value comes with its source and a quote from it, and nothing is saved until you approve it. Every run has a spending limit.

### Stop bad data at its source

People and sources shows how many accounts came from each person, import and value of the Account Source field, how good those accounts are, and how many are likely copies. You can then fix the import or talk to the person, instead of cleaning up the same records again.

![Accounts created and owned by each person, with the share that have a grade of D or F](docs/images/people.png)

Before you add new records, you can type a company or person, or open a CSV file, and compare it with the last scan. The app can save a file that has only the new rows.

### Keep it consistent

Formats finds different spellings of one country, state, phone number or industry, such as "USA" and "United States", and changes them to the one you choose. A separate command scans the org and writes a report, so you can run it on a schedule and see what is new.

## Try it with sample data

You need [Node.js](https://nodejs.org) 22.18 or later. You do not need a Salesforce account.

```bash
git clone https://github.com/Kevin-Boyle/Salesforce-data-cleanup.git
cd Salesforce-data-cleanup
npm install
npm run demo
```

The browser opens with an invented company. You can merge, restore, delete and research. Nothing leaves your computer, and the data is gone when you stop the app.

## Use it with an org

1. Install the [Salesforce CLI](https://developer.salesforce.com/tools/salesforcecli).
2. Sign in: `sf org login web --alias my-org`. For a sandbox, add `--instance-url https://test.salesforce.com`.
3. Start the app: `npm start -- --org my-org`
4. Open Setup and choose the fields that your org uses for LinkedIn pages and second email addresses. Then select **Scan now** on Home.

To get a report without the pages, run `npm run report -- --org my-org`. It scans the org, writes an HTML file to the `reports` folder in the folder for the data, and stops. Use `--report <folder>` for a different folder. The report has the pairs that are new since the last report, the grades, and the people and imports with poor accounts. It changes nothing in Salesforce. To run it on a schedule, start this command from cron, launchd or the Windows Task Scheduler. Select a time when you do not use the app, because the scan replaces the results that the pages show.

The app can only read until you turn on changes in Setup. This setting is separate for each org. The app has the same permissions in Salesforce as the user who signed in. To merge accounts, Salesforce requires permission to edit and delete them.

Research is optional and Anthropic bills it to your account. The app needs a Claude key, which you can give it in one of these ways:

- On a Mac, save the key in the Keychain: `security add-generic-password -U -s salesforce-data-cleanup -a anthropic -w`
- On Linux, save the key in the Secret Service: `secret-tool store --label="Salesforce data cleanup" service salesforce-data-cleanup account anthropic`
- On any system, sign in with `ant auth login` ([ant CLI](https://platform.claude.com/docs/en/cli-sdks-libraries/cli/quickstart)), or set `ANTHROPIC_API_KEY`.

The first two commands ask for the key. They have not been tested on a real Mac or Linux desktop. The app uses `ANTHROPIC_API_KEY` first, then the saved key, then the `ant` sign-in.

Then turn on research in Setup. Each run has a spending limit, which is $5 unless you change it. For each run, you can also ask for the parent company. The app saves a parent only if it is an account in your org.

## Where the data goes

- Scan results, decisions and the change log are in `~/.salesforce-data-cleanup`, in one file for each org. The app makes this folder and its data files readable only by your user account. If you use `--data` with a folder that already exists, the app does not change the permissions of the folder, but the data files are still readable only by you. The change log contains full copies of merged records, because restore needs them. The app removes these copies after 15 days, when Salesforce cannot restore the records. On the Change log page, you can save the list of changes as a file and clear the log. Delete the folder to remove all data.
- To check new records, the app keeps the names, emails, phone numbers and websites of the last scan in the same file. Report files contain names from Salesforce, and only your user account can read them. The app does not delete old reports.
- When a new version of the app changes the data file, it first saves a copy of the old file in the same folder. The name of the copy ends with `.version-` and a number. The app removes these copies after 15 days, and when you clear the change log.
- The app does not encrypt the data files. If your computer is lost, disk encryption such as FileVault or BitLocker protects them, so turn it on.
- The app does not put the Claude key in its data files.
- The app keeps no Salesforce password or token. It asks the Salesforce CLI for a token each time it starts.
- The web page is available only on this computer, and only through the address that the app prints.
- Research sends the account name, website domain, location and your list of industries to Claude. The check of a file does not send the file anywhere. Nothing else goes to a different service.

## How it works

| Part | Folder |
| --- | --- |
| Matching, grading and merge rules. No network and no storage | `src/rules` |
| Salesforce connection: REST for data, SOAP for merge and undelete | `src/salesforce` |
| Scan, merge, restore, research, storage and the local web server | `src/app` |
| Simulated Salesforce and Claude, and the sample data | `src/simulated` |
| Pages | `web/src` |

A scan reads the accounts, contacts and leads that are not converted in groups of 500, with 10 requests at the same time. Matching then runs on your computer.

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
- The list of exact matches shows 25 pairs at one time. A check can include up to 5,000 rows, and does not find records that are newer than the last scan.
- The app does not convert leads, because Salesforce cannot reverse a conversion.
- Formats knows the states of the United States, Canada and Australia, and phone numbers of the United States and Canada. It leaves numbers with an extension. If the org uses the state and country lists of Salesforce, the app does not change these fields.
- Salesforce does not record the name of an import. The app finds imports from the time and the user: 10 or more accounts, with one minute or less between them.
- Person accounts are not included.

## Tests

```bash
npm run check        # types
npm test             # rules, Salesforce connection, merge, restore, research, server, speed
npm run test:pages   # the pages in a browser. Needs Playwright and `npm run build`
node scripts/preview.ts <folder>   # a preview of the pages with recorded sample answers
```

The speed test scans 13,000 accounts and 39,000 contacts from the simulated Salesforce.
