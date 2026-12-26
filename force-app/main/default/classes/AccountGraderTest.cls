@IsTest
private class AccountGraderTest {
    private static AccountGrader.Input full() {
        AccountGrader.Input value = new AccountGrader.Input();
        value.website = 'acme.com';
        value.industry = 'Manufacturing';
        value.employees = 250;
        value.city = 'Boston';
        value.country = 'United States';
        value.description = 'Makes anvils';
        value.linkedIn = 'linkedin.com/company/acme';
        value.type = 'Customer';
        value.ownerIsActive = true;
        value.contactsWithEmail = 2;
        value.hasRecentActivity = true;
        return value;
    }

    @IsTest
    static void completeAccountGetsA() {
        AccountGrader.Grade grade = AccountGrader.grade(full());
        Assert.areEqual(100, grade.total());
        Assert.areEqual('A', grade.letter);
        Assert.areEqual(0, grade.missing.size());
    }

    @IsTest
    static void placeholdersGetNoPoints() {
        AccountGrader.Input value = full();
        value.website = 'n/a';
        value.industry = 'Unknown';
        value.description = '-';
        value.city = 'TBD';
        AccountGrader.Grade grade = AccountGrader.grade(value);
        Assert.areEqual(50, grade.total());
        Assert.areEqual('D', grade.letter, 'No valid domain limits the grade to D');
        Assert.areEqual(4, grade.missing.size());
    }

    @IsTest
    static void emptyAccountGetsF() {
        AccountGrader.Grade grade = AccountGrader.grade(new AccountGrader.Input());
        Assert.areEqual(0, grade.total());
        Assert.areEqual('F', grade.letter);
        Assert.areEqual(10, grade.missing.size());
    }

    @IsTest
    static void usesTheGradeLimits() {
        Assert.areEqual('A', AccountGrader.letterFor(85, true));
        Assert.areEqual('B', AccountGrader.letterFor(84, true));
        Assert.areEqual('B', AccountGrader.letterFor(70, true));
        Assert.areEqual('C', AccountGrader.letterFor(69, true));
        Assert.areEqual('C', AccountGrader.letterFor(50, true));
        Assert.areEqual('D', AccountGrader.letterFor(49, true));
        Assert.areEqual('D', AccountGrader.letterFor(30, true));
        Assert.areEqual('F', AccountGrader.letterFor(29, true));
        Assert.areEqual('D', AccountGrader.letterFor(75, false));
    }

    @IsTest
    static void findsPlaceholders() {
        for (String value : new List<String>{ null, '', ' ', '-', 'N/A', 'n.a.', 'none', '0000', 'zzzzzz', '???' }) {
            Assert.isTrue(ValueRules.isPlaceholder(value), 'Value: ' + value);
        }
        for (String value : new List<String>{ 'Acme', '3M', '415-555-0100', '株式会社' }) {
            Assert.isFalse(ValueRules.isPlaceholder(value), 'Value: ' + value);
        }
    }
}
