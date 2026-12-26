# Salesforce data cleanup

A Salesforce app that finds duplicate accounts and contacts, merges them or puts one account under another, and grades account data. It is one managed package for the AppExchange. All code and data stay in the customer's org.

## Status

The code compiles against the Salesforce standard library in a local checker. It has not run in a Salesforce org yet. The Apex tests for merge, restore and scans need an org.

## Parts

| Part | Where |
| --- | --- |
| Matching and grading rules, with no Salesforce calls | `AccountMatcher`, `ContactMatcher`, `NameRules`, `DomainRules`, `ValueRules`, `AccountGrader` |
| Scans | `AccountProfileBatch`, then `AccountPairBatch`, then `ContactPairBatch`. `CleanupSchedule` starts them each night |
| Merge and restore | `MergeService`, `RestoreService`, `SnapshotStore` |
| Parent accounts, owner changes, deletion | `HierarchyService`, `AccountActions`, `LinkCheck` |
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
5. To permit merges, turn on Changes Enabled in Setup, Custom Settings, Cleanup Settings.
