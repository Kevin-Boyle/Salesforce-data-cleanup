/**
 * Scan step 3. Compares contacts by email in the org, and by name in each account.
 */
public with sharing class ContactPairBatch implements Database.Batchable<SObject> {
    public static final Integer STEP_SIZE = 100;
    private static final Integer MAX_OTHERS = 20000;

    private final DateTime changedSince;
    private final String linkedInField;
    private final String emailField;

    public ContactPairBatch(DateTime changedSince) {
        Cleanup_Settings__c settings = CleanupAccess.settings();
        this.changedSince = changedSince;
        this.linkedInField = CleanupAccess.readableField(Contact.SObjectType, settings.Contact_LinkedIn_Field__c);
        this.emailField = CleanupAccess.readableField(Contact.SObjectType, settings.Alternate_Email_Field__c);
    }

    public Database.QueryLocator start(Database.BatchableContext context) {
        String query = selectText();
        if (changedSince != null) {
            query += ' WHERE SystemModstamp >= ' + changedSince.formatGmt('yyyy-MM-dd\'T\'HH:mm:ss\'Z\'');
        }
        return Database.getQueryLocator(query, AccessLevel.USER_MODE);
    }

    private String selectText() {
        return 'SELECT Id, FirstName, LastName, AccountId, Title, Phone, MobilePhone, Email' +
            (linkedInField == null ? '' : ', ' + linkedInField) +
            (emailField == null ? '' : ', ' + emailField) +
            ' FROM Contact';
    }

    public void execute(Database.BatchableContext context, List<Contact> contacts) {
        Set<Id> accountIds = new Set<Id>();
        Set<String> names = new Set<String>();
        Set<String> emails = new Set<String>();
        for (Contact item : contacts) {
            if (item.AccountId != null) {
                accountIds.add(item.AccountId);
                names.add(item.LastName);
                if (!String.isBlank(item.FirstName)) {
                    names.add(item.FirstName);
                }
            }
            for (String email : emailsOf(item)) {
                if (!ContactMatcher.isSharedMailbox(email.trim().toLowerCase())) {
                    emails.add(email.trim());
                }
            }
        }
        String query = selectText() +
            ' WHERE (AccountId IN :accountIds AND LastName IN :names) OR Email IN :emails' +
            (emailField == null ? '' : ' OR ' + emailField + ' IN :emails') +
            ' LIMIT ' + MAX_OTHERS;
        List<Contact> others = Database.queryWithBinds(
            query,
            new Map<String, Object>{ 'accountIds' => accountIds, 'names' => names, 'emails' => emails },
            AccessLevel.USER_MODE
        );
        compareContacts(contacts, others);
    }

    public void finish(Database.BatchableContext context) {
    }

    private void compareContacts(List<Contact> contacts, List<Contact> others) {
        Map<String, List<Contact>> byValue = new Map<String, List<Contact>>();
        for (Contact other : others) {
            for (String key : keysOf(other, false)) {
                if (!byValue.containsKey(key)) {
                    byValue.put(key, new List<Contact>());
                }
                byValue.get(key).add(other);
            }
        }
        Map<Id, ContactMatcher.Candidate> candidates = new Map<Id, ContactMatcher.Candidate>();
        Set<String> compared = new Set<String>();
        List<PairStore.Found> found = new List<PairStore.Found>();
        for (Contact item : contacts) {
            for (String key : keysOf(item, true)) {
                if (!byValue.containsKey(key)) {
                    continue;
                }
                for (Contact other : byValue.get(key)) {
                    if (other.Id == item.Id || !compared.add(PairStore.key(item.Id, other.Id))) {
                        continue;
                    }
                    MatchResult result = ContactMatcher.compare(
                        candidateOf(item, candidates),
                        candidateOf(other, candidates)
                    );
                    if (result.score >= MatchResult.POSSIBLE_SCORE) {
                        found.add(new PairStore.Found(item.Id, other.Id, result));
                    }
                }
            }
        }
        PairStore.save('Contact', new Map<Id, Contact>(contacts).keySet(), found);
    }

    /** @param isSearch also looks for contacts whose last name is this contact's first name */
    private List<String> keysOf(Contact item, Boolean isSearch) {
        List<String> keys = new List<String>();
        for (String email : emailsOf(item)) {
            keys.add('e:' + email.trim().toLowerCase());
        }
        if (item.AccountId != null) {
            keys.add('n:' + item.AccountId + ContactMatcher.nameKey(item.LastName));
            if (isSearch && !String.isBlank(item.FirstName)) {
                keys.add('n:' + item.AccountId + ContactMatcher.nameKey(item.FirstName));
            }
        }
        return keys;
    }

    private List<String> emailsOf(Contact item) {
        List<String> result = new List<String>();
        if (!String.isBlank(item.Email)) {
            result.add(item.Email);
        }
        if (emailField != null && !String.isBlank((String) item.get(emailField))) {
            result.add((String) item.get(emailField));
        }
        return result;
    }

    private ContactMatcher.Candidate candidateOf(Contact item, Map<Id, ContactMatcher.Candidate> candidates) {
        ContactMatcher.Candidate result = candidates.get(item.Id);
        if (result == null) {
            result = new ContactMatcher.Candidate(item.FirstName, item.LastName, item.AccountId);
            result.title = item.Title;
            result.phone = AccountMatcher.phoneKey(String.isBlank(item.Phone) ? item.MobilePhone : item.Phone);
            for (String email : emailsOf(item)) {
                result.addEmail(email);
            }
            if (linkedInField != null && !String.isBlank((String) item.get(linkedInField))) {
                String link = ((String) item.get(linkedInField)).trim().toLowerCase();
                result.linkedIn = link.contains('/in/')
                    ? link.substringAfter('/in/').replaceFirst('[/?#].*$', '')
                    : null;
            }
            candidates.put(item.Id, result);
        }
        return result;
    }
}
