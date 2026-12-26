/**
 * Scan step 1. Saves the matching values and the grade of each account.
 */
public with sharing class AccountProfileBatch implements Database.Batchable<SObject> {
    public static final Integer STEP_SIZE = 200;
    private static final Integer DEFAULT_ACTIVE_DAYS = 180;

    private final DateTime changedSince;
    private final DateTime startedAt;
    private final String linkedInField;
    private final Integer activeDays;

    /** @param changedSince reads only accounts changed after this time. Use null to read all accounts. */
    public AccountProfileBatch(DateTime changedSince) {
        Cleanup_Settings__c settings = CleanupAccess.settings();
        this.changedSince = changedSince;
        this.startedAt = System.now();
        this.linkedInField = CleanupAccess.readableField(Account.SObjectType, settings.Account_LinkedIn_Field__c);
        this.activeDays = settings.Active_Days__c == null ? DEFAULT_ACTIVE_DAYS : settings.Active_Days__c.intValue();
    }

    public Database.QueryLocator start(Database.BatchableContext context) {
        String query =
            'SELECT Id, Name, Website, Phone, Industry, NumberOfEmployees, BillingCity, BillingCountry, ' +
            'Description, Type, Owner.IsActive, LastActivityDate' +
            (linkedInField == null ? '' : ', ' + linkedInField) +
            ' FROM Account';
        List<String> filters = new List<String>();
        if (changedSince != null) {
            filters.add('SystemModstamp >= ' + changedSince.formatGmt('yyyy-MM-dd\'T\'HH:mm:ss\'Z\''));
        }
        // This field exists only in orgs that use person accounts.
        if (Account.SObjectType.getDescribe().fields.getMap().containsKey('IsPersonAccount')) {
            filters.add('IsPersonAccount = false');
        }
        if (!filters.isEmpty()) {
            query += ' WHERE ' + String.join(filters, ' AND ');
        }
        return Database.getQueryLocator(query, AccessLevel.USER_MODE);
    }

    public void execute(Database.BatchableContext context, List<Account> accounts) {
        saveProfiles(accounts);
    }

    public void finish(Database.BatchableContext context) {
        Database.executeBatch(new AccountPairBatch(startedAt, changedSince), AccountPairBatch.STEP_SIZE);
    }

    private class Related {
        Integer contacts = 0;
        Integer contactsWithEmail = 0;
        Integer opportunities = 0;
        Boolean hasOpenOpportunity = false;
        Set<String> domains = new Set<String>();
    }

    private void saveProfiles(List<Account> accounts) {
        Map<Id, Related> relatedById = readRelated(new Map<Id, Account>(accounts).keySet());
        Set<String> accountIds = new Set<String>();
        for (Account item : accounts) {
            accountIds.add(String.valueOf(item.Id));
        }
        Map<String, Account_Profile__c> existing = new Map<String, Account_Profile__c>();
        for (Account_Profile__c profile : [
            SELECT
                Id, Account_Id__c, Clean_Name__c, Domain__c, Main_Word__c, LinkedIn_Key__c, Phone_Key__c,
                Contact_Domains__c, First_Grade__c
            FROM Account_Profile__c
            WHERE Account_Id__c IN :accountIds
            WITH USER_MODE
        ]) {
            existing.put(profile.Account_Id__c, profile);
        }

        List<Account_Profile__c> profiles = new List<Account_Profile__c>();
        for (Account item : accounts) {
            profiles.add(toProfile(item, relatedById.get(item.Id), existing.get(String.valueOf(item.Id))));
        }
        upsert as user profiles;
    }

    private static Map<Id, Related> readRelated(Set<Id> accountIds) {
        Map<Id, Related> result = new Map<Id, Related>();
        for (Id accountId : accountIds) {
            result.put(accountId, new Related());
        }
        for (Contact item : [SELECT AccountId, Email FROM Contact WHERE AccountId IN :accountIds WITH USER_MODE]) {
            Related value = result.get(item.AccountId);
            value.contacts++;
            if (ValueRules.isEmail(item.Email)) {
                value.contactsWithEmail++;
                String domain = DomainRules.emailDomain(item.Email);
                if (domain != null && value.domains.size() < 5) {
                    value.domains.add(domain);
                }
            }
        }
        for (AggregateResult row : [
            SELECT AccountId parentId, IsClosed closed, COUNT(Id) total
            FROM Opportunity
            WHERE AccountId IN :accountIds
            WITH USER_MODE
            GROUP BY AccountId, IsClosed
        ]) {
            Related value = result.get((Id) row.get('parentId'));
            value.opportunities += (Integer) row.get('total');
            if (row.get('closed') == false) {
                value.hasOpenOpportunity = true;
            }
        }
        return result;
    }

    private Account_Profile__c toProfile(Account item, Related related, Account_Profile__c before) {
        AccountMatcher.Candidate candidate = new AccountMatcher.Candidate(item.Name, item.Website);
        String linkedIn = linkedInField == null ? null : (String) item.get(linkedInField);
        AccountGrader.Grade grade = AccountGrader.grade(toInput(item, related, linkedIn));
        List<String> domains = new List<String>(related.domains);
        domains.sort();
        Account_Profile__c profile = new Account_Profile__c(
            Account__c = item.Id,
            Account_Id__c = item.Id,
            Clean_Name__c = candidate.cleanName.left(255),
            First_Word__c = NameRules.firstWord(candidate.cleanName),
            Initials__c = candidate.initials,
            Domain__c = candidate.domain,
            Main_Word__c = candidate.mainWord,
            LinkedIn_Key__c = AccountMatcher.linkedInKey(linkedIn)?.left(255),
            Phone_Key__c = AccountMatcher.phoneKey(item.Phone),
            Contact_Domains__c = String.join(domains, ' ').left(255),
            Contact_Count__c = related.contacts,
            Opportunity_Count__c = related.opportunities,
            Score__c = grade.total(),
            Detail_Points__c = grade.detailPoints,
            Related_Points__c = grade.relatedPoints,
            Grade__c = grade.letter,
            Missing_Items__c = String.join(grade.missing, ', ').left(255),
            Last_Scanned__c = startedAt
        );
        if (before == null) {
            profile.First_Grade__c = grade.letter;
        } else {
            profile.Id = before.Id;
        }
        if (before == null || matchingValues(before) != matchingValues(profile)) {
            profile.Matching_Values_Changed__c = System.now();
        }
        return profile;
    }

    private static String matchingValues(Account_Profile__c profile) {
        return JSON.serialize(
            new List<String>{
                blankToNull(profile.Clean_Name__c),
                blankToNull(profile.Domain__c),
                blankToNull(profile.LinkedIn_Key__c),
                blankToNull(profile.Phone_Key__c),
                blankToNull(profile.Contact_Domains__c)
            }
        );
    }

    private static String blankToNull(String value) {
        return String.isBlank(value) ? null : value;
    }

    private AccountGrader.Input toInput(Account item, Related related, String linkedIn) {
        AccountGrader.Input input = new AccountGrader.Input();
        input.website = item.Website;
        input.industry = item.Industry;
        input.employees = item.NumberOfEmployees;
        input.city = item.BillingCity;
        input.country = item.BillingCountry;
        input.description = item.Description;
        input.linkedIn = linkedIn;
        input.type = item.Type;
        input.ownerIsActive = item.Owner.IsActive;
        input.contactsWithEmail = related.contactsWithEmail;
        input.hasOpenOpportunity = related.hasOpenOpportunity;
        input.hasRecentActivity =
            item.LastActivityDate != null &&
            item.LastActivityDate >= System.today().addDays(-activeDays);
        return input;
    }
}
