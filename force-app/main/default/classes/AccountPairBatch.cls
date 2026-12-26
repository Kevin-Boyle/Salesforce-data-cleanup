/**
 * Scan step 2. Compares accounts that share a matching value.
 */
public with sharing class AccountPairBatch implements Database.Batchable<SObject> {
    public static final Integer STEP_SIZE = 50;
    /** A value that more accounts share is too common to show a duplicate. */
    @TestVisible
    private static Integer maxShared = 100;

    private final DateTime changedAfter;
    private final DateTime contactsChangedSince;

    public AccountPairBatch(DateTime changedAfter, DateTime contactsChangedSince) {
        this.changedAfter = changedAfter;
        this.contactsChangedSince = contactsChangedSince;
    }

    public Database.QueryLocator start(Database.BatchableContext context) {
        return Database.getQueryLocator(
            [SELECT Id FROM Account_Profile__c WHERE Matching_Values_Changed__c >= :changedAfter WITH USER_MODE]
        );
    }

    public void execute(Database.BatchableContext context, List<Account_Profile__c> scope) {
        compareProfiles(new Map<Id, Account_Profile__c>(scope).keySet());
    }

    public void finish(Database.BatchableContext context) {
        Database.executeBatch(new ContactPairBatch(contactsChangedSince), ContactPairBatch.STEP_SIZE);
    }

    private static void compareProfiles(Set<Id> profileIds) {
        List<Account_Profile__c> profiles = [
            SELECT
                Id, Account__c, Account__r.Name, Account__r.Website, Account__r.BillingCity,
                Account__r.BillingCountry, Clean_Name__c, First_Word__c, Initials__c, Domain__c, Main_Word__c,
                LinkedIn_Key__c, Phone_Key__c, Contact_Domains__c
            FROM Account_Profile__c
            WHERE Id IN :profileIds AND Account__c != NULL
            WITH USER_MODE
        ];
        Set<String> domains = usable('Domain__c', values(profiles, 'Domain__c'));
        Set<String> mainWords = usable('Main_Word__c', values(profiles, 'Main_Word__c'));
        Set<String> firstWords = usable('First_Word__c', values(profiles, 'First_Word__c'));
        Set<String> linkedIn = usable('LinkedIn_Key__c', values(profiles, 'LinkedIn_Key__c'));
        Set<String> phones = usable('Phone_Key__c', values(profiles, 'Phone_Key__c'));
        // An account named IBM must also find accounts with the initials IBM, and the opposite.
        Set<String> names = values(profiles, 'Clean_Name__c');
        Set<String> initials = values(profiles, 'Initials__c');

        List<Account_Profile__c> others = [
            SELECT
                Id, Account__c, Account__r.Name, Account__r.Website, Account__r.BillingCity,
                Account__r.BillingCountry, Clean_Name__c, First_Word__c, Initials__c, Domain__c, Main_Word__c,
                LinkedIn_Key__c, Phone_Key__c, Contact_Domains__c
            FROM Account_Profile__c
            WHERE
                Account__c != NULL
                AND (Domain__c IN :domains
                OR Main_Word__c IN :mainWords
                OR First_Word__c IN :firstWords
                OR LinkedIn_Key__c IN :linkedIn
                OR Phone_Key__c IN :phones
                OR Initials__c IN :names
                OR Clean_Name__c IN :initials)
            WITH USER_MODE
        ];

        Map<Id, AccountMatcher.Candidate> candidates = new Map<Id, AccountMatcher.Candidate>();
        Map<String, List<Account_Profile__c>> byValue = new Map<String, List<Account_Profile__c>>();
        for (Account_Profile__c other : others) {
            for (String key : keysOf(other)) {
                if (!byValue.containsKey(key)) {
                    byValue.put(key, new List<Account_Profile__c>());
                }
                byValue.get(key).add(other);
            }
        }

        List<PairStore.Found> found = new List<PairStore.Found>();
        Set<String> compared = new Set<String>();
        Set<Id> accountIds = new Set<Id>();
        for (Account_Profile__c profile : profiles) {
            accountIds.add(profile.Account__c);
            for (String key : searchKeysOf(profile)) {
                List<Account_Profile__c> matches = byValue.get(key);
                if (matches == null) {
                    continue;
                }
                for (Account_Profile__c other : matches) {
                    if (other.Account__c == profile.Account__c) {
                        continue;
                    }
                    if (!compared.add(PairStore.key(profile.Account__c, other.Account__c))) {
                        continue;
                    }
                    MatchResult result = AccountMatcher.compare(
                        candidateOf(profile, candidates),
                        candidateOf(other, candidates)
                    );
                    if (result.score >= MatchResult.POSSIBLE_SCORE) {
                        found.add(new PairStore.Found(profile.Account__c, other.Account__c, result));
                    }
                }
            }
        }
        PairStore.save('Account', accountIds, found);
    }

    private static List<String> keysOf(Account_Profile__c profile) {
        List<String> keys = new List<String>();
        addKey(keys, 'd', profile.Domain__c);
        addKey(keys, 'm', profile.Main_Word__c);
        addKey(keys, 'w', profile.First_Word__c);
        addKey(keys, 'l', profile.LinkedIn_Key__c);
        addKey(keys, 'p', profile.Phone_Key__c);
        addKey(keys, 'i', profile.Initials__c);
        addKey(keys, 'n', profile.Clean_Name__c);
        return keys;
    }

    private static List<String> searchKeysOf(Account_Profile__c profile) {
        List<String> keys = new List<String>();
        addKey(keys, 'd', profile.Domain__c);
        addKey(keys, 'm', profile.Main_Word__c);
        addKey(keys, 'w', profile.First_Word__c);
        addKey(keys, 'l', profile.LinkedIn_Key__c);
        addKey(keys, 'p', profile.Phone_Key__c);
        addKey(keys, 'i', profile.Clean_Name__c);
        addKey(keys, 'n', profile.Initials__c);
        return keys;
    }

    private static void addKey(List<String> keys, String prefix, String value) {
        if (!String.isBlank(value)) {
            keys.add(prefix + ':' + value.toLowerCase());
        }
    }

    private static AccountMatcher.Candidate candidateOf(
        Account_Profile__c profile,
        Map<Id, AccountMatcher.Candidate> candidates
    ) {
        AccountMatcher.Candidate result = candidates.get(profile.Id);
        if (result == null) {
            result = new AccountMatcher.Candidate(profile.Account__r.Name, profile.Account__r.Website);
            result.phone = profile.Phone_Key__c;
            result.linkedIn = profile.LinkedIn_Key__c;
            result.city = profile.Account__r.BillingCity;
            result.country = profile.Account__r.BillingCountry;
            if (!String.isBlank(profile.Contact_Domains__c)) {
                result.contactDomains.addAll(profile.Contact_Domains__c.split(' '));
            }
            candidates.put(profile.Id, result);
        }
        return result;
    }

    private static Set<String> values(List<Account_Profile__c> profiles, String fieldName) {
        Set<String> result = new Set<String>();
        for (Account_Profile__c profile : profiles) {
            String value = (String) profile.get(fieldName);
            if (!String.isBlank(value)) {
                result.add(value);
            }
        }
        return result;
    }

    /** Returns the values that at least two accounts, but not too many accounts, share. */
    private static Set<String> usable(String fieldName, Set<String> values) {
        Set<String> result = new Set<String>();
        if (values.isEmpty()) {
            return result;
        }
        // The field name is a constant from this class, not user input.
        for (AggregateResult row : Database.queryWithBinds(
            'SELECT ' + fieldName + ' sharedValue, COUNT(Id) total FROM Account_Profile__c WHERE ' + fieldName +
            ' IN :values GROUP BY ' + fieldName + ' HAVING COUNT(Id) > 1 AND COUNT(Id) <= ' + maxShared,
            new Map<String, Object>{ 'values' => values },
            AccessLevel.USER_MODE
        )) {
            result.add((String) row.get('sharedValue'));
        }
        return result;
    }
}
