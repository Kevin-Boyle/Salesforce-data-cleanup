/**
 * Reads all fields and linked records of accounts and contacts for the merge page.
 */
public with sharing class RecordReader {
    private static final Integer MAX_PARENT_NAMES = 40;
    private static final Set<String> SUPPORTED = new Set<String>{ 'Account', 'Contact' };
    private static final List<String> SYSTEM_ENDINGS = new List<String>{
        'History', 'Feed', 'Share', 'ChangeEvent', 'Tag'
    };
    // Each describe call uses processor time, so this keeps the result for the request.
    private static final Map<String, Map<String, ChildRelationship>> relationshipCache =
        new Map<String, Map<String, ChildRelationship>>();
    // The app keeps these records up to date itself.
    private static final Set<String> OWN_OBJECTS = new Set<String>{
        String.valueOf(Account_Profile__c.SObjectType),
        String.valueOf(Account_Research__c.SObjectType)
    };

    public class Choice {
        @AuraEnabled
        public String label;
        @AuraEnabled
        public String value;
    }

    public class FieldInfo {
        @AuraEnabled
        public String name;
        @AuraEnabled
        public String label;
        @AuraEnabled
        public String type;
        @AuraEnabled
        public Boolean canEdit;
        @AuraEnabled
        public Boolean isRequired;
        @AuraEnabled
        public Integer maxLength;
        @AuraEnabled
        public String lookupObject;
        @AuraEnabled
        public List<Choice> choices;
    }

    public class RecordData {
        @AuraEnabled
        public String id;
        @AuraEnabled
        public String name;
        /** The time of the last change. The merge stops if this is different later. */
        @AuraEnabled
        public String version;
        @AuraEnabled
        public Map<String, String> values = new Map<String, String>();
        /** Names of the records that lookup fields point to. */
        @AuraEnabled
        public Map<String, String> names = new Map<String, String>();
    }

    public class Relation {
        @AuraEnabled
        public String objectName;
        @AuraEnabled
        public String fieldName;
        @AuraEnabled
        public String label;
        /** One count for each record, in the order of the record IDs. */
        @AuraEnabled
        public List<Integer> counts = new List<Integer>();
        @AuraEnabled
        public Boolean canRedirect;
        /** Set when the app could not count the linked records. */
        @AuraEnabled
        public String problem;
    }

    public class RelationPage {
        @AuraEnabled
        public List<Relation> relations = new List<Relation>();
        /** The start of the next page, or null after the last page. */
        @AuraEnabled
        public Integer nextStart;
    }

    public class LinkedRecord {
        @AuraEnabled
        public String id;
        @AuraEnabled
        public String name;
    }

    public static SObjectType typeOf(String objectName) {
        if (!SUPPORTED.contains(objectName)) {
            throw new CleanupAccess.AccessException('This object is not supported: ' + objectName);
        }
        return objectName == 'Account' ? Account.SObjectType : Contact.SObjectType;
    }

    /** Makes sure that each ID is an ID of the given object. */
    public static List<Id> checkIds(String objectName, List<String> ids) {
        SObjectType expected = typeOf(objectName);
        List<Id> result = new List<Id>();
        for (String value : ids) {
            Id recordId = Id.valueOf(value);
            if (recordId.getSObjectType() != expected) {
                throw new CleanupAccess.AccessException('This ID is not from ' + objectName + ': ' + value);
            }
            result.add(recordId);
        }
        return result;
    }

    public static List<FieldInfo> fields(String objectName) {
        List<FieldInfo> result = new List<FieldInfo>();
        for (SObjectField field : typeOf(objectName).getDescribe().fields.getMap().values()) {
            DescribeFieldResult info = field.getDescribe();
            if (!info.isAccessible() || info.getType() == DisplayType.ADDRESS || info.getType() == DisplayType.LOCATION) {
                continue;
            }
            FieldInfo item = new FieldInfo();
            item.name = info.getName();
            item.label = info.getLabel();
            item.type = info.getType().name();
            item.canEdit = info.isUpdateable() && !info.isCalculated();
            item.isRequired = !info.isNillable() && info.getType() != DisplayType.BOOLEAN;
            item.maxLength = info.getLength();
            if (info.getType() == DisplayType.REFERENCE && !info.getReferenceTo().isEmpty()) {
                item.lookupObject = String.valueOf(info.getReferenceTo()[0]);
            }
            if (info.getType() == DisplayType.PICKLIST || info.getType() == DisplayType.MULTIPICKLIST) {
                item.choices = new List<Choice>();
                for (PicklistEntry entry : info.getPicklistValues()) {
                    if (entry.isActive()) {
                        Choice option = new Choice();
                        option.label = entry.getLabel();
                        option.value = entry.getValue();
                        item.choices.add(option);
                    }
                }
            }
            result.add(item);
        }
        return result;
    }

    public static List<RecordData> records(String objectName, List<String> ids) {
        List<Id> recordIds = checkIds(objectName, ids);
        List<FieldInfo> infos = fields(objectName);
        List<String> columns = new List<String>();
        Map<String, String> parents = new Map<String, String>();
        Map<String, SObjectField> fieldMap = typeOf(objectName).getDescribe().fields.getMap();
        for (FieldInfo info : infos) {
            columns.add(info.name);
            if (info.lookupObject != null && parents.size() < MAX_PARENT_NAMES) {
                DescribeFieldResult described = fieldMap.get(info.name).getDescribe();
                Boolean hasName = described.getReferenceTo()[0].getDescribe().fields.getMap().containsKey('Name');
                if (described.getRelationshipName() != null && hasName) {
                    parents.put(info.name, described.getRelationshipName());
                    columns.add(described.getRelationshipName() + '.Name');
                }
            }
        }
        Map<Id, SObject> found = new Map<Id, SObject>(
            Database.queryWithBinds(
                'SELECT ' + String.join(columns, ', ') + ' FROM ' + objectName + ' WHERE Id IN :recordIds',
                new Map<String, Object>{ 'recordIds' => recordIds },
                AccessLevel.USER_MODE
            )
        );
        List<RecordData> result = new List<RecordData>();
        for (Id recordId : recordIds) {
            SObject record = found.get(recordId);
            if (record == null) {
                throw new CleanupAccess.AccessException('A record was removed, or you cannot see it: ' + recordId);
            }
            RecordData item = new RecordData();
            item.id = recordId;
            item.name = (String) record.get('Name');
            item.version = versionOf(record);
            for (FieldInfo info : infos) {
                item.values.put(info.name, FieldValues.toText(record.get(info.name)));
            }
            for (String fieldName : parents.keySet()) {
                SObject parent = record.getSObject(parents.get(fieldName));
                if (parent != null) {
                    item.names.put(fieldName, (String) parent.get('Name'));
                }
            }
            result.add(item);
        }
        return result;
    }

    public static String versionOf(SObject record) {
        return String.valueOf(((DateTime) record.get('LastModifiedDate')).getTime());
    }

    /** Returns all relationships that a query can read, by object name and field name. */
    private static Map<String, ChildRelationship> relationshipsByName(String objectName) {
        if (relationshipCache.containsKey(objectName)) {
            return relationshipCache.get(objectName);
        }
        Map<String, ChildRelationship> byName = new Map<String, ChildRelationship>();
        for (ChildRelationship item : typeOf(objectName).getDescribe().getChildRelationships()) {
            DescribeSObjectResult child = item.getChildSObject().getDescribe(SObjectDescribeOptions.DEFERRED);
            DescribeFieldResult field = item.getField().getDescribe();
            if (item.isDeprecatedAndHidden() || !child.isQueryable()) {
                continue;
            }
            // Fields that nobody can set are copies of another link, for example Task.AccountId.
            if (!field.isUpdateable() && !field.isCreateable()) {
                continue;
            }
            if (isSystemObject(child.getName()) || OWN_OBJECTS.contains(child.getName())) {
                continue;
            }
            byName.put(child.getName() + '.' + field.getName(), item);
        }
        relationshipCache.put(objectName, byName);
        return byName;
    }

    /** Returns also the relationships that the user cannot see. Use this only for safety checks. */
    public static List<ChildRelationship> allRelationships(String objectName) {
        return relationshipsByName(objectName).values();
    }

    /** Returns what the user can see, in a fixed order, so that pages do not repeat or miss one. */
    public static List<ChildRelationship> childRelationships(String objectName) {
        Map<String, ChildRelationship> byName = relationshipsByName(objectName);
        List<String> names = new List<String>(byName.keySet());
        names.sort();
        List<ChildRelationship> result = new List<ChildRelationship>();
        for (String name : names) {
            if (userCanRead(byName.get(name))) {
                result.add(byName.get(name));
            }
        }
        return result;
    }

    private static Boolean userCanRead(ChildRelationship item) {
        return item.getChildSObject().getDescribe(SObjectDescribeOptions.DEFERRED).isAccessible() &&
            item.getField().getDescribe().isAccessible();
    }

    private static Boolean isSystemObject(String name) {
        for (String ending : SYSTEM_ENDINGS) {
            if (name.endsWith(ending)) {
                return true;
            }
        }
        return false;
    }

    /**
     * Counts linked records. Salesforce permits 100 queries for each request, so the page
     * calls this method again until nextStart is null.
     */
    public static RelationPage relations(String objectName, List<String> ids, Integer start) {
        List<Id> recordIds = checkIds(objectName, ids);
        List<ChildRelationship> all = childRelationships(objectName);
        Integer pageSize = 90 / Math.max(1, recordIds.size());
        RelationPage result = new RelationPage();
        Integer finish = Math.min(all.size(), start + pageSize);
        for (Integer i = start; i < finish; i++) {
            Relation item = count(all[i], recordIds);
            Integer total = 0;
            for (Integer value : item.counts) {
                total += value;
            }
            if (total > 0 || item.problem != null) {
                result.relations.add(item);
            }
        }
        result.nextStart = finish < all.size() ? finish : null;
        return result;
    }

    private static Relation count(ChildRelationship source, List<Id> recordIds) {
        DescribeSObjectResult child = source.getChildSObject().getDescribe(SObjectDescribeOptions.DEFERRED);
        DescribeFieldResult field = source.getField().getDescribe();
        Relation item = new Relation();
        item.objectName = child.getName();
        item.fieldName = field.getName();
        item.label = child.getLabelPlural() + ' (' + field.getLabel() + ')';
        item.canRedirect = field.isUpdateable() && child.isUpdateable();
        try {
            for (Id recordId : recordIds) {
                item.counts.add(
                    Database.countQueryWithBinds(
                        'SELECT COUNT() FROM ' + item.objectName + ' WHERE ' + item.fieldName + ' = :recordId',
                        new Map<String, Object>{ 'recordId' => recordId },
                        AccessLevel.USER_MODE
                    )
                );
            }
        } catch (QueryException error) {
            item.counts.clear();
            item.problem = 'Salesforce does not let the app count these records.';
        }
        return item;
    }

    /** Returns the first 200 linked records. */
    public static List<LinkedRecord> linkedRecords(String objectName, String recordId, String childObject, String childField) {
        Id parentId = checkIds(objectName, new List<String>{ recordId })[0];
        ChildRelationship source = findRelationship(objectName, childObject, childField);
        String nameField = nameFieldOf(source.getChildSObject());
        List<LinkedRecord> result = new List<LinkedRecord>();
        for (SObject record : Database.queryWithBinds(
            'SELECT Id' + (nameField == null ? '' : ', ' + nameField) +
            ' FROM ' + source.getChildSObject().getDescribe().getName() +
            ' WHERE ' + source.getField().getDescribe().getName() + ' = :parentId LIMIT 200',
            new Map<String, Object>{ 'parentId' => parentId },
            AccessLevel.USER_MODE
        )) {
            LinkedRecord item = new LinkedRecord();
            item.id = record.Id;
            item.name = nameField == null ? record.Id : String.valueOf(record.get(nameField));
            result.add(item);
        }
        return result;
    }

    /** Finds a relationship by name. This also stops names that are not in the org. */
    public static ChildRelationship findRelationship(String objectName, String childObject, String childField) {
        ChildRelationship found = relationshipsByName(objectName).get(childObject + '.' + childField);
        if (found == null || !userCanRead(found)) {
            throw new CleanupAccess.AccessException('This link is not available: ' + childObject + '.' + childField);
        }
        return found;
    }

    private static String nameFieldOf(SObjectType objectType) {
        for (SObjectField field : objectType.getDescribe().fields.getMap().values()) {
            DescribeFieldResult info = field.getDescribe();
            if (info.isNameField() && info.isAccessible()) {
                return info.getName();
            }
        }
        return null;
    }
}
