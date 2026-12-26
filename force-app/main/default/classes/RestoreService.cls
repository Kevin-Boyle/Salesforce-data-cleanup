/**
 * Brings back the records that a merge or a delete removed.
 *
 * Restoring a merge is not an exact reversal. It keeps changes that people made after the merge,
 * and it cannot stop emails or automations that already ran.
 */
public with sharing class RestoreService {
    public class Result {
        @AuraEnabled
        public Boolean success = false;
        @AuraEnabled
        public Integer movedBack = 0;
        /** Items that the user must look at. */
        @AuraEnabled
        public List<String> notes = new List<String>();
    }

    public static Result restore(Id logId) {
        CleanupAccess.requireChanges();
        Change_Log__c log = [
            SELECT
                Id, Action__c, Status__c, Snapshot_Id__c, Details__c, Summary__c, Removed_Ids__c, Object_Type__c,
                Master_Id__c
            FROM Change_Log__c
            WHERE Id = :logId
            WITH USER_MODE
        ];
        if (log.Action__c == 'Delete' && log.Status__c == 'Completed') {
            return restoreDeleted(log);
        }
        if (log.Action__c == 'Update' && log.Status__c == 'Completed') {
            return restoreValues(log);
        }
        if (log.Action__c != 'Merge' || (log.Status__c != 'Completed' && log.Status__c != 'Check')) {
            throw new MergeService.MergeException('Only a completed merge, delete or update can be restored.');
        }
        MergeService.Snapshot snapshot = SnapshotStore.read(log);
        MergeService.Details details = (MergeService.Details) JSON.deserialize(
            log.Details__c,
            MergeService.Details.class
        );

        MergeService.Request request = snapshot.request;

        Result result = new Result();
        Savepoint before = Database.setSavepoint();
        try {
            List<Id> removed = new List<Id>();
            for (String value : request.removeIds) {
                removed.add(Id.valueOf(value));
            }
            Database.undelete(removed, true, AccessLevel.USER_MODE);
            restoreMasterValues(snapshot, result);
            moveBack(snapshot, result);
            restoreRelations(details, result);
            log.Status__c = 'Restored';
            AppStore.changeLog(log);
            AppStore.addLog(new Change_Log__c(
                Action__c = 'Restore',
                Status__c = result.notes.isEmpty() ? 'Completed' : 'Check',
                Object_Type__c = request.objectName,
                Master_Id__c = request.masterId,
                Removed_Ids__c = String.join(request.removeIds, ','),
                Summary__c = ('Restore: ' + log.Summary__c).left(255),
                Details__c = String.join(result.notes, '\n').left(131072)
            ));
            result.success = true;
        } catch (Exception error) {
            Database.rollback(before);
            result = new Result();
            result.notes.add('Nothing was changed. ' + error.getMessage());
        }
        return result;
    }

    private static Result restoreDeleted(Change_Log__c log) {
        List<Id> removed = new List<Id>();
        for (String value : log.Removed_Ids__c.split(',')) {
            removed.add(Id.valueOf(value));
        }
        Result result = new Result();
        Integer failed = 0;
        for (Database.UndeleteResult item : Database.undelete(removed, false, AccessLevel.USER_MODE)) {
            if (item.isSuccess()) {
                result.movedBack++;
            } else {
                failed++;
            }
        }
        if (failed > 0) {
            result.notes.add(failed + ' records could not be restored. Look for them in the Recycle Bin.');
        }
        if (result.movedBack > 0) {
            result.success = true;
            log.Status__c = 'Restored';
            AppStore.changeLog(log);
            AppStore.addLog(new Change_Log__c(
                Action__c = 'Restore',
                Status__c = failed == 0 ? 'Completed' : 'Check',
                Object_Type__c = log.Object_Type__c,
                Removed_Ids__c = log.Removed_Ids__c,
                Summary__c = ('Restore: ' + log.Summary__c).left(255),
                Details__c = String.join(result.notes, '\n')
            ));
        }
        return result;
    }

    private static void restoreMasterValues(MergeService.Snapshot snapshot, Result result) {
        MergeService.Request request = snapshot.request;
        putBack(Id.valueOf(request.masterId), request.values, snapshot.records[0].values, result);
    }

    /** Puts back old values, but only where the field still has the value that the app saved. */
    private static void putBack(
        Id recordId,
        Map<String, String> savedValues,
        Map<String, String> oldValues,
        Result result
    ) {
        if (savedValues.isEmpty()) {
            return;
        }
        SObject saved = FieldValues.toRecord(recordId, savedValues);
        List<String> names = new List<String>(savedValues.keySet());
        List<SObject> current = Database.queryWithBinds(
            'SELECT ' + String.join(names, ', ') + ' FROM ' + String.valueOf(recordId.getSObjectType()) +
            ' WHERE Id = :recordId',
            new Map<String, Object>{ 'recordId' => recordId },
            AccessLevel.USER_MODE
        );
        if (current.isEmpty()) {
            throw new MergeService.MergeException('The record was removed after this change.');
        }
        Map<String, String> changes = new Map<String, String>();
        for (String name : names) {
            if (FieldValues.isSame(saved, current[0], name)) {
                changes.put(name, oldValues.get(name));
            } else {
                result.notes.add('This field changed again later and was not restored: ' + name);
            }
        }
        if (!changes.isEmpty()) {
            Database.DMLOptions options = new Database.DMLOptions();
            options.DuplicateRuleHeader.allowSave = true;
            options.OptAllOrNone = true;
            Database.update(FieldValues.toRecord(recordId, changes), options, AccessLevel.USER_MODE);
        }
    }

    /** Puts back the values that approved research replaced. */
    private static Result restoreValues(Change_Log__c log) {
        ResearchReview.Details details = (ResearchReview.Details) JSON.deserialize(
            log.Details__c,
            ResearchReview.Details.class
        );
        Result result = new Result();
        putBack(Id.valueOf(log.Master_Id__c), details.saved, details.previous, result);
        result.success = true;
        log.Status__c = 'Restored';
        AppStore.changeLog(log);
        AppStore.addLog(new Change_Log__c(
            Action__c = 'Restore',
            Status__c = result.notes.isEmpty() ? 'Completed' : 'Check',
            Object_Type__c = log.Object_Type__c,
            Master_Id__c = log.Master_Id__c,
            Summary__c = ('Restore: ' + log.Summary__c).left(255),
            Details__c = String.join(result.notes, '\n')
        ));
        return result;
    }

    /** Moves linked records back, but only those that are still on the surviving record. */
    private static void moveBack(MergeService.Snapshot snapshot, Result result) {
        MergeService.Request request = snapshot.request;
        // The user can also send a linked record to a different account or contact.
        Set<Id> newParents = new Set<Id>{ Id.valueOf(request.masterId) };
        for (MergeService.Redirect item : request.redirects) {
            newParents.add(Id.valueOf(item.newParentId));
        }
        for (MergeService.SnapshotLinks links : snapshot.links) {
            if (links.objectName == 'AccountContactRelation') {
                // Salesforce makes the direct relationship when the contact moves back.
                continue;
            }
            Schema.ChildRelationship source = RecordReader.findRelationship(
                request.objectName,
                links.objectName,
                links.fieldName
            );
            if (!source.getField().getDescribe().isUpdateable()) {
                result.notes.add(
                    links.recordIds.size() + ' ' + links.objectName + ' records stay on the surviving record. ' +
                    'Salesforce does not let the app move them.'
                );
                continue;
            }
            List<String> recordIds = links.recordIds;
            List<SObject> records = Database.queryWithBinds(
                'SELECT Id FROM ' + links.objectName + ' WHERE Id IN :recordIds AND ' + links.fieldName + ' IN :newParents',
                new Map<String, Object>{ 'recordIds' => recordIds, 'newParents' => newParents },
                AccessLevel.USER_MODE
            );
            for (SObject record : records) {
                record.put(links.fieldName, Id.valueOf(links.parentId));
            }
            Integer failed = 0;
            for (Database.SaveResult item : Database.update(records, false, AccessLevel.USER_MODE)) {
                if (item.isSuccess()) {
                    result.movedBack++;
                } else {
                    failed++;
                }
            }
            Integer changed = links.recordIds.size() - records.size();
            if (changed > 0) {
                result.notes.add(changed + ' ' + links.objectName + ' records moved or were removed after the merge.');
            }
            if (failed > 0) {
                result.notes.add(failed + ' ' + links.objectName + ' records could not move back.');
            }
        }
    }

    private static void restoreRelations(MergeService.Details details, Result result) {
        if (details.removedRelations == null || details.removedRelations.isEmpty()) {
            return;
        }
        SObjectType relationType = Schema.getGlobalDescribe().get('AccountContactRelation');
        List<SObject> relations = new List<SObject>();
        for (MergeService.RemovedRelation item : details.removedRelations) {
            SObject relation = relationType.newSObject();
            relation.put('AccountId', Id.valueOf(item.accountId));
            relation.put('ContactId', Id.valueOf(item.contactId));
            relation.put('Roles', item.roles);
            relations.add(relation);
        }
        Integer failed = 0;
        for (Database.SaveResult item : Database.insert(relations, false, AccessLevel.USER_MODE)) {
            if (!item.isSuccess()) {
                failed++;
            }
        }
        if (failed > 0) {
            result.notes.add(failed + ' account and contact relationships could not be restored.');
        }
    }
}
