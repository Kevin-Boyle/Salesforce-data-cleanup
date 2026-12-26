/**
 * Writes the change log and the settings, and removes old pairs, profiles and research.
 *
 * These are the app's own records. Users can read the log but cannot edit it. A user also
 * cannot delete a pair that a different user's scan made. Thus this class works in system
 * mode without sharing. It never changes customer records. Each caller checks the user's
 * permissions first.
 */
public without sharing class AppStore {
    public static void addLog(Change_Log__c log) {
        insert as system log;
    }

    public static void changeLog(Change_Log__c log) {
        update as system log;
    }

    public static void removePairs(List<Duplicate_Pair__c> pairs) {
        delete as system pairs;
    }

    /** Removes the grade and the research of accounts that a merge removes. */
    public static void removeAccountRecords(List<String> accountIds) {
        delete as system [SELECT Id FROM Account_Profile__c WHERE Account_Id__c IN :accountIds WITH SYSTEM_MODE];
        delete as system [SELECT Id FROM Account_Research__c WHERE Account__c IN :accountIds WITH SYSTEM_MODE];
    }

    public static void saveSettings(Cleanup_Settings__c settings) {
        upsert as system settings;
    }
}
