/**
 * Finds accounts that have linked records, before a deletion.
 *
 * This reads in system mode without sharing. If it did not, a user could delete an account
 * that has records which this user cannot see. The result has only the account IDs that the
 * user sent. It does not show any data from the linked records.
 */
public without sharing class LinkCheck {
    private static final Integer ROWS = 1000;

    public static Set<Id> findLinked(List<Id> accountIds) {
        Set<Id> remaining = new Set<Id>(accountIds);
        Set<Id> linked = new Set<Id>();
        for (Schema.ChildRelationship item : RecordReader.allRelationships('Account')) {
            String childName = item.getChildSObject().getDescribe(SObjectDescribeOptions.DEFERRED).getName();
            String fieldName = item.getField().getDescribe().getName();
            Integer found = ROWS;
            // One account can fill all the rows, so read again until the result is not full.
            while (found == ROWS && !remaining.isEmpty()) {
                List<SObject> records = read(childName, fieldName, remaining);
                found = records.size();
                for (SObject record : records) {
                    linked.add((Id) record.get(fieldName));
                }
                remaining.removeAll(linked);
            }
        }
        return linked;
    }

    /** If the app cannot check an object, it stops. A wrong deletion is worse than no deletion. */
    private static List<SObject> read(String childName, String fieldName, Set<Id> accountIds) {
        if (Limits.getQueries() > Limits.getLimitQueries() - 5) {
            throw new MergeService.MergeException(
                'This org has too many objects that link to accounts for the app to check them all.'
            );
        }
        try {
            // The names come from Salesforce, not from the user.
            return Database.queryWithBinds(
                'SELECT ' + fieldName + ' FROM ' + childName + ' WHERE ' + fieldName + ' IN :accountIds LIMIT ' + ROWS,
                new Map<String, Object>{ 'accountIds' => accountIds },
                AccessLevel.SYSTEM_MODE
            );
        } catch (QueryException error) {
            throw new MergeService.MergeException('The app could not check ' + childName + ' records.');
        }
    }
}
