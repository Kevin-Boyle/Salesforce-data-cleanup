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

- [ ] The merge of two leads, and the values and linked records after it.
- [ ] Many merges one after the other from the list of exact matches: the time, and the number of API requests.

## Restore

- [ ] Undelete brings back a merged account, a merged contact and a merged lead.
- [ ] The app moves the linked records back to the restored record. Files, and some other types, stay on the surviving record. The app shows a note for each.
- [ ] A restore after someone changed the surviving record keeps that later change.

## Counts and deletion

- [ ] The app can count every type of linked record. If Salesforce does not permit a count for a type, the app refuses to delete the account. Too many such types would block all deletions.

## Scan

- [ ] The time and the number of API requests for a full org. The simulated scan of 13,000 accounts and 39,000 contacts used 149 requests and 7 seconds, with an invented delay of 50 ms for each request.
- [ ] An org with field-level security that hides some fields from the user.

- [ ] An org with many leads: the time to read and compare them.
- [ ] Integrations that create accounts slowly. The app finds an import only if there is one minute or less between two accounts.

## Formats

- [ ] An org with validation rules, triggers or flows on addresses and phone numbers: the app shows the reason for each record that Salesforce refuses.
- [ ] An org with the state and country lists turned on: the app shows no country or state on the Formats page.

## Quality of the results

- [ ] The rules for exact matches: label some of these pairs before you approve many together.
- [ ] The points for matching. They are a judgment and are not measured against pairs that a person labelled. Label about 200 real pairs, then adjust the points.
- [ ] The weights for the grades. They are also a judgment.

## Research

- [ ] The accuracy of the values from Claude, for real companies.
- [ ] The parent company: Claude does not name an investor or a partner as the parent.
- [ ] The cost for each account. The app calculates it from list prices, and stops at the spending limit.
