@IsTest
private class DomainRulesTest {
    @IsTest
    static void getsRegisteredDomain() {
        Assert.areEqual('ibm.com', DomainRules.companyDomain('https://us.ibm.com/products?x=1'));
        Assert.areEqual('boeing.co.uk', DomainRules.companyDomain('WWW.Boeing.co.uk/'));
        Assert.areEqual('acme.com', DomainRules.companyDomain('http://user@shop.acme.com:8080#top'));
        Assert.areEqual('boeing', DomainRules.mainWord('boeing.co.uk'));
    }

    @IsTest
    static void refusesValuesThatAreNotCompanyDomains() {
        List<String> values = new List<String>{ null, '', 'n/a', '-', 'acme', 'co.uk', 'gmail.com',
            'https://www.linkedin.com/company/acme', 'acme.wixsite.com', 'not a site.com', '10.0.0.1' };
        for (String value : values) {
            Assert.isNull(DomainRules.companyDomain(value), 'Value: ' + value);
        }
    }

    @IsTest
    static void getsEmailDomain() {
        Assert.areEqual('acme.com', DomainRules.emailDomain('Pat@mail.ACME.com'));
        Assert.isNull(DomainRules.emailDomain('pat@gmail.com'));
        Assert.isNull(DomainRules.emailDomain('acme.com'));
    }
}
