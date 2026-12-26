/**
 * Gives the app pages their data, and starts the actions that users choose.
 */
public with sharing class CleanupController {
    private static final Integer PAGE_SIZE = 50;
    private static final List<String> SCAN_CLASSES = new List<String>{
        'AccountProfileBatch', 'AccountPairBatch', 'ContactPairBatch'
    };

    public class Summary {
        @AuraEnabled
        public Boolean canReview;
        @AuraEnabled
        public Boolean canAdminister;
        @AuraEnabled
        public Boolean changesEnabled;
        @AuraEnabled
        public Boolean scanIsRunning;
        @AuraEnabled
        public DateTime lastScan;
        @AuraEnabled
        public Integer likelyAccounts;
        @AuraEnabled
        public Integer likelyContacts;
        @AuraEnabled
        public Integer newAccounts7;
        @AuraEnabled
        public Integer newAccounts30;
        @AuraEnabled
        public Map<String, Integer> grades = new Map<String, Integer>();
    }

    public class PairSide {
        @AuraEnabled
        public String id;
        @AuraEnabled
        public String name;
        @AuraEnabled
        public String detail;
        @AuraEnabled
        public String owner;
        @AuraEnabled
        public String creator;
        @AuraEnabled
        public DateTime created;
        @AuraEnabled
        public String grade;
        @AuraEnabled
        public Integer linkedCount;
        @AuraEnabled
        public String parentId;
        @AuraEnabled
        public String parentName;
    }

    public class PairRow {
        @AuraEnabled
        public String id;
        @AuraEnabled
        public Integer score;
        @AuraEnabled
        public String strength;
        @AuraEnabled
        public List<String> reasons;
        @AuraEnabled
        public Boolean isFamily;
        @AuraEnabled
        public String status;
        @AuraEnabled
        public PairSide first;
        @AuraEnabled
        public PairSide second;
        /** The record that the app suggests to keep, and why. */
        @AuraEnabled
        public String suggestedId;
        @AuraEnabled
        public String suggestedReason;
    }

    @AuraEnabled
    public static Summary getSummary() {
        try {
            Summary result = new Summary();
            result.canReview = CleanupAccess.isReviewer();
            result.canAdminister = CleanupAccess.isAdministrator();
            result.changesEnabled = CleanupAccess.changesAreEnabled();
            result.scanIsRunning = scanIsRunning();
            result.likelyAccounts = countLikely('Account');
            result.likelyContacts = countLikely('Contact');
            DateTime week = System.now().addDays(-7);
            DateTime month = System.now().addDays(-30);
            result.newAccounts7 = [SELECT COUNT() FROM Account WHERE CreatedDate >= :week WITH USER_MODE];
            result.newAccounts30 = [SELECT COUNT() FROM Account WHERE CreatedDate >= :month WITH USER_MODE];
            for (AggregateResult row : [
                SELECT Grade__c grade, COUNT(Id) total, MAX(Last_Scanned__c) latest
                FROM Account_Profile__c
                WITH USER_MODE
                GROUP BY Grade__c
            ]) {
                result.grades.put((String) row.get('grade'), (Integer) row.get('total'));
                DateTime latest = (DateTime) row.get('latest');
                if (result.lastScan == null || latest > result.lastScan) {
                    result.lastScan = latest;
                }
            }
            return result;
        } catch (Exception error) {
            throw pageError(error);
        }
    }

    private static Integer countLikely(String objectType) {
        return [
            SELECT COUNT()
            FROM Duplicate_Pair__c
            WHERE Object_Type__c = :objectType AND Status__c = 'Open' AND Strength__c = 'Likely'
            WITH USER_MODE
        ];
    }

    @AuraEnabled
    public static List<PairRow> getPairs(String objectType, String status, Integer pageNumber) {
        try {
            RecordReader.typeOf(objectType);
            Integer skip = PAGE_SIZE * Math.max(0, pageNumber);
            List<Duplicate_Pair__c> pairs = [
                SELECT Id, Record_A__c, Record_B__c, Score__c, Strength__c, Reasons__c, Is_Family__c, Status__c
                FROM Duplicate_Pair__c
                WHERE Object_Type__c = :objectType AND Status__c = :status
                WITH USER_MODE
                ORDER BY Score__c DESC, Pair_Key__c
                LIMIT :PAGE_SIZE
                OFFSET :skip
            ];
            Set<String> ids = new Set<String>();
            for (Duplicate_Pair__c pair : pairs) {
                ids.add(pair.Record_A__c);
                ids.add(pair.Record_B__c);
            }
            Map<String, PairSide> sides = objectType == 'Account' ? accountSides(ids) : contactSides(ids);
            List<PairRow> rows = new List<PairRow>();
            for (Duplicate_Pair__c pair : pairs) {
                PairSide first = sides.get(pair.Record_A__c);
                PairSide second = sides.get(pair.Record_B__c);
                // Do not show a pair if the user cannot see both records.
                if (first != null && second != null) {
                    rows.add(toRow(pair, first, second));
                }
            }
            return rows;
        } catch (Exception error) {
            throw pageError(error);
        }
    }

    private static PairRow toRow(Duplicate_Pair__c pair, PairSide first, PairSide second) {
        PairRow row = new PairRow();
        row.id = pair.Id;
        row.score = pair.Score__c.intValue();
        row.strength = pair.Strength__c;
        row.reasons = String.isBlank(pair.Reasons__c) ? new List<String>() : pair.Reasons__c.split('\n');
        row.isFamily = pair.Is_Family__c;
        row.status = pair.Status__c;
        row.first = first;
        row.second = second;
        if (first.linkedCount != second.linkedCount) {
            row.suggestedId = first.linkedCount > second.linkedCount ? first.id : second.id;
            row.suggestedReason = 'It has more linked records';
        } else if (first.grade != second.grade && first.grade != null && second.grade != null) {
            // A comes before F, so the lower letter is the better grade.
            row.suggestedId = first.grade.compareTo(second.grade) < 0 ? first.id : second.id;
            row.suggestedReason = 'It has a better grade';
        } else {
            row.suggestedId = first.created <= second.created ? first.id : second.id;
            row.suggestedReason = 'It is older';
        }
        return row;
    }

    private static Map<String, PairSide> accountSides(Set<String> ids) {
        Map<String, PairSide> result = new Map<String, PairSide>();
        for (Account item : [
            SELECT Id, Name, Website, Owner.Name, CreatedBy.Name, CreatedDate, ParentId, Parent.Name
            FROM Account
            WHERE Id IN :ids
            WITH USER_MODE
        ]) {
            PairSide side = new PairSide();
            side.id = item.Id;
            side.name = item.Name;
            side.detail = item.Website;
            side.owner = item.Owner.Name;
            side.creator = item.CreatedBy.Name;
            side.created = item.CreatedDate;
            side.parentId = item.ParentId;
            side.parentName = item.Parent?.Name;
            side.linkedCount = 0;
            result.put(item.Id, side);
        }
        for (Account_Profile__c profile : [
            SELECT Account_Id__c, Grade__c, Contact_Count__c, Opportunity_Count__c
            FROM Account_Profile__c
            WHERE Account_Id__c IN :ids
            WITH USER_MODE
        ]) {
            PairSide side = result.get(profile.Account_Id__c);
            if (side != null) {
                side.grade = profile.Grade__c;
                side.linkedCount = (profile.Contact_Count__c + profile.Opportunity_Count__c).intValue();
            }
        }
        return result;
    }

    private static Map<String, PairSide> contactSides(Set<String> ids) {
        Map<String, PairSide> result = new Map<String, PairSide>();
        for (Contact item : [
            SELECT Id, Name, Email, Account.Name, Owner.Name, CreatedBy.Name, CreatedDate
            FROM Contact
            WHERE Id IN :ids
            WITH USER_MODE
        ]) {
            PairSide side = new PairSide();
            side.id = item.Id;
            side.name = item.Name;
            side.detail = item.Email;
            side.parentName = item.Account?.Name;
            side.owner = item.Owner.Name;
            side.creator = item.CreatedBy.Name;
            side.created = item.CreatedDate;
            side.linkedCount = 0;
            result.put(item.Id, side);
        }
        return result;
    }

    /** Saves a decision that does not change customer records. */
    @AuraEnabled
    public static void decide(Id pairId, String status) {
        try {
            CleanupAccess.requireReviewer();
            if (!new Set<String>{ 'Open', 'Later', 'Dismissed' }.contains(status)) {
                throw new CleanupAccess.AccessException('This status is not permitted: ' + status);
            }
            update as user new Duplicate_Pair__c(
                Id = pairId,
                Status__c = status,
                Decided_By__c = status == 'Open' ? null : UserInfo.getUserId(),
                Decided_On__c = status == 'Open' ? null : System.now()
            );
        } catch (Exception error) {
            throw pageError(error);
        }
    }

    @AuraEnabled
    public static void nest(Id childId, Id parentId, Id currentParentId) {
        try {
            HierarchyService.nest(childId, parentId, currentParentId);
        } catch (Exception error) {
            throw pageError(error);
        }
    }

    @AuraEnabled
    public static void startScan() {
        try {
            CleanupAccess.requireAdministrator();
            if (scanIsRunning()) {
                throw new CleanupAccess.AccessException('A scan is already running.');
            }
            Database.executeBatch(new AccountProfileBatch(null), AccountProfileBatch.STEP_SIZE);
        } catch (Exception error) {
            throw pageError(error);
        }
    }

    private static Boolean scanIsRunning() {
        return [
            SELECT COUNT()
            FROM AsyncApexJob
            WHERE
                ApexClass.Name IN :SCAN_CLASSES
                AND JobType = 'BatchApex'
                AND Status IN ('Holding', 'Queued', 'Preparing', 'Processing')
        ] > 0;
    }

    @AuraEnabled
    public static List<RecordReader.FieldInfo> getFields(String objectName) {
        try {
            CleanupAccess.requireReviewer();
            return RecordReader.fields(objectName);
        } catch (Exception error) {
            throw pageError(error);
        }
    }

    @AuraEnabled
    public static List<RecordReader.RecordData> getRecords(String objectName, List<String> ids) {
        try {
            CleanupAccess.requireReviewer();
            return RecordReader.records(objectName, ids);
        } catch (Exception error) {
            throw pageError(error);
        }
    }

    @AuraEnabled
    public static RecordReader.RelationPage getRelations(String objectName, List<String> ids, Integer start) {
        try {
            CleanupAccess.requireReviewer();
            return RecordReader.relations(objectName, ids, start);
        } catch (Exception error) {
            throw pageError(error);
        }
    }

    @AuraEnabled
    public static List<RecordReader.LinkedRecord> getLinkedRecords(
        String objectName,
        String recordId,
        String childObject,
        String childField
    ) {
        try {
            CleanupAccess.requireReviewer();
            return RecordReader.linkedRecords(objectName, recordId, childObject, childField);
        } catch (Exception error) {
            throw pageError(error);
        }
    }

    @AuraEnabled
    public static Id prepareMerge(String requestText) {
        try {
            return MergeService.prepare((MergeService.Request) JSON.deserialize(requestText, MergeService.Request.class));
        } catch (Exception error) {
            throw pageError(error);
        }
    }

    @AuraEnabled
    public static MergeService.Outcome commitMerge(Id logId) {
        try {
            return MergeService.commitMerge(logId);
        } catch (Exception error) {
            throw pageError(error);
        }
    }

    @AuraEnabled
    public static RestoreService.Result restoreMerge(Id logId) {
        try {
            return RestoreService.restore(logId);
        } catch (Exception error) {
            throw pageError(error);
        }
    }

    @AuraEnabled
    public static List<Change_Log__c> getLog() {
        try {
            return [
                SELECT Id, Name, Action__c, Status__c, Object_Type__c, Summary__c, CreatedDate, CreatedBy.Name
                FROM Change_Log__c
                WITH USER_MODE
                ORDER BY CreatedDate DESC
                LIMIT 200
            ];
        } catch (Exception error) {
            throw pageError(error);
        }
    }

    private static AuraHandledException pageError(Exception error) {
        AuraHandledException result = new AuraHandledException(error.getMessage());
        result.setMessage(error.getMessage());
        return result;
    }
}
