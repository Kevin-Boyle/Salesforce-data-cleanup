/**
 * Changes the owner of accounts, and deletes accounts that have no linked records.
 */
public with sharing class AccountActions {
    private static final Integer MAX_REASSIGN = 200;
    /** Each deletion check uses many queries, so one request can do only a few accounts. */
    private static final Integer MAX_DELETE = 50;

    public class Result {
        @AuraEnabled
        public Integer changed = 0;
        @AuraEnabled
        public List<String> notes = new List<String>();
    }

    public static Result reassign(List<Id> accountIds, Id ownerId) {
        CleanupAccess.requireChanges();
        checkSize(accountIds, MAX_REASSIGN);
        RecordReader.checkIds('Account', accountIds);
        User owner = [SELECT Name, IsActive FROM User WHERE Id = :ownerId WITH USER_MODE];
        if (!owner.IsActive) {
            throw new MergeService.MergeException(owner.Name + ' is not active. Select a different owner.');
        }
        Map<Id, Account> before = new Map<Id, Account>(
            [SELECT Name, OwnerId FROM Account WHERE Id IN :accountIds WITH USER_MODE]
        );
        List<Account> changes = new List<Account>();
        for (Id accountId : before.keySet()) {
            if (before.get(accountId).OwnerId != ownerId) {
                changes.add(new Account(Id = accountId, OwnerId = ownerId));
            }
        }
        Result result = new Result();
        Map<String, String> oldOwners = new Map<String, String>();
        List<Database.SaveResult> saved = Database.update(changes, false, AccessLevel.USER_MODE);
        for (Integer i = 0; i < saved.size(); i++) {
            Account old = before.get(changes[i].Id);
            if (saved[i].isSuccess()) {
                result.changed++;
                oldOwners.put(old.Id, old.OwnerId);
            } else {
                result.notes.add(old.Name + ': ' + saved[i].getErrors()[0].getMessage());
            }
        }
        if (result.changed > 0) {
            AppStore.addLog(new Change_Log__c(
                Action__c = 'Reassign',
                Status__c = 'Completed',
                Object_Type__c = 'Account',
                Summary__c = ('Change the owner of ' + result.changed + ' account(s) to ' + owner.Name).left(255),
                Details__c = JSON.serialize(oldOwners)
            ));
        }
        return result;
    }

    public static Result remove(List<Id> accountIds) {
        CleanupAccess.requireChanges();
        checkSize(accountIds, MAX_DELETE);
        RecordReader.checkIds('Account', accountIds);
        Set<Id> linked = LinkCheck.findLinked(accountIds);
        Result result = new Result();
        List<Account> removable = new List<Account>();
        for (Account item : [SELECT Name FROM Account WHERE Id IN :accountIds WITH USER_MODE]) {
            if (linked.contains(item.Id)) {
                result.notes.add(item.Name + ' has linked records, so the app did not delete it.');
            } else {
                removable.add(item);
            }
        }
        List<String> removed = new List<String>();
        List<String> names = new List<String>();
        List<Database.DeleteResult> outcomes = Database.delete(removable, false, AccessLevel.USER_MODE);
        for (Integer i = 0; i < outcomes.size(); i++) {
            if (outcomes[i].isSuccess()) {
                removed.add(removable[i].Id);
                names.add(removable[i].Name);
            } else {
                result.notes.add(removable[i].Name + ': ' + outcomes[i].getErrors()[0].getMessage());
            }
        }
        result.changed = removed.size();
        if (!removed.isEmpty()) {
            List<Duplicate_Pair__c> pairs = [
                SELECT Id
                FROM Duplicate_Pair__c
                WHERE Record_A__c IN :removed OR Record_B__c IN :removed
                WITH USER_MODE
            ];
            AppStore.removePairs(pairs);
            AppStore.addLog(new Change_Log__c(
                Action__c = 'Delete',
                Status__c = 'Completed',
                Object_Type__c = 'Account',
                Removed_Ids__c = String.join(removed, ','),
                Summary__c = ('Delete ' + String.join(names, ', ')).left(255)
            ));
        }
        return result;
    }

    private static void checkSize(List<Id> accountIds, Integer maximum) {
        if (accountIds == null || accountIds.isEmpty() || accountIds.size() > maximum) {
            throw new MergeService.MergeException('Select from 1 to ' + maximum + ' accounts.');
        }
    }
}
