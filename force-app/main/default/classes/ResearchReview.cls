/**
 * Shows the values that research found, and saves the ones that a person approves.
 */
public with sharing class ResearchReview {
    private static final Integer PAGE_SIZE = 20;

    public class ValueRow {
        @AuraEnabled
        public String id;
        @AuraEnabled
        public String fieldName;
        @AuraEnabled
        public String label;
        @AuraEnabled
        public String type;
        @AuraEnabled
        public String found;
        @AuraEnabled
        public String value;
        @AuraEnabled
        public String current;
        @AuraEnabled
        public String sourceUrl;
        @AuraEnabled
        public String quote;
        @AuraEnabled
        public Boolean quoteChecked;
        @AuraEnabled
        public DateTime foundOn;
        @AuraEnabled
        public List<RecordReader.Choice> choices;
    }

    public class AccountRow {
        @AuraEnabled
        public String id;
        @AuraEnabled
        public String accountId;
        @AuraEnabled
        public String name;
        @AuraEnabled
        public String message;
        @AuraEnabled
        public List<ValueRow> values = new List<ValueRow>();
    }

    public class ReviewPage {
        @AuraEnabled
        public List<AccountRow> accounts = new List<AccountRow>();
        @AuraEnabled
        public Integer total;
    }

    public class Decision {
        @AuraEnabled
        public String valueId { get; set; }
        @AuraEnabled
        public String value { get; set; }
        /** The value that the page showed for the field. The save stops if the field is different now. */
        @AuraEnabled
        public String current { get; set; }
    }

    /** The change log keeps this, so a person can see each source and put the old values back. */
    public class Details {
        public Map<String, String> previous = new Map<String, String>();
        public Map<String, String> saved = new Map<String, String>();
        public Map<String, String> sources = new Map<String, String>();
    }

    public static ReviewPage read(Integer pageNumber) {
        Integer skip = PAGE_SIZE * Math.max(0, pageNumber);
        ReviewPage result = new ReviewPage();
        result.total = [SELECT COUNT() FROM Account_Research__c WHERE Status__c = 'Review' WITH USER_MODE];
        List<Account_Research__c> items = [
            SELECT
                Id, Account__c, Account__r.Name, Message__c,
                (
                    SELECT Id, Field__c, Found__c, Value__c, Source_Url__c, Quote__c, Quote_Checked__c, CreatedDate
                    FROM Research_Values__r
                    WHERE Status__c = 'Open'
                    ORDER BY Name
                )
            FROM Account_Research__c
            WHERE Status__c = 'Review'
            WITH USER_MODE
            ORDER BY LastModifiedDate DESC, Id
            LIMIT :PAGE_SIZE
            OFFSET :skip
        ];
        List<Id> accountIds = new List<Id>();
        for (Account_Research__c item : items) {
            accountIds.add(item.Account__c);
        }
        Map<String, RecordReader.FieldInfo> fields = new Map<String, RecordReader.FieldInfo>();
        for (RecordReader.FieldInfo field : RecordReader.fields('Account')) {
            fields.put(field.name, field);
        }
        Map<Id, Account> accounts = new Map<Id, Account>(
            ResearchService.readAccounts(accountIds, ResearchFields.available())
        );
        for (Account_Research__c item : items) {
            AccountRow row = new AccountRow();
            row.id = item.Id;
            row.accountId = item.Account__c;
            row.name = item.Account__r.Name;
            row.message = item.Message__c;
            for (Research_Value__c value : item.Research_Values__r) {
                ValueRow valueRow = toRow(value, fields.get(value.Field__c), accounts.get(item.Account__c));
                if (valueRow != null) {
                    row.values.add(valueRow);
                }
            }
            result.accounts.add(row);
        }
        return result;
    }

    private static ValueRow toRow(Research_Value__c value, RecordReader.FieldInfo field, Account item) {
        // The user can lose access to a field after the research.
        if (field == null || !field.canEdit || !item.isSet(field.name)) {
            return null;
        }
        ValueRow row = new ValueRow();
        row.id = value.Id;
        row.fieldName = field.name;
        row.label = field.label;
        row.type = field.type;
        row.choices = field.choices;
        row.found = value.Found__c;
        row.value = value.Value__c;
        row.current = FieldValues.toText(item.get(field.name));
        row.sourceUrl = value.Source_Url__c;
        row.quote = value.Quote__c;
        row.quoteChecked = value.Quote_Checked__c;
        row.foundOn = value.CreatedDate;
        return row;
    }

    /** Saves the approved values of one account. All values are saved, or none. */
    public static void approve(Id researchId, List<Decision> decisions) {
        CleanupAccess.requireChanges();
        Map<String, Decision> byId = new Map<String, Decision>();
        for (Decision item : decisions) {
            byId.put(item.valueId, item);
        }
        List<Research_Value__c> values = openValues(researchId, byId.keySet());
        Id accountId = values[0].Account_Research__r.Account__c;
        Details details = new Details();
        List<String> labels = new List<String>();
        for (Research_Value__c value : values) {
            String chosen = byId.get(value.Id).value;
            if (String.isBlank(chosen)) {
                throw new ResearchService.ResearchException('Enter a value for ' + labelOf(value.Field__c) + ' or clear its check box.');
            }
            labels.add(labelOf(value.Field__c));
            details.saved.put(value.Field__c, chosen.trim());
            details.sources.put(value.Field__c, value.Source_Url__c == null ? value.Quote__c : value.Source_Url__c);
        }
        SObject changes = FieldValues.toRecord(accountId, details.saved);

        Savepoint before = Database.setSavepoint();
        try {
            // The field names passed the check in toRecord, so they are safe in the query.
            Account current = (Account) Database.queryWithBinds(
                'SELECT Name, ' + String.join(new List<String>(details.saved.keySet()), ', ') +
                ' FROM Account WHERE Id = :accountId FOR UPDATE',
                new Map<String, Object>{ 'accountId' => accountId },
                AccessLevel.USER_MODE
            )[0];
            for (Research_Value__c value : values) {
                String now = FieldValues.toText(current.get(value.Field__c));
                String shown = byId.get(value.Id).current;
                if ((now == null ? '' : now) != (shown == null ? '' : shown)) {
                    throw new ResearchService.ResearchException(
                        labelOf(value.Field__c) + ' changed after this page opened. Open the page again.'
                    );
                }
                details.previous.put(value.Field__c, now);
            }
            Database.DMLOptions options = new Database.DMLOptions();
            // A person looked at these values. The next scan finds an account that is now a duplicate.
            options.DuplicateRuleHeader.allowSave = true;
            options.OptAllOrNone = true;
            Database.update(changes, options, AccessLevel.USER_MODE);
            closeValues(researchId, values, 'Approved');
            AppStore.addLog(new Change_Log__c(
                Action__c = 'Update',
                Status__c = 'Completed',
                Object_Type__c = 'Account',
                Master_Id__c = accountId,
                Summary__c = ('Save researched values on ' + current.Name + ': ' +
                String.join(labels, ', ')).left(255),
                Details__c = JSON.serialize(details)
            ));
        } catch (Exception error) {
            Database.rollback(before);
            throw error;
        }
    }

    private static String labelOf(String fieldName) {
        SObjectField field = Account.SObjectType.getDescribe().fields.getMap().get(fieldName);
        return field == null ? fieldName : field.getDescribe().getLabel();
    }

    public static void reject(Id researchId, List<String> valueIds) {
        CleanupAccess.requireReviewer();
        closeValues(researchId, openValues(researchId, new Set<String>(valueIds)), 'Rejected');
    }

    private static List<Research_Value__c> openValues(Id researchId, Set<String> valueIds) {
        List<Research_Value__c> values = [
            SELECT Id, Field__c, Source_Url__c, Quote__c, Account_Research__r.Account__c
            FROM Research_Value__c
            WHERE Id IN :valueIds AND Account_Research__c = :researchId AND Status__c = 'Open'
            WITH USER_MODE
        ];
        if (values.isEmpty() || values.size() != valueIds.size()) {
            throw new ResearchService.ResearchException('These values are not open now. Open the page again.');
        }
        return values;
    }

    private static void closeValues(Id researchId, List<Research_Value__c> values, String status) {
        for (Research_Value__c value : values) {
            value.Status__c = status;
            value.Decided_By__c = UserInfo.getUserId();
            value.Decided_On__c = System.now();
        }
        update as user values;
        Integer open = [
            SELECT COUNT() FROM Research_Value__c WHERE Account_Research__c = :researchId AND Status__c = 'Open' WITH USER_MODE
        ];
        if (open == 0) {
            update as user new Account_Research__c(Id = researchId, Status__c = 'Done');
        }
    }
}
