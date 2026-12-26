/**
 * Merges accounts or contacts with the Salesforce merge operation.
 *
 * The page calls prepare() and then commitMerge() in a second request. Thus the snapshot
 * and the log stay in the org if the merge fails.
 */
public with sharing class MergeService {
    /** Salesforce permits 10,000 changed records in one transaction. This keeps some in reserve. */
    @TestVisible
    private static Integer maxLinkedRecords = 9000;

    public class MergeException extends Exception {
    }

    public class Redirect {
        public String objectName;
        public String fieldName;
        public String recordId;
        public String newParentId;
    }

    public class LinkedObject {
        public String objectName;
        public String fieldName;
    }

    public class Request {
        public String objectName;
        public String masterId;
        public List<String> removeIds;
        /** The versions that the user saw, by record ID. */
        public Map<String, String> versions;
        /** The final value of each field that must change on the master. */
        public Map<String, String> values;
        public List<Redirect> redirects;
        /** The relationships that have linked records. The snapshot saves their IDs. */
        public List<LinkedObject> linkedObjects;
    }

    public class Snapshot {
        /** What the user asked for. The second step uses this copy. */
        public Request request;
        public List<RecordReader.RecordData> records;
        public List<SnapshotLinks> links = new List<SnapshotLinks>();
    }

    public class SnapshotLinks {
        public String objectName;
        public String fieldName;
        public String parentId;
        public List<String> recordIds = new List<String>();
    }

    public class Details {
        public List<RemovedRelation> removedRelations = new List<RemovedRelation>();
        public String problem;
    }

    public class RemovedRelation {
        public String accountId;
        public String contactId;
        public String roles;
    }

    public class Outcome {
        @AuraEnabled
        public Boolean success = false;
        @AuraEnabled
        public String message;
        @AuraEnabled
        public String logId;
    }

    /** Step 1. Checks the request, then saves the log and the snapshot. Returns the log ID. */
    public static Id prepare(Request request) {
        CleanupAccess.requireChanges();
        checkRequest(request);

        List<String> ids = new List<String>{ request.masterId };
        ids.addAll(request.removeIds);
        Snapshot snapshot = new Snapshot();
        snapshot.request = request;
        snapshot.records = RecordReader.records(request.objectName, ids);
        List<String> removedNames = new List<String>();
        for (RecordReader.RecordData record : snapshot.records) {
            if (record.version != request.versions.get(record.id)) {
                throw new MergeException(record.name + ' changed after you opened this page. Load it again.');
            }
            if (record.id != request.masterId) {
                removedNames.add(record.name);
            }
        }
        snapshot.links = readLinks(request);

        Change_Log__c log = new Change_Log__c(
            Action__c = 'Merge',
            Status__c = 'Started',
            Object_Type__c = request.objectName,
            Master_Id__c = request.masterId,
            Removed_Ids__c = String.join(request.removeIds, ','),
            Summary__c = ('Merge ' + String.join(removedNames, ', ') + ' into ' + snapshot.records[0].name).left(255)
        );
        ChangeLogStore.add(log);
        SnapshotStore.save(log, snapshot);
        return log.Id;
    }

    /** Step 2. Does the merge. If one part fails, Salesforce reverses all parts. */
    public static Outcome commitMerge(Id logId) {
        CleanupAccess.requireChanges();
        Change_Log__c log = [
            SELECT Id, Status__c, Action__c, Snapshot_Id__c, CreatedById
            FROM Change_Log__c
            WHERE Id = :logId
            WITH USER_MODE
            FOR UPDATE
        ];
        if (
            log.Status__c != 'Started' || log.Action__c != 'Merge' || log.Snapshot_Id__c == null ||
            log.CreatedById != UserInfo.getUserId()
        ) {
            throw new MergeException('This merge was not prepared, or it already ran. Open the log to see its result.');
        }
        Request request = SnapshotStore.read(log).request;
        checkRequest(request);

        Outcome result = new Outcome();
        result.logId = log.Id;
        Details details = new Details();
        Savepoint before = Database.setSavepoint();
        try {
            lockAndCheck(request);
            applyRedirects(request);
            if (request.objectName == 'Account') {
                details.removedRelations = removeRepeatedRelations(request);
            }
            updateMaster(request);
            doMerge(request);
            finishAppRecords(request);
            details.problem = findProblem(request);
            log.Details__c = JSON.serialize(details, true);
            log.Status__c = details.problem == null ? 'Completed' : 'Check';
            result.success = true;
            result.message = details.problem == null ? 'The records are merged.' : details.problem;
        } catch (Exception error) {
            Database.rollback(before);
            details = new Details();
            details.problem = error.getMessage();
            log.Details__c = JSON.serialize(details, true);
            log.Status__c = 'Failed';
            result.message = 'Nothing was changed. ' + error.getMessage();
        }
        ChangeLogStore.change(log);
        return result;
    }

    private static void checkRequest(Request request) {
        if (request.removeIds == null || request.removeIds.isEmpty() || request.removeIds.size() > 2) {
            throw new MergeException('Select one or two records to merge into the master record.');
        }
        List<String> ids = new List<String>{ request.masterId };
        ids.addAll(request.removeIds);
        if (new Set<Id>(RecordReader.checkIds(request.objectName, ids)).size() != ids.size()) {
            throw new MergeException('Each record can be in the merge only one time.');
        }
        if (request.versions == null) {
            throw new MergeException('The record versions are missing.');
        }
        if (request.values == null) {
            request.values = new Map<String, String>();
        }
        if (request.redirects == null) {
            request.redirects = new List<Redirect>();
        }
        if (request.linkedObjects == null) {
            request.linkedObjects = new List<LinkedObject>();
        }
    }

    private static List<SnapshotLinks> readLinks(Request request) {
        List<Id> parents = new List<Id>();
        for (String value : request.removeIds) {
            parents.add(Id.valueOf(value));
        }
        List<SnapshotLinks> result = new List<SnapshotLinks>();
        Integer total = 0;
        for (LinkedObject item : request.linkedObjects) {
            RecordReader.findRelationship(request.objectName, item.objectName, item.fieldName);
            Map<Id, SnapshotLinks> byParent = new Map<Id, SnapshotLinks>();
            for (SObject record : Database.queryWithBinds(
                'SELECT Id, ' + item.fieldName + ' FROM ' + item.objectName + ' WHERE ' + item.fieldName +
                ' IN :parents LIMIT ' + (maxLinkedRecords + 1),
                new Map<String, Object>{ 'parents' => parents },
                AccessLevel.USER_MODE
            )) {
                Id parentId = (Id) record.get(item.fieldName);
                if (!byParent.containsKey(parentId)) {
                    SnapshotLinks links = new SnapshotLinks();
                    links.objectName = item.objectName;
                    links.fieldName = item.fieldName;
                    links.parentId = parentId;
                    byParent.put(parentId, links);
                }
                byParent.get(parentId).recordIds.add(record.Id);
                total++;
            }
            result.addAll(byParent.values());
            if (total > maxLinkedRecords) {
                throw new MergeException(
                    'These records have more than ' + maxLinkedRecords + ' linked records. ' +
                    'The app cannot merge them safely in one step.'
                );
            }
        }
        return result;
    }

    private static void lockAndCheck(Request request) {
        List<Id> ids = new List<Id>{ Id.valueOf(request.masterId) };
        for (String value : request.removeIds) {
            ids.add(Id.valueOf(value));
        }
        // The surviving record must not point to a record that this merge removes.
        String parentField = request.objectName == 'Account' ? 'ParentId' : 'ReportsToId';
        String readableParent = CleanupAccess.readableField(RecordReader.typeOf(request.objectName), parentField);
        List<SObject> records = Database.queryWithBinds(
            'SELECT Id, LastModifiedDate' + (readableParent == null ? '' : ', ' + readableParent) + ' FROM ' + String.valueOf(RecordReader.typeOf(request.objectName)) +
            ' WHERE Id IN :ids FOR UPDATE',
            new Map<String, Object>{ 'ids' => ids },
            AccessLevel.USER_MODE
        );
        if (records.size() != ids.size()) {
            throw new MergeException('One of the records was removed.');
        }
        for (SObject record : records) {
            if (RecordReader.versionOf(record) != request.versions.get(String.valueOf(record.Id))) {
                throw new MergeException('A record changed after you opened this page. Load it again.');
            }
            if (readableParent != null && record.Id == Id.valueOf(request.masterId)) {
                String parentId = request.values.containsKey(readableParent)
                    ? request.values.get(readableParent)
                    : (String) record.get(readableParent);
                if (!String.isBlank(parentId) && ids.contains(Id.valueOf(parentId))) {
                    throw new MergeException(
                        'The surviving record points to a record in this merge. Clear or change ' + readableParent + '.'
                    );
                }
            }
        }
    }

    private static void applyRedirects(Request request) {
        if (request.redirects.isEmpty()) {
            return;
        }
        Set<Id> removeIds = new Set<Id>();
        for (String value : request.removeIds) {
            removeIds.add(Id.valueOf(value));
        }
        // One list for each object and field, because each needs a separate query.
        Map<String, List<Redirect>> groups = new Map<String, List<Redirect>>();
        List<String> newParents = new List<String>();
        for (Redirect item : request.redirects) {
            String key = item.objectName + '.' + item.fieldName;
            if (!groups.containsKey(key)) {
                groups.put(key, new List<Redirect>());
            }
            groups.get(key).add(item);
            if (removeIds.contains(Id.valueOf(item.newParentId))) {
                throw new MergeException('A linked record cannot move to a record that this merge removes.');
            }
            newParents.add(item.newParentId);
        }
        RecordReader.checkIds(request.objectName, newParents);

        for (List<Redirect> items : groups.values()) {
            Redirect first = items[0];
            RecordReader.findRelationship(request.objectName, first.objectName, first.fieldName);
            Map<Id, Id> parentByRecord = new Map<Id, Id>();
            for (Redirect item : items) {
                parentByRecord.put(Id.valueOf(item.recordId), Id.valueOf(item.newParentId));
            }
            Set<Id> recordIds = parentByRecord.keySet();
            List<SObject> records = Database.queryWithBinds(
                'SELECT Id, ' + first.fieldName + ' FROM ' + first.objectName + ' WHERE Id IN :recordIds AND ' +
                first.fieldName + ' IN :removeIds',
                new Map<String, Object>{ 'recordIds' => recordIds, 'removeIds' => removeIds },
                AccessLevel.USER_MODE
            );
            if (records.size() != parentByRecord.size()) {
                throw new MergeException('A linked record changed after you opened this page. Load it again.');
            }
            for (SObject record : records) {
                record.put(first.fieldName, parentByRecord.get(record.Id));
            }
            Database.update(records, true, AccessLevel.USER_MODE);
        }
    }

    /**
     * Salesforce does not merge two accounts that are related to the same contact.
     * This removes the extra relationships and returns them for the log.
     * The object exists only if the org permits contacts on more than one account.
     */
    private static List<RemovedRelation> removeRepeatedRelations(Request request) {
        List<RemovedRelation> result = new List<RemovedRelation>();
        if (!Schema.getGlobalDescribe().containsKey('AccountContactRelation')) {
            return result;
        }
        List<Id> accountIds = new List<Id>{ Id.valueOf(request.masterId) };
        for (String value : request.removeIds) {
            accountIds.add(Id.valueOf(value));
        }
        // Direct relationships are first. Salesforce does not permit their removal.
        List<SObject> relations = Database.queryWithBinds(
            'SELECT Id, AccountId, ContactId, IsDirect, Roles FROM AccountContactRelation ' +
            'WHERE AccountId IN :accountIds ORDER BY IsDirect DESC, CreatedDate',
            new Map<String, Object>{ 'accountIds' => accountIds },
            AccessLevel.USER_MODE
        );
        Set<Id> contacts = new Set<Id>();
        List<SObject> repeated = new List<SObject>();
        for (SObject relation : relations) {
            if (!contacts.add((Id) relation.get('ContactId'))) {
                repeated.add(relation);
                RemovedRelation item = new RemovedRelation();
                item.accountId = (Id) relation.get('AccountId');
                item.contactId = (Id) relation.get('ContactId');
                item.roles = (String) relation.get('Roles');
                result.add(item);
            }
        }
        if (!repeated.isEmpty()) {
            Database.delete(repeated, true, AccessLevel.USER_MODE);
        }
        return result;
    }

    private static void updateMaster(Request request) {
        if (request.values.isEmpty()) {
            return;
        }
        SObject master = FieldValues.toRecord(Id.valueOf(request.masterId), request.values);
        // The records are duplicates of each other, so duplicate rules must not stop this update.
        Database.DMLOptions options = new Database.DMLOptions();
        options.DuplicateRuleHeader.allowSave = true;
        options.OptAllOrNone = true;
        Database.update(master, options, AccessLevel.USER_MODE);
    }

    private static void doMerge(Request request) {
        SObject master = RecordReader.typeOf(request.objectName).newSObject(Id.valueOf(request.masterId));
        List<Id> removeIds = new List<Id>();
        for (String value : request.removeIds) {
            removeIds.add(Id.valueOf(value));
        }
        for (Database.MergeResult item : Database.merge(master, removeIds, true, AccessLevel.USER_MODE)) {
            if (!item.isSuccess()) {
                throw new MergeException(item.getErrors()[0].getMessage());
            }
        }
    }

    private static void finishAppRecords(Request request) {
        List<String> ids = request.removeIds;
        delete as user [SELECT Id FROM Account_Profile__c WHERE Account_Id__c IN :ids WITH USER_MODE];
        List<Duplicate_Pair__c> merged = new List<Duplicate_Pair__c>();
        List<Duplicate_Pair__c> old = new List<Duplicate_Pair__c>();
        Set<String> all = new Set<String>(ids);
        all.add(request.masterId);
        for (Duplicate_Pair__c pair : [
            SELECT Id, Record_A__c, Record_B__c
            FROM Duplicate_Pair__c
            WHERE Record_A__c IN :ids OR Record_B__c IN :ids
            WITH USER_MODE
        ]) {
            if (all.contains(pair.Record_A__c) && all.contains(pair.Record_B__c)) {
                pair.Status__c = 'Merged';
                pair.Decided_By__c = UserInfo.getUserId();
                pair.Decided_On__c = System.now();
                merged.add(pair);
            } else {
                old.add(pair);
            }
        }
        update as user merged;
        delete as user old;
    }

    /** Reads the records again. An automation in the org can change the result of a merge. */
    private static String findProblem(Request request) {
        List<String> ids = request.removeIds;
        String objectName = String.valueOf(RecordReader.typeOf(request.objectName));
        Integer left = Database.countQueryWithBinds(
            'SELECT COUNT() FROM ' + objectName + ' WHERE Id IN :ids',
            new Map<String, Object>{ 'ids' => ids },
            AccessLevel.USER_MODE
        );
        if (left > 0) {
            return 'Salesforce reported a merge, but a removed record is still there.';
        }
        if (request.values.isEmpty()) {
            return null;
        }
        Id masterId = Id.valueOf(request.masterId);
        SObject expected = FieldValues.toRecord(masterId, request.values);
        List<String> names = new List<String>(request.values.keySet());
        SObject actual = Database.queryWithBinds(
            'SELECT ' + String.join(names, ', ') + ' FROM ' + objectName + ' WHERE Id = :masterId',
            new Map<String, Object>{ 'masterId' => masterId },
            AccessLevel.USER_MODE
        )[0];
        List<String> different = new List<String>();
        for (String name : names) {
            if (!FieldValues.isSame(expected, actual, name)) {
                different.add(name);
            }
        }
        return different.isEmpty()
            ? null
            : 'The records are merged, but these fields have a different value than you chose: ' +
              String.join(different, ', ');
    }
}
