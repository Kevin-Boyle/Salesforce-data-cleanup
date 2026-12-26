# Salesforce data cleanup

A Salesforce app that finds duplicate accounts and contacts, merges them or puts one account under another, grades account data, and finds values for empty account fields on the web. It is one managed package for the AppExchange. Data stays in the customer's org, except that research sends company names, website domains and locations to the Claude API.

## Status

The code compiles against the Salesforce standard library in a local checker. It has not run in a Salesforce org yet. The Apex tests for merge, restore, scans, research and setup need an org. Research has not sent a real request to Claude.

## Parts

| Part | Where |
| --- | --- |
| Matching and grading rules, with no Salesforce calls | `AccountMatcher`, `ContactMatcher`, `NameRules`, `DomainRules`, `ValueRules`, `AccountGrader` |
| Scans | `AccountProfileBatch`, then `AccountPairBatch`, then `ContactPairBatch`. `CleanupSchedule` starts them each night |
| Merge and restore | `MergeService`, `RestoreService`, `SnapshotStore` |
| Parent accounts, owner changes, deletion | `HierarchyService`, `AccountActions`, `LinkCheck` |
| Research | `ResearchService` starts a run. `ResearchJob` does one request at a time. `ResearchClient` sends it, `ResearchReply` and `ResearchRules` check the answer, and `ResearchReview` saves approved values |
| Settings | `SetupController` |
| Pages | `force-app/main/default/lwc`. `mergeModel` holds the merge choices and has no Salesforce calls |

Customer records change only in user mode, so the app cannot do more than the user can. `AppStore` and `LinkCheck` use system mode. The comment at the top of each file gives the reason.

## Commands

| Command | What it does |
| --- | --- |
| `npm run check` | Compiles all Apex and objects locally. Needs Java and Maven |
| `npm test` | Runs the rule tests and the page tests |
| `npm run preview` | Builds the pages with invented data. Then open `preview/index.html` |

## First run in an org

1. Deploy `force-app`.
2. Give yourself the Data Cleanup Administrator permission set.
3. Run all Apex tests.
4. Open Data Cleanup and select Scan now. A scan does not change accounts or contacts.
5. To permit merges, open the Setup page of the app and turn on changes.
6. To use research, follow the steps on the Setup page to enter a Claude API key, then turn on research.

## How research checks a value

1. Research reads only fields that have no usable value. If the website is missing, the app first uses the email domains of the contacts.
2. The first request opens the company website. A second request does one web search for the fields that are still empty.
3. The app keeps a value only if Claude opened or found the source page in that request. If the app has the page text, the quote must be in it.
4. A person approves each value. The save stops if the field changed after the page opened. The change log can put the old values back.

The prices for the cost calculation are constants in `ResearchReply`. Change them if Anthropic changes its prices.
