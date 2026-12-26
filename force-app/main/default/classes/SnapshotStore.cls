/**
 * Saves the state of records before a change, as a private file on the change log.
 */
public with sharing class SnapshotStore {
    public static void save(Change_Log__c log, MergeService.Snapshot snapshot) {
        ContentVersion file = new ContentVersion(
            Title = 'Snapshot before change',
            PathOnClient = 'snapshot.json',
            VersionData = Blob.valueOf(JSON.serialize(snapshot)),
            FirstPublishLocationId = log.Id
        );
        insert as user file;
        log.Snapshot_Id__c = file.Id;
        ChangeLogStore.change(log);
    }

    public static MergeService.Snapshot read(Change_Log__c log) {
        List<ContentVersion> files = [
            SELECT VersionData
            FROM ContentVersion
            WHERE Id = :log.Snapshot_Id__c
            WITH USER_MODE
        ];
        if (files.isEmpty()) {
            throw new MergeService.MergeException('The snapshot for this change was removed.');
        }
        return (MergeService.Snapshot) JSON.deserialize(
            files[0].VersionData.toString(),
            MergeService.Snapshot.class
        );
    }
}
