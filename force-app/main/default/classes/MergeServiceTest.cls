@IsTest
private class MergeServiceTest {
    @TestSetup
    static void prepareUser() {
        User reviewer = TestData.makeUser('Cleanup_Administrator');
        System.runAs(reviewer) {
            TestData.turnOnChanges();
        }
    }

    private static User reviewer() {
        return [SELECT Id FROM User WHERE LastName = 'Cleanup_Administrator' AND Alias = 'cleanup' LIMIT 1];
    }

    private static List<Account> makeAccounts() {
        List<Account> accounts = new List<Account>{
            new Account(Name = 'Northwind Turbines', Phone = '111'),
            new Account(Name = 'Northwind Turbines Inc', Phone = '222', Website = 'northwind.example'),
            new Account(Name = 'Other Company')
        };
        // The org can have a duplicate rule that stops these records.
        Database.DMLOptions options = new Database.DMLOptions();
        options.DuplicateRuleHeader.allowSave = true;
        Database.insert(accounts, options);
        return accounts;
    }

    @IsTest
    static void mergesAndRestores() {
        System.runAs(reviewer()) {
            List<Account> accounts = makeAccounts();
            Id keepId = accounts[0].Id;
            Id removeId = accounts[1].Id;
            Contact stays = new Contact(LastName = 'Stays', AccountId = removeId);
            Contact redirected = new Contact(LastName = 'Redirected', AccountId = removeId);
            insert new List<Contact>{ stays, redirected };
            insert new Opportunity(
                Name = 'Deal', AccountId = removeId, StageName = 'Prospecting', CloseDate = System.today()
            );
            insert new Duplicate_Pair__c(
                Object_Type__c = 'Account', Record_A__c = keepId, Record_B__c = removeId,
                Pair_Key__c = PairStore.key(keepId, removeId), Score__c = 90, Strength__c = 'Likely', Status__c = 'Open'
            );

            MergeService.Request request = TestData.requestFor('Account', keepId, new List<String>{ removeId });
            request.values.put('Website', 'northwind.example');
            request.values.put('Phone', '333');
            request.linkedObjects.add(TestData.link('Contact', 'AccountId'));
            request.linkedObjects.add(TestData.link('Opportunity', 'AccountId'));
            MergeService.Redirect redirect = new MergeService.Redirect();
            redirect.objectName = 'Contact';
            redirect.fieldName = 'AccountId';
            redirect.recordId = redirected.Id;
            redirect.newParentId = accounts[2].Id;
            request.redirects.add(redirect);

            Test.startTest();
            // The page sends text, so this test does the same.
            Id logId = CleanupController.prepareMerge(JSON.serialize(request));
            MergeService.Outcome outcome = CleanupController.commitMerge(logId);
            Assert.isTrue(outcome.success, outcome.message);
            Assert.areEqual(0, [SELECT COUNT() FROM Account WHERE Id = :removeId]);
            Account kept = [SELECT Phone, Website FROM Account WHERE Id = :keepId];
            Assert.areEqual('333', kept.Phone);
            Assert.areEqual('northwind.example', kept.Website);
            Assert.areEqual(keepId, [SELECT AccountId FROM Contact WHERE Id = :stays.Id].AccountId);
            Assert.areEqual(accounts[2].Id, [SELECT AccountId FROM Contact WHERE Id = :redirected.Id].AccountId);
            Assert.areEqual('Merged', [SELECT Status__c FROM Duplicate_Pair__c LIMIT 1].Status__c);
            Assert.areEqual('Completed', [SELECT Status__c FROM Change_Log__c WHERE Id = :logId].Status__c);

            // A person changes one field after the merge. The restore must keep that change.
            update new Account(Id = keepId, Phone = '444');
            RestoreService.Result restored = CleanupController.restoreMerge(logId);
            Test.stopTest();

            Assert.isTrue(restored.success, String.join(restored.notes, ' '));
            Assert.areEqual(3, restored.movedBack);
            Assert.areEqual(1, [SELECT COUNT() FROM Account WHERE Id = :removeId]);
            Assert.areEqual(2, [SELECT COUNT() FROM Contact WHERE AccountId = :removeId]);
            Assert.areEqual(1, [SELECT COUNT() FROM Opportunity WHERE AccountId = :removeId]);
            kept = [SELECT Phone, Website FROM Account WHERE Id = :keepId];
            Assert.areEqual('444', kept.Phone);
            Assert.isNull(kept.Website);
        }
    }

    @IsTest
    static void stopsIfARecordChanged() {
        System.runAs(reviewer()) {
            List<Account> accounts = makeAccounts();
            MergeService.Request request = TestData.requestFor(
                'Account', accounts[0].Id, new List<String>{ accounts[1].Id }
            );
            request.versions.put(accounts[1].Id, '1');
            try {
                MergeService.prepare(request);
                Assert.fail('The merge must stop');
            } catch (MergeService.MergeException error) {
                Assert.isTrue(error.getMessage().contains('changed'));
            }
            Assert.areEqual(3, [SELECT COUNT() FROM Account]);
        }
    }

