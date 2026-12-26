@IsTest
private class ContactMatcherTest {
    private static ContactMatcher.Candidate make(String first, String last, String account, String email) {
        ContactMatcher.Candidate result = new ContactMatcher.Candidate(first, last, account);
        result.addEmail(email);
        return result;
    }

    @IsTest
    static void matchesEmails() {
        Assert.areEqual('Likely', ContactMatcher.compare(
            make('Pat', 'Lee', 'A', 'PAT@acme.com'), make('P', 'Lee', 'B', 'pat@acme.com ')).strength());
        Assert.areEqual('Likely', ContactMatcher.compare(
            make('Pat', 'Lee', 'A', 'pat+news@acme.com'), make('Pat', 'Lee', 'B', 'pat@acme.com')).strength());
        Assert.areEqual('Possible', ContactMatcher.compare(
            make('Pat', 'Lee', 'A', 'pat.lee@acme.com'), make('Pat', 'Lee', 'B', 'patlee@acme.com')).strength());
    }

    @IsTest
    static void sharedMailboxIsNotEvidence() {
        Assert.areEqual(0, ContactMatcher.compare(
            make('Pat', 'Lee', 'A', 'info@acme.com'), make('Sam', 'Roe', 'A', 'info@acme.com')).score);
    }

    @IsTest
    static void matchesNamesOnOneAccountOnly() {
        Assert.areEqual('Possible', ContactMatcher.compare(
            make('Robert', 'Smith', 'A', null), make('Bob', 'Smith', 'A', null)).strength());
        Assert.areEqual('Possible', ContactMatcher.compare(
            make('Lee', 'Pat', 'A', null), make('Pat', 'Lee', 'A', null)).strength());
        Assert.areEqual(0, ContactMatcher.compare(
            make('Robert', 'Smith', 'A', null), make('Robert', 'Smith', 'B', null)).score);
        Assert.areEqual(0, ContactMatcher.compare(
            make('Anna', 'Smith', 'A', null), make('Bob', 'Smith', 'A', null)).score);
    }

    @IsTest
    static void anotherDetailMakesANameMatchLikely() {
        ContactMatcher.Candidate a = make('José', 'O\'Neil', 'A', null);
        ContactMatcher.Candidate b = make('Jose', 'ONeil', 'A', null);
        a.title = 'CTO';
        b.title = 'CTO';
        Assert.areEqual('Likely', ContactMatcher.compare(a, b).strength());
    }

    @IsTest
    static void emptyNamesDoNotMatch() {
        Assert.areEqual(0, ContactMatcher.compare(make(null, null, 'A', null), make(null, null, 'A', null)).score);
        Assert.areEqual(0, ContactMatcher.compare(make(null, 'Lee', 'A', null), make(null, 'Lee', 'A', null)).score);
    }
}
