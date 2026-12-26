@IsTest
private class ResearchRulesTest {
    @IsTest
    static void comparesPageAddresses() {
        Assert.areEqual('acme.com/about', ResearchRules.pageKey('https://www.Acme.com/about/#team'));
        Assert.areEqual(ResearchRules.pageKey('http://acme.com'), ResearchRules.pageKey('https://www.acme.com/'));
        Assert.isNull(ResearchRules.pageKey('javascript:alert(1)'));
        Assert.isNull(ResearchRules.pageKey(null));
    }

    @IsTest
    static void findsAQuoteOnlyIfThePageHasIt() {
        String page = 'About us.\n\nAcme has  “240 people” in Denver, Colorado.';
        Assert.isTrue(ResearchRules.hasQuote(page, 'Acme has "240 people" in Denver'));
        Assert.isFalse(ResearchRules.hasQuote(page, 'Acme has 2400 people'));
        Assert.isFalse(ResearchRules.hasQuote(page, 'me has 240'));
        Assert.isFalse(ResearchRules.hasQuote(page, '...'));
        Assert.isFalse(ResearchRules.hasQuote(null, 'Acme'));
    }

    @IsTest
    static void acceptsOnlyExactNumbers() {
        Assert.areEqual('1200', ResearchRules.exactNumber(' 1,200 '));
        Assert.areEqual('45000000', ResearchRules.exactNumber('45000000'));
        for (String value : new List<String>{ null, '', '201-500', '1,000+', 'about 250', '0', '1.5', '12,34' }) {
            Assert.isNull(ResearchRules.exactNumber(value), 'Value: ' + value);
        }
        Assert.isTrue(ResearchRules.hasDigit('Revenue was $4 million'));
        Assert.isFalse(ResearchRules.hasDigit('Revenue grew'));
    }

    @IsTest
    static void acceptsOnlyLinkedInCompanyPages() {
        Assert.areEqual(
            'https://www.linkedin.com/company/acme-inc',
            ResearchRules.linkedInPage('https://uk.linkedin.com/company/Acme-Inc/about?x=1')
        );
        Assert.isNull(ResearchRules.linkedInPage('https://www.linkedin.com/in/some-person'));
        Assert.isNull(ResearchRules.linkedInPage('https://linkedin.com.example.org/company/acme'));
        Assert.isNull(ResearchRules.linkedInPage('acme'));
    }
}
