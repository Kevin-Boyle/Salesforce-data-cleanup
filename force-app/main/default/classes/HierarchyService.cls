/**
 * Puts one account under another account.
 */
public with sharing class HierarchyService {
    private static final Integer MAX_LEVELS = 50;

    /** @param currentParentId the parent that the user saw. The change stops if it is different now. */
    public static void nest(Id childId, Id parentId, Id currentParentId) {
        CleanupAccess.requireChanges();
        RecordReader.checkIds('Account', new List<String>{ childId, parentId });
        Account child = [SELECT Id, Name, ParentId FROM Account WHERE Id = :childId WITH USER_MODE FOR UPDATE];
        if (child.ParentId != currentParentId) {
            throw new MergeService.MergeException('The parent changed after you opened this page. Load it again.');
        }
        checkNoLoop(childId, parentId);
        Account parent = [SELECT Name FROM Account WHERE Id = :parentId WITH USER_MODE];
        update as user new Account(Id = childId, ParentId = parentId);
        ChangeLogStore.add(new Change_Log__c(
            Action__c = 'Nest',
            Status__c = 'Completed',
            Object_Type__c = 'Account',
            Master_Id__c = parentId,
            Summary__c = ('Put ' + child.Name + ' under ' + parent.Name).left(255),
            Details__c = JSON.serialize(
                new Map<String, String>{ 'childId' => childId, 'previousParentId' => currentParentId }
            )
        ));
        List<Duplicate_Pair__c> pairs = [
            SELECT Id
            FROM Duplicate_Pair__c
            WHERE Pair_Key__c = :PairStore.key(childId, parentId)
            WITH USER_MODE
        ];
        for (Duplicate_Pair__c pair : pairs) {
            pair.Status__c = 'Nested';
            pair.Decided_By__c = UserInfo.getUserId();
            pair.Decided_On__c = System.now();
        }
        update as user pairs;
    }

    /** Reads four levels with each query. */
    private static void checkNoLoop(Id childId, Id parentId) {
        Id current = parentId;
        Integer levels = 0;
        while (current != null) {
            if (levels >= MAX_LEVELS) {
                throw new MergeService.MergeException('This account hierarchy has too many levels to check.');
            }
            Account item = [
                SELECT
                    Id, ParentId, Parent.ParentId, Parent.Parent.ParentId, Parent.Parent.Parent.ParentId
                FROM Account
                WHERE Id = :current
                WITH USER_MODE
            ];
            List<Id> path = new List<Id>{
                item.Id,
                item.ParentId,
                item.Parent?.ParentId,
                item.Parent?.Parent?.ParentId
            };
            if (path.contains(childId)) {
                throw new MergeService.MergeException('This change makes the account its own parent.');
            }
            current = item.Parent?.Parent?.Parent?.ParentId;
            levels += 4;
        }
    }
}
