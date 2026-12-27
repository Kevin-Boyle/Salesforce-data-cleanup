# What a real Salesforce org must confirm

The tests use a simulated Salesforce. It was written from the Salesforce documentation. If that documentation was read incorrectly, the tests have the same mistake. Do these checks in a sandbox or a Developer Edition org before you use the app on real data.

## Connection

- [ ] The Salesforce CLI gives the app a token, with the current CLI version and in an org that uses single sign-on.
- [ ] The app gets a new token when the first one expires.
- [ ] Some orgs block the Salesforce CLI. An administrator must then allow it, or the app needs its own sign-in.

## Merge

- [ ] The merge moves the records of custom objects that look up to the account or contact.
- [ ] The merge accepts the values for the surviving record, including picklists, dates, currency and lookups.
- [ ] An org with duplicate rules, validation rules, triggers or flows: the app shows the reason when one of them stops a merge.
- [ ] A contact that is related to both accounts: the app removes the repeated relationship before the merge, and Salesforce accepts this.
- [ ] Records that look up to the account through a required or locked field.
- [ ] State and country picklists, record types and more than one currency.
- [ ] A merge with several thousand linked records finishes in time.
- [ ] A person can change a record between the last check and the merge. The time is short, but the app cannot remove it.

## Restore

- [ ] Undelete brings back a merged account and a merged contact.
- [ ] The app moves the linked records back to the restored record. Files, and some other types, stay on the surviving record. The app shows a note for each.
- [ ] A restore after someone changed the surviving record keeps that later change.

## Counts and deletion

- [ ] The app can count every type of linked record. If Salesforce does not permit a count for a type, the app refuses to delete the account. Too many such types would block all deletions.

## Scan

- [ ] The time and the number of API requests for a full org. The simulated scan of 13,000 accounts and 39,000 contacts used 149 requests and 7 seconds, with an invented delay of 50 ms for each request.
- [ ] An org with field-level security that hides some fields from the user.

## Quality of the results

- [ ] The points for matching. They are a judgment and are not measured against pairs that a person labelled. Label about 200 real pairs, then adjust the points.
- [ ] The weights for the grades. They are also a judgment.

## Research

- [ ] The accuracy of the values from Claude, for real companies.
- [ ] The cost for each account. The app calculates it from list prices, and stops at the spending limit.
