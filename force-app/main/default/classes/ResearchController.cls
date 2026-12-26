/**
 * Gives the Research page its data, and starts the actions that users choose there.
 */
public with sharing class ResearchController {
    public class RunRow {
        @AuraEnabled
        public String id;
        @AuraEnabled
        public String status;
        @AuraEnabled
        public String message;
        @AuraEnabled
        public Integer accounts;
        @AuraEnabled
        public Integer completed;
        @AuraEnabled
        public Decimal cost;
        @AuraEnabled
        public Decimal spendingLimit;
        @AuraEnabled
        public DateTime started;
        /** The accounts that have no result, and why. */
        @AuraEnabled
        public List<String> notes = new List<String>();
    }

    @AuraEnabled
    public static ResearchService.Plan planResearch(List<Id> accountIds) {
        try {
            return ResearchService.plan(accountIds);
        } catch (Exception error) {
            throw pageError(error);
        }
    }

    @AuraEnabled
    public static Id startResearch(List<Id> accountIds, Decimal spendingLimit) {
        try {
            return ResearchService.start(accountIds, spendingLimit);
        } catch (Exception error) {
            throw pageError(error);
        }
    }

    @AuraEnabled
    public static void stopResearch(Id runId) {
        try {
            ResearchService.stop(runId);
        } catch (Exception error) {
            throw pageError(error);
        }
    }

    /** Returns the latest run that this user started, or null. */
    @AuraEnabled
    public static RunRow getLatestRun() {
        try {
            List<Research_Run__c> runs = [
                SELECT Id, Status__c, Message__c, Account_Count__c, Cost__c, Limit__c, CreatedDate
                FROM Research_Run__c
                WHERE CreatedById = :UserInfo.getUserId()
                WITH USER_MODE
                ORDER BY CreatedDate DESC
                LIMIT 1
            ];
            if (runs.isEmpty()) {
                return null;
            }
            Research_Run__c run = runs[0];
            RunRow row = new RunRow();
            row.id = run.Id;
            row.status = run.Status__c;
            row.message = run.Message__c;
            row.accounts = run.Account_Count__c.intValue();
            row.cost = run.Cost__c;
            row.spendingLimit = run.Limit__c;
            row.started = run.CreatedDate;
            row.completed = 0;
            for (Account_Research__c item : [
                SELECT Account__r.Name, Status__c, Message__c
                FROM Account_Research__c
                WHERE Run__c = :run.Id AND Status__c NOT IN ('Waiting', 'Search')
                WITH USER_MODE
            ]) {
                row.completed++;
                if (item.Status__c == 'Failed') {
                    row.notes.add(item.Account__r.Name + ': ' + item.Message__c);
                }
            }
            return row;
        } catch (Exception error) {
            throw pageError(error);
        }
    }

    @AuraEnabled
    public static ResearchReview.ReviewPage getResearch(Integer pageNumber) {
        try {
            return ResearchReview.read(pageNumber);
        } catch (Exception error) {
            throw pageError(error);
        }
    }

    @AuraEnabled
    public static void approveValues(Id researchId, List<ResearchReview.Decision> decisions) {
        try {
            ResearchReview.approve(researchId, decisions);
        } catch (Exception error) {
            throw pageError(error);
        }
    }

    @AuraEnabled
    public static void rejectValues(Id researchId, List<String> valueIds) {
        try {
            ResearchReview.reject(researchId, valueIds);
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
