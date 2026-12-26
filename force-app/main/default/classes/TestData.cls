/**
 * Makes the user and the records that the tests need.
 */
@IsTest
public class TestData {
    /** Makes a user with the app's permissions. Tests run as this user to check user mode. */
    public static User makeUser(String permissionSetName) {
        Profile adminProfile = [SELECT Id FROM Profile WHERE UserType = 'Standard' AND PermissionsModifyAllData = TRUE LIMIT 1];
        String unique = String.valueOf(Crypto.getRandomLong());
        User result = new User(
            FirstName = 'Test',
            LastName = permissionSetName,
            Alias = 'cleanup',
            Email = 'cleanup@example.com',
            Username = 'cleanup' + unique + '@example.com',
            ProfileId = adminProfile.Id,
            TimeZoneSidKey = 'GMT',
            LocaleSidKey = 'en_US',
            LanguageLocaleKey = 'en_US',
            EmailEncodingKey = 'UTF-8'
        );
        insert result;
        PermissionSet access = [SELECT Id FROM PermissionSet WHERE Name = :permissionSetName LIMIT 1];
        insert new PermissionSetAssignment(AssigneeId = result.Id, PermissionSetId = access.Id);
        return result;
    }

    public static void turnOnChanges() {
        insert new Cleanup_Settings__c(SetupOwnerId = UserInfo.getOrganizationId(), Changes_Enabled__c = true);
    }

    /** Makes a request for a merge with the current versions. */
    public static MergeService.Request requestFor(String objectName, Id masterId, List<String> removeIds) {
        MergeService.Request request = new MergeService.Request();
        request.objectName = objectName;
        request.masterId = masterId;
        request.removeIds = removeIds;
        request.versions = new Map<String, String>();
        List<String> ids = new List<String>{ masterId };
        ids.addAll(removeIds);
        for (RecordReader.RecordData record : RecordReader.records(objectName, ids)) {
            request.versions.put(record.id, record.version);
        }
        request.values = new Map<String, String>();
        request.redirects = new List<MergeService.Redirect>();
        request.linkedObjects = new List<MergeService.LinkedObject>();
        return request;
    }

    public static MergeService.LinkedObject link(String objectName, String fieldName) {
        MergeService.LinkedObject item = new MergeService.LinkedObject();
        item.objectName = objectName;
        item.fieldName = fieldName;
        return item;
    }
}