    @IsTest
    static void changesNothingIfOnePartFails() {
        System.runAs(reviewer()) {
            List<Account> accounts = makeAccounts();
            MergeService.Request request = TestData.requestFor(
                'Account', accounts[0].Id, new List<String>{ accounts[1].Id }
            );
            request.values.put('Phone', '333');
            // An account cannot be below a record that the merge removes.
            request.values.put('ParentId', accounts[1].Id);
            Id logId = MergeService.prepare(request);
            MergeService.Outcome outcome = MergeService.commitMerge(logId);
            Assert.isFalse(outcome.success);
            Assert.areEqual(3, [SELECT COUNT() FROM Account]);
            Assert.areEqual('111', [SELECT Phone FROM Account WHERE Id = :accounts[0].Id].Phone);
            Assert.areEqual('Failed', [SELECT Status__c FROM Change_Log__c WHERE Id = :logId].Status__c);
        }
    }

    @IsTest
    static void oneMergeRunsOnlyOnce() {
        System.runAs(reviewer()) {
            List<Account> accounts = makeAccounts();
            Id logId = MergeService.prepare(
                TestData.requestFor('Account', accounts[0].Id, new List<String>{ accounts[1].Id })
            );
            Assert.isTrue(MergeService.commitMerge(logId).success);
            try {
                MergeService.commitMerge(logId);
                Assert.fail('The second call must stop');
            } catch (MergeService.MergeException error) {
                Assert.isTrue(error.getMessage().contains('already ran'));
            }
        }
    }

    @IsTest
    static void mergesContacts() {
        System.runAs(reviewer()) {
            Account parent = makeAccounts()[0];
            List<Contact> contacts = new List<Contact>{
                new Contact(LastName = 'Ruiz', FirstName = 'Kate', AccountId = parent.Id),
                new Contact(LastName = 'Ruiz', FirstName = 'Katherine', AccountId = parent.Id)
            };
            Database.DMLOptions options = new Database.DMLOptions();
            options.DuplicateRuleHeader.allowSave = true;
            Database.insert(contacts, options);
            Id logId = MergeService.prepare(
                TestData.requestFor('Contact', contacts[0].Id, new List<String>{ contacts[1].Id })
            );
            MergeService.Outcome outcome = MergeService.commitMerge(logId);
            Assert.isTrue(outcome.success, outcome.message);
            Assert.areEqual(1, [SELECT COUNT() FROM Contact]);
        }
    }

    @IsTest
    static void changesMustBeTurnedOn() {
        System.runAs(reviewer()) {
            delete [SELECT Id FROM Cleanup_Settings__c];
            List<Account> accounts = makeAccounts();
            try {
                MergeService.prepare(
                    TestData.requestFor('Account', accounts[0].Id, new List<String>{ accounts[1].Id })
                );
                Assert.fail('The merge must stop');
            } catch (CleanupAccess.AccessException error) {
                Assert.isTrue(error.getMessage().contains('turned off'));
            }
        }
    }

    @IsTest
    static void nestsAndFindsLoops() {
        System.runAs(reviewer()) {
            List<Account> accounts = makeAccounts();
            HierarchyService.nest(accounts[1].Id, accounts[0].Id, null);
            HierarchyService.nest(accounts[2].Id, accounts[1].Id, null);
            Assert.areEqual(accounts[0].Id, [SELECT ParentId FROM Account WHERE Id = :accounts[1].Id].ParentId);
            try {
                HierarchyService.nest(accounts[0].Id, accounts[2].Id, null);
                Assert.fail('The loop must stop');
            } catch (MergeService.MergeException error) {
                Assert.isTrue(error.getMessage().contains('its own parent'));
            }
        }
    }

    @IsTest
    static void deletesOnlyAccountsWithNoLinkedRecords() {
        System.runAs(reviewer()) {
            List<Account> accounts = makeAccounts();
            insert new Contact(LastName = 'Linked', AccountId = accounts[0].Id);
            AccountActions.Result result = AccountsController.removeAccounts(
                new List<Id>{ accounts[0].Id, accounts[1].Id }
            );
            Assert.areEqual(1, result.changed);
            Assert.areEqual(1, result.notes.size());
            Assert.areEqual(1, [SELECT COUNT() FROM Account WHERE Id = :accounts[0].Id]);
            Assert.areEqual(0, [SELECT COUNT() FROM Account WHERE Id = :accounts[1].Id]);
            Id logId = [SELECT Id FROM Change_Log__c WHERE Action__c = 'Delete'].Id;
            Assert.isTrue(RestoreService.restore(logId).success);
            Assert.areEqual(1, [SELECT COUNT() FROM Account WHERE Id = :accounts[1].Id]);
        }
    }
}
