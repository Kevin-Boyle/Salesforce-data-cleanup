/**
 * Checks what the user can do in the app, and reads the settings.
 */
public with sharing class CleanupAccess {
    public class AccessException extends Exception {
    }

    @TestVisible
    private static Boolean reviewerForTest;
    @TestVisible
    private static Boolean administratorForTest;

    public static Boolean isReviewer() {
        return reviewerForTest != null ? reviewerForTest : FeatureManagement.checkPermission('Review_Duplicates');
    }

    public static Boolean isAdministrator() {
        return administratorForTest != null
            ? administratorForTest
            : FeatureManagement.checkPermission('Administer_Cleanup');
    }

    public static Boolean changesAreEnabled() {
        return settings().Changes_Enabled__c == true;
    }

    public static void requireReviewer() {
        if (!isReviewer()) {
            throw new AccessException('You need the Review Duplicates permission to do this.');
        }
    }

    public static void requireAdministrator() {
        if (!isAdministrator()) {
            throw new AccessException('You need the Administer Cleanup permission to do this.');
        }
    }

    /** Call this before each change to customer records. */
    public static void requireChanges() {
        requireReviewer();
        if (!changesAreEnabled()) {
            throw new AccessException('Changes are turned off. An administrator can turn them on in Setup.');
        }
    }

    public static Cleanup_Settings__c settings() {
        Cleanup_Settings__c current = Cleanup_Settings__c.getInstance();
        return current == null ? new Cleanup_Settings__c() : current;
    }

    /** Returns the field name if the object has the field and the user can read it. If not, returns null. */
    public static String readableField(SObjectType objectType, String fieldName) {
        if (String.isBlank(fieldName)) {
            return null;
        }
        SObjectField field = objectType.getDescribe().fields.getMap().get(fieldName.trim());
        return field != null && field.getDescribe().isAccessible() ? field.getDescribe().getName() : null;
    }
}
