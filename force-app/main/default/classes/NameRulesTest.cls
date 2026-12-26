@IsTest
private class NameRulesTest {
    @IsTest
    static void cleansNames() {
        Assert.areEqual('acme', NameRules.clean('Acme Co., Inc.'));
        Assert.areEqual('boeing', NameRules.clean('The Boeing Company'));
        Assert.areEqual('jp morgan chase', NameRules.clean('J.P. Morgan Chase & Co.'));
        Assert.areEqual('societe generale', NameRules.clean('Société Générale S.A.'));
        Assert.areEqual('apex group', NameRules.clean('Apex Group Ltd'));
        Assert.areEqual('company', NameRules.clean('The Company'));
        Assert.areEqual('', NameRules.clean('  '));
        Assert.areEqual('株式会社', NameRules.clean('株式会社'));
    }

    @IsTest
    static void cleaningTwiceGivesTheSameName() {
        for (String name : new List<String>{ 'The Acme & Co Ltd', 'A.B.C. Corp', 'Co Co Inc', 'The The' }) {
            Assert.areEqual(NameRules.clean(name), NameRules.clean(NameRules.clean(name)), name);
        }
    }

    @IsTest
    static void findsInitialsAndSimilarity() {
        Assert.areEqual('ibm', NameRules.initials('international business machines'));
        Assert.isNull(NameRules.initials('acme tools'));
        Assert.areEqual(1, NameRules.similarity('jpmorgan chase', 'jp morgan chase'));
        Assert.areEqual(0, NameRules.similarity('', 'acme'));
        Assert.isTrue(NameRules.isNameInside('globex', 'globex research'));
        Assert.isFalse(NameRules.isNameInside('globex', 'globexia'));
    }

    @IsTest
    static void replacesEveryAccent() {
        Assert.areEqual('aaaaaaceeeeiiiinoooooouuuuyyszcrgslnszzaecou',
            NameRules.removeAccents('àáâãäåçèéêëìíîïñòóôõöøùúûüýÿšžčřğşłńśźżąęćőű'));
    }
}
