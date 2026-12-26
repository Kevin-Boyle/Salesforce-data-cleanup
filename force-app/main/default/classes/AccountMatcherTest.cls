@IsTest
private class AccountMatcherTest {
    private static AccountMatcher.Candidate make(String name, String website) {
        return new AccountMatcher.Candidate(name, website);
    }

    private static MatchResult compare(String nameA, String siteA, String nameB, String siteB) {
        MatchResult forward = AccountMatcher.compare(make(nameA, siteA), make(nameB, siteB));
        MatchResult backward = AccountMatcher.compare(make(nameB, siteB), make(nameA, siteA));
        Assert.areEqual(forward.score, backward.score, 'The order of the accounts changed the score');
        Assert.areEqual(forward.isFamily, backward.isFamily);
        return forward;
    }

    @IsTest
    static void findsPairsThatTheOldToolMissed() {
        Assert.areEqual('Likely', compare('IBM', 'us.ibm.com', 'International Business Machines', 'ibm.com').strength());
        Assert.areEqual('Possible', compare('The Boeing Company', 'boeing.com', 'Boeing', 'boeing.co.uk').strength());
        Assert.areEqual('Likely', compare('JPMorgan Chase', 'jpmorganchase.com', 'J.P. Morgan Chase & Co.', 'www.jpmorganchase.com').strength());
        Assert.areEqual('Likely', compare('Acme Co., Inc.', 'acme.com', 'Acme', 'https://acme.com/').strength());
    }

    @IsTest
    static void keepsDifferentCompaniesApart() {
        Assert.areEqual('Weak', compare('Apex Group', 'apexgroup.com', 'Apex Solutions', 'apexsolutions.io').strength());
        Assert.areEqual('Weak', compare('Delta Systems', null, 'Delta Partners', null).strength());
        Assert.areEqual('Weak', compare('Mercury', 'mercury.com', 'Mercury', 'mercuryinsurance.com').strength());
        Assert.areEqual(0, compare('Acme', 'gmail.com', 'Zenith', 'gmail.com').score);
    }

    @IsTest
    static void sameNameWithoutDomainIsPossible() {
        Assert.areEqual('Possible', compare('Initech LLC', null, 'Initech', 'n/a').strength());
    }

    @IsTest
    static void findsPossibleFamilies() {
        Assert.isTrue(compare('Globex', 'globex.com', 'Globex Research', 'research.globex.com').isFamily);
        Assert.isFalse(compare('IBM', 'us.ibm.com', 'International Business Machines', 'ibm.com').isFamily);
        Assert.isFalse(compare('Acme', 'acme.com', 'Acme Inc', 'www.acme.com').isFamily);
    }

    @IsTest
    static void usesOtherEvidence() {
        AccountMatcher.Candidate a = make('Umbrella', null);
        AccountMatcher.Candidate b = make('Umbrella Holdings', null);
        a.phone = AccountMatcher.phoneKey('+1 (415) 555-0100');
        b.phone = AccountMatcher.phoneKey('415.555.0100');
        a.contactDomains.add('umbrella.com');
        b.contactDomains.add('umbrella.com');
        a.linkedIn = AccountMatcher.linkedInKey('https://www.linkedin.com/company/Umbrella/about');
        b.linkedIn = AccountMatcher.linkedInKey('umbrella');
        MatchResult result = AccountMatcher.compare(a, b);
        Assert.areEqual(85, result.score);
        Assert.isTrue(result.isFamily);
        Assert.isNull(AccountMatcher.phoneKey('-'));
        Assert.isNull(AccountMatcher.linkedInKey('n/a'));
    }
}
