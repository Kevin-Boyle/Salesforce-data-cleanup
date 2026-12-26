/**
 * Gives the Accounts page and the People page their data.
 */
public with sharing class AccountsController {
    private static final Integer PAGE_SIZE = 50;
    private static final Integer MAX_PEOPLE = 200;
    // The page sends a key. Only the text in this map goes into the query.
    private static final Map<String, String> SORT_ORDERS = new Map<String, String>{
        'worst' => 'Score__c ASC, Account__r.Name ASC',
        'best' => 'Score__c DESC, Account__r.Name ASC',
        'name' => 'Account__r.Name ASC',
        'newest' => 'Account__r.CreatedDate DESC'
    };

    public class Filters {
        @AuraEnabled
        public String grade { get; set; }
        @AuraEnabled
        public String search { get; set; }
        @AuraEnabled
        public String ownerId { get; set; }
        @AuraEnabled
        public String creatorId { get; set; }
        /** Shows only accounts created in this number of days. */
        @AuraEnabled
        public Integer createdDays { get; set; }
        /** Shows only accounts whose owner is not an active user. */
        @AuraEnabled
        public Boolean inactiveOwner { get; set; }
        @AuraEnabled
        public String sortBy { get; set; }
        @AuraEnabled
        public Integer pageNumber { get; set; }
    }

    public class AccountRow {
        @AuraEnabled
        public String id;
        @AuraEnabled
        public String name;
        @AuraEnabled
        public String website;
        @AuraEnabled
        public String grade;
        @AuraEnabled
        public Integer score;
        @AuraEnabled
        public String missing;
        @AuraEnabled
        public String owner;
        @AuraEnabled
        public Boolean ownerIsActive;
        @AuraEnabled
        public String creator;
        @AuraEnabled
        public DateTime created;
        @AuraEnabled
        public Integer contacts;
        @AuraEnabled
        public Integer opportunities;
    }

    public class AccountPage {
        @AuraEnabled
        public List<AccountRow> rows = new List<AccountRow>();
        @AuraEnabled
        public Integer total;
    }

    public class Person {
        @AuraEnabled
        public String id;
        @AuraEnabled
        public String name;
        /** Accounts that this person created in the period. */
        @AuraEnabled
        public Integer created = 0;
        /** Of these, how many have a D or F now. */
        @AuraEnabled
        public Integer createdPoor = 0;
        @AuraEnabled
        public Decimal averageScore;
        /** Changes that this person made with the app in the period. */
        @AuraEnabled
        public Integer cleaned = 0;
    }

    @AuraEnabled
    public static AccountPage getAccounts(Filters filters) {
        try {
            Map<String, Object> binds = new Map<String, Object>();
            List<String> parts = new List<String>{ 'Account__c != NULL' };
            if (!String.isBlank(filters.grade)) {
                parts.add('Grade__c = :grade');
                binds.put('grade', filters.grade);
            }
            if (!String.isBlank(filters.search)) {
                parts.add('(Account__r.Name LIKE :search OR Domain__c LIKE :search)');
                binds.put('search', '%' + escapeLike(filters.search.trim()) + '%');
            }
            if (!String.isBlank(filters.ownerId)) {
                parts.add('Account__r.OwnerId = :ownerId');
                binds.put('ownerId', Id.valueOf(filters.ownerId));
            }
            if (!String.isBlank(filters.creatorId)) {
                parts.add('Account__r.CreatedById = :creatorId');
                binds.put('creatorId', Id.valueOf(filters.creatorId));
            }
            if (filters.createdDays != null) {
                parts.add('Account__r.CreatedDate >= :createdAfter');
                binds.put('createdAfter', System.now().addDays(-filters.createdDays));
            }
            if (filters.inactiveOwner == true) {
                parts.add('Account__r.Owner.IsActive = false');
            }
            String whereText = ' FROM Account_Profile__c WHERE ' + String.join(parts, ' AND ');
            String orderText = SORT_ORDERS.containsKey(filters.sortBy)
                ? SORT_ORDERS.get(filters.sortBy)
                : SORT_ORDERS.get('worst');
            Integer skip = PAGE_SIZE * Math.max(0, filters.pageNumber == null ? 0 : filters.pageNumber);

            AccountPage result = new AccountPage();
            result.total = Database.countQueryWithBinds('SELECT COUNT()' + whereText, binds, AccessLevel.USER_MODE);
            for (SObject record : Database.queryWithBinds(
                'SELECT Account__c, Account__r.Name, Account__r.Website, Account__r.Owner.Name, ' +
                'Account__r.Owner.IsActive, Account__r.CreatedBy.Name, Account__r.CreatedDate, Grade__c, Score__c, ' +
                'Missing_Items__c, Contact_Count__c, Opportunity_Count__c' + whereText + ' ORDER BY ' + orderText +
                ' LIMIT ' + PAGE_SIZE + ' OFFSET ' + skip,
                binds,
                AccessLevel.USER_MODE
            )) {
                result.rows.add(toRow((Account_Profile__c) record));
            }
            return result;
        } catch (Exception error) {
            throw pageError(error);
        }
    }

    private static AccountRow toRow(Account_Profile__c profile) {
        AccountRow row = new AccountRow();
        row.id = profile.Account__c;
        row.name = profile.Account__r.Name;
        row.website = profile.Account__r.Website;
        row.grade = profile.Grade__c;
        row.score = profile.Score__c.intValue();
        row.missing = profile.Missing_Items__c;
        row.owner = profile.Account__r.Owner.Name;
        row.ownerIsActive = profile.Account__r.Owner.IsActive;
        row.creator = profile.Account__r.CreatedBy.Name;
        row.created = profile.Account__r.CreatedDate;
        row.contacts = profile.Contact_Count__c.intValue();
        row.opportunities = profile.Opportunity_Count__c.intValue();
        return row;
    }

    @AuraEnabled
    public static List<Person> getPeople(Integer days) {
        try {
            DateTime since = System.now().addDays(-days);
            Map<Id, Person> people = new Map<Id, Person>();
            for (AggregateResult row : [
                SELECT Account__r.CreatedById personId, Account__r.CreatedBy.Name personName,
                    Grade__c letter, COUNT(Id) total, SUM(Score__c) points
                FROM Account_Profile__c
                WHERE Account__r.CreatedDate >= :since
                WITH USER_MODE
                GROUP BY Account__r.CreatedById, Account__r.CreatedBy.Name, Grade__c
                LIMIT 2000
            ]) {
                Person item = personFor(people, (Id) row.get('personId'), (String) row.get('personName'));
                Integer total = (Integer) row.get('total');
                item.created += total;
                // This holds the sum until all grades are counted.
                item.averageScore = (item.averageScore == null ? 0 : item.averageScore) + (Decimal) row.get('points');
                if (row.get('letter') == 'D' || row.get('letter') == 'F') {
                    item.createdPoor += total;
                }
            }
            for (Person item : people.values()) {
                item.averageScore = (item.averageScore / item.created).setScale(0);
            }
            for (AggregateResult row : [
                SELECT CreatedById personId, CreatedBy.Name personName, COUNT(Id) total
                FROM Change_Log__c
                WHERE CreatedDate >= :since AND Status__c IN ('Completed', 'Check')
                WITH USER_MODE
                GROUP BY CreatedById, CreatedBy.Name
                LIMIT 2000
            ]) {
                Person item = personFor(people, (Id) row.get('personId'), (String) row.get('personName'));
                item.cleaned += (Integer) row.get('total');
            }
            List<Person> result = people.values();
            while (result.size() > MAX_PEOPLE) {
                result.remove(result.size() - 1);
            }
            return result;
        } catch (Exception error) {
            throw pageError(error);
        }
    }

    private static Person personFor(Map<Id, Person> people, Id personId, String personName) {
        if (!people.containsKey(personId)) {
            Person item = new Person();
            item.id = personId;
            item.name = personName;
            people.put(personId, item);
        }
        return people.get(personId);
    }

    @AuraEnabled
    public static AccountActions.Result reassign(List<Id> accountIds, Id ownerId) {
        try {
            return AccountActions.reassign(accountIds, ownerId);
        } catch (Exception error) {
            throw pageError(error);
        }
    }

    @AuraEnabled
    public static AccountActions.Result removeAccounts(List<Id> accountIds) {
        try {
            return AccountActions.remove(accountIds);
        } catch (Exception error) {
            throw pageError(error);
        }
    }

    private static String escapeLike(String value) {
        return value.replace('\\', '\\\\').replace('%', '\\%').replace('_', '\\_');
    }

    private static AuraHandledException pageError(Exception error) {
        AuraHandledException result = new AuraHandledException(error.getMessage());
        result.setMessage(error.getMessage());
        return result;
    }
}
