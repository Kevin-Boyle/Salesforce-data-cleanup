@IsTest
private class ScanTest {
    @TestSetup
    static void prepareUser() {
        TestData.makeUser('Cleanup_Administrator');
    }

    private static User administrator() {
        return [SELECT Id FROM User WHERE LastName = 'Cleanup_Administrator' AND Alias = 'cleanup' LIMIT 1];
    }

    private static List<Account> makeAccounts() {
        List<Account> accounts = new List<Account>{
            new Account(Name = 'Acme Inc', Website = 'https://www.acme.com'),
            new Account(Name = 'Acme', Website = 'acme.com'),
            new Account(Name = 'Zenith Foods', Website = 'zenithfoods.com')
        };
        Database.DMLOptions options = new Database.DMLOptions();
        options.DuplicateRuleHeader.allowSave = true;
        Database.insert(accounts, options);
        List<Contact> contacts = new List<Contact>{
            new Contact(LastName = 'Ruiz', FirstName = 'Kate', Email = 'kate@acme.com', AccountId = accounts[0].Id),
            new Contact(LastName = 'Ruiz', FirstName = 'Katherine', Email = 'kate@acme.com', AccountId = accounts[1].Id)
        };
        Database.insert(contacts, options);
        return accounts;
    }

    /** A test can run only one batch step, so this starts each batch directly. */
    private static void scanAll() {
        DateTime start = System.now().addMinutes(-1);
        AccountProfileBatch profiles = new AccountProfileBatch(null);
        profiles.execute(null, (List<Account>) queryAll(profiles.start(null)));
        AccountPairBatch pairs = new AccountPairBatch(start, null);
        pairs.execute(null, (List<Account_Profile__c>) queryAll(pairs.start(null)));
        ContactPairBatch contacts = new ContactPairBatch(null);
        contacts.execute(null, (List<Contact>) queryAll(contacts.start(null)));
    }

    private static List<SObject> queryAll(Database.QueryLocator locator) {
        List<SObject> result = new List<SObject>();
        Database.QueryLocatorIterator items = locator.iterator();
        while (items.hasNext()) {
            result.add(items.next());
        }
        return result;
    }

    @IsTest
    static void findsAccountAndContactPairs() {
        System.runAs(administrator()) {
            List<Account> accounts = makeAccounts();
            Test.startTest();
            scanAll();
            scanAll();
            Test.stopTest();
            Assert.areEqual(3, [SELECT COUNT() FROM Account_Profile__c]);
            List<Duplicate_Pair__c> pairs = [SELECT Pair_Key__c, Strength__c FROM Duplicate_Pair__c WHERE Object_Type__c = 'Account'];
            Assert.areEqual(1, pairs.size());
            Assert.areEqual(PairStore.key(accounts[0].Id, accounts[1].Id), pairs[0].Pair_Key__c);
            Assert.areEqual('Likely', pairs[0].Strength__c);
            Assert.areEqual(1, CleanupController.getPairs('Contact', 'Open', 0).size());
            CleanupController.PairRow row = CleanupController.getPairs('Account', 'Open', 0)[0];
            Assert.isNotNull(row.suggestedId);
            Assert.areEqual(1, CleanupController.getSummary().likelyAccounts);
        }
    }

    @IsTest
    static void keepsADismissedPairDismissed() {
        System.runAs(administrator()) {
            makeAccounts();
            scanAll();
            Id pairId = [SELECT Id FROM Duplicate_Pair__c WHERE Object_Type__c = 'Account'].Id;
            CleanupController.decide(pairId, 'Dismissed');
            scanAll();
            Assert.areEqual('Dismissed', [SELECT Status__c FROM Duplicate_Pair__c WHERE Id = :pairId].Status__c);
        }
    }

    @IsTest
    static void removesAPairThatIsNoLongerFound() {
        System.runAs(administrator()) {
            List<Account> accounts = makeAccounts();
            scanAll();
            update new Account(Id = accounts[1].Id, Name = 'Boreal Shipping', Website = 'boreal.example');
            update new Contact(
                Id = [SELECT Id FROM Contact WHERE AccountId = :accounts[1].Id].Id,
                Email = 'k.ruiz@boreal.example'
            );
            scanAll();
            Assert.areEqual(0, [SELECT COUNT() FROM Duplicate_Pair__c WHERE Object_Type__c = 'Account']);
        }
    }

    @IsTest
    static void givesTheAccountAndPeoplePagesTheirData() {
        System.runAs(administrator()) {
            makeAccounts();
            scanAll();
            AccountsController.Filters filters = new AccountsController.Filters();
            filters.search = 'acme';
            filters.createdDays = 7;
            filters.sortBy = 'name';
            Assert.areEqual(2, AccountsController.getAccounts(filters).total);
            // The app must not use this text as part of the query.
            filters.sortBy = 'Name; DELETE';
            filters.search = '%\' OR Name != \'';
            Assert.areEqual(0, AccountsController.getAccounts(filters).total);
            Assert.areEqual(3, AccountsController.getPeople(7)[0].created);
        }
    }

    @IsTest
    static void startsTheScanAndTheSchedule() {
        System.runAs(administrator()) {
            Test.startTest();
            CleanupController.startScan();
            System.schedule('Cleanup test', '0 0 2 * * ?', new CleanupSchedule());
            Test.stopTest();
            Assert.areEqual(1, [SELECT COUNT() FROM CronTrigger WHERE CronJobDetail.Name = 'Cleanup test']);
        }
    }
}
