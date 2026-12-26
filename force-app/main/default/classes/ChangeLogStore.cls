/**
 * Writes the change log.
 *
 * Users can read the log but cannot edit it, so this class writes it in system mode.
 * It has no sharing because an administrator can restore a merge that another user did.
 * Each caller checks the user's permissions first.
 */
public without sharing class ChangeLogStore {
    public static void add(Change_Log__c log) {
        insert as system log;
    }

    public static void change(Change_Log__c log) {
        update as system log;
    }
}
