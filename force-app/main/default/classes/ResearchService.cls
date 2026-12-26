/**
 * Starts and stops research runs, and calculates the cost before a run.
 */
public with sharing class ResearchService {
    public static final Integer MAX_ACCOUNTS = 50;
    // Estimates in USD for one request. Real requests can cost less or more.
    public static final Decimal WEBSITE_ESTIMATE = 0.005;
    public static final Decimal SEARCH_ESTIMATE = 0.015;
    private static final Decimal DEFAULT_LIMIT = 5;

    public class ResearchException extends Exception {
    }

    public class Plan {
        @AuraEnabled
        public List<String> accountIds = new List<String>();
        @AuraEnabled
        public Decimal estimate = 0;
        @AuraEnabled
        public Decimal highestLimit;
        /** The accounts that this run leaves out, and why. */
        @AuraEnabled
        public List<String> notes = new List<String>();
    }

    public static Decimal highestLimit() {
        Decimal saved = CleanupAccess.settings().Research_Limit__c;
        return saved == null ? DEFAULT_LIMIT : saved;
    }

    public static Plan plan(List<Id> accountIds) {
        requireResearch();
        if (accountIds == null || accountIds.isEmpty() || accountIds.size() > MAX_ACCOUNTS) {
            throw new ResearchException('Select from 1 to ' + MAX_ACCOUNTS + ' accounts.');
        }
        Plan result = new Plan();
        result.highestLimit = highestLimit();
        Map<String, String> available = ResearchFields.available();
        Set<String> duplicates = likelyDuplicates(accountIds);
        Set<Id> active = activeAccounts(accountIds);
        for (Account item : readAccounts(accountIds, available)) {
            if (active.contains(item.Id)) {
                result.notes.add(item.Name + ' is already in a research run.');
            } else if (duplicates.contains(item.Id)) {
                result.notes.add(item.Name + ' has a likely duplicate. Merge it first.');
            } else if (ResearchFields.missing(item, available).isEmpty()) {
                result.notes.add(item.Name + ' has no empty fields for research to fill.');
            } else {
                result.accountIds.add(item.Id);
                result.estimate += WEBSITE_ESTIMATE + SEARCH_ESTIMATE;
            }
        }
        return result;
    }

    public static Id start(List<Id> accountIds, Decimal spendingLimit) {
        Plan plan = plan(accountIds);
        if (plan.accountIds.isEmpty()) {
            throw new ResearchException('No account in this selection needs research.');
        }
        if (spendingLimit == null || spendingLimit <= 0 || spendingLimit > plan.highestLimit) {
            throw new ResearchException('Enter a limit of more than 0 and not more than ' + plan.highestLimit + ' USD.');
        }
        Research_Run__c run = new Research_Run__c(
            Status__c = 'Running',
            Account_Count__c = plan.accountIds.size(),
            Limit__c = spendingLimit,
            Cost__c = 0
        );
        insert as user run;
        List<Account_Research__c> items = new List<Account_Research__c>();
        for (String accountId : plan.accountIds) {
            items.add(new Account_Research__c(Account__c = accountId, Run__c = run.Id, Status__c = 'Waiting'));
        }
        insert as user items;
        System.enqueueJob(new ResearchJob(run.Id));
        return run.Id;
    }

    public static void stop(Id runId) {
        CleanupAccess.requireReviewer();
        Research_Run__c run = [SELECT Status__c FROM Research_Run__c WHERE Id = :runId WITH USER_MODE FOR UPDATE];
        if (run.Status__c == 'Running') {
            finish(run, 'Stopped', 'A person stopped this run.');
        }
    }

    /** Ends a run. The accounts that are not complete keep the values found before this. */
    public static void finish(Research_Run__c run, String status, String message) {
        run.Status__c = status;
        run.Message__c = message == null ? null : message.left(255);
        update as user run;
        List<Account_Research__c> open = [
            SELECT Id, (SELECT Id FROM Research_Values__r WHERE Status__c = 'Open' LIMIT 1)
            FROM Account_Research__c
            WHERE Run__c = :run.Id AND Status__c IN ('Waiting', 'Search')
            WITH USER_MODE
        ];
        for (Account_Research__c item : open) {
            Boolean hasValues = !item.Research_Values__r.isEmpty();
            item.Status__c = hasValues ? 'Review' : 'Failed';
            item.Message__c = 'The run ended before the research of this account was complete.';
        }
        update as user open;
    }

    public static List<Account> readAccounts(List<Id> accountIds, Map<String, String> fields) {
        Set<String> names = new Set<String>{
            'Id', 'Name', 'Website', 'BillingCity', 'BillingState', 'BillingCountry'
        };
        names.addAll(fields.values());
        if (UserInfo.isMultiCurrencyOrganization()) {
            names.add('CurrencyIsoCode');
        }
        return (List<Account>) Database.queryWithBinds(
            'SELECT ' + String.join(new List<String>(names), ', ') + ' FROM Account WHERE Id IN :accountIds ORDER BY Name',
            new Map<String, Object>{ 'accountIds' => accountIds },
            AccessLevel.USER_MODE
        );
    }

    private static void requireResearch() {
        CleanupAccess.requireReviewer();
        if (CleanupAccess.settings().Research_Enabled__c != true) {
            throw new CleanupAccess.AccessException('Research is turned off. An administrator can turn it on in Setup.');
        }
    }

    private static Set<Id> activeAccounts(List<Id> accountIds) {
        Set<Id> result = new Set<Id>();
        for (Account_Research__c item : [
            SELECT Account__c
            FROM Account_Research__c
            WHERE Account__c IN :accountIds AND Status__c IN ('Waiting', 'Search')
            WITH USER_MODE
        ]) {
            result.add(item.Account__c);
        }
        return result;
    }

    private static Set<String> likelyDuplicates(List<Id> accountIds) {
        Set<String> result = new Set<String>();
        List<String> ids = accountIds;
        for (Duplicate_Pair__c pair : [
            SELECT Record_A__c, Record_B__c
            FROM Duplicate_Pair__c
            WHERE Status__c = 'Open' AND Strength__c = 'Likely' AND (Record_A__c IN :ids OR Record_B__c IN :ids)
            WITH USER_MODE
        ]) {
            result.add(pair.Record_A__c);
            result.add(pair.Record_B__c);
        }
        return result;
    }
}
