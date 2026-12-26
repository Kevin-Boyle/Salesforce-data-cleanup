/**
 * Compares two accounts and gives points for each piece of evidence.
 * The points are starting values. Test them on pairs that a person has labelled.
 */
public with sharing class AccountMatcher {
    public static final Decimal SIMILAR_NAME = 0.85;

    public class Candidate {
        public String name;
        public String cleanName;
        public String initials;
        public String host;
        public String domain;
        public String mainWord;
        public String phone;
        public String linkedIn;
        public String city;
        public String country;
        public Set<String> contactDomains = new Set<String>();

        public Candidate(String name, String website) {
            this.name = name;
            this.cleanName = NameRules.clean(name);
            this.initials = NameRules.initials(this.cleanName);
            this.host = DomainRules.host(website);
            this.domain = DomainRules.companyDomain(website);
            this.mainWord = DomainRules.mainWord(website);
        }
    }

    public static MatchResult compare(Candidate a, Candidate b) {
        MatchResult result = new MatchResult();
        Boolean hasLink = false;

        if (isSame(a.domain, b.domain)) {
            result.add(50, 'Same domain: ' + a.domain);
            hasLink = true;
        } else if (isSame(a.mainWord, b.mainWord) && a.mainWord.length() > 2) {
            result.add(15, 'Similar domains: ' + a.domain + ' and ' + b.domain);
            hasLink = true;
        }
        if (isSame(a.linkedIn, b.linkedIn)) {
            result.add(50, 'Same LinkedIn company page');
            hasLink = true;
        }

        if (isSame(a.cleanName, b.cleanName)) {
            result.add(40, 'Same name after removing legal endings');
        } else if (NameRules.similarity(a.cleanName, b.cleanName) >= SIMILAR_NAME) {
            result.add(25, 'Very similar names');
        } else if (isInitials(a, b) || isInitials(b, a)) {
            result.add(20, 'One name is the initials of the other');
        }

        String shared = firstShared(a, b);
        if (shared != null) {
            result.add(20, 'Contacts on both accounts use ' + shared);
            hasLink = true;
        }
        if (isSame(a.phone, b.phone)) {
            result.add(15, 'Same main phone number');
            hasLink = true;
        }
        if (isSame(a.city, b.city) && isSame(a.country, b.country)) {
            result.add(5, 'Same city and country');
        }
        if (!hasLink && a.domain != null && b.domain != null) {
            result.add(-25, 'Different domains: ' + a.domain + ' and ' + b.domain);
        }

        if (!String.isBlank(a.country) && !String.isBlank(b.country) && a.country != b.country) {
            result.reasons.add('Check before you merge: the countries are different');
        }

        result.isFamily = isFamily(a, b, hasLink);
        if (result.isFamily) {
            result.reasons.add('These accounts can be a parent company and a part of it');
        }
        result.finish();
        return result;
    }

    private static Boolean isInitials(Candidate shortName, Candidate longName) {
        return longName.initials != null && shortName.cleanName == longName.initials;
    }

    private static Boolean isFamily(Candidate a, Candidate b, Boolean hasLink) {
        if (NameRules.isNameInside(a.cleanName, b.cleanName)) {
            return true;
        }
        // Two hosts of one domain are a sign only when the names are different.
        return hasLink && isSame(a.domain, b.domain) && a.host != b.host
            && a.cleanName != b.cleanName && !isInitials(a, b) && !isInitials(b, a);
    }

    private static String firstShared(Candidate a, Candidate b) {
        for (String domain : a.contactDomains) {
            if (b.contactDomains.contains(domain)) {
                return domain;
            }
        }
        return null;
    }

    private static Boolean isSame(String a, String b) {
        return !String.isBlank(a) && a == b;
    }

    /** Keeps the last ten digits, so a country code does not hide a match. */
    public static String phoneKey(String phone) {
        if (String.isBlank(phone)) {
            return null;
        }
        String digits = phone.replaceAll('[^0-9]', '');
        return digits.length() < 7 ? null : digits.right(10);
    }

    /** Returns the company name in a LinkedIn address, or a LinkedIn company number. */
    public static String linkedInKey(String value) {
        if (String.isBlank(value)) {
            return null;
        }
        String key = value.trim().toLowerCase();
        if (key.contains('/company/')) {
            key = key.substringAfter('/company/').replaceFirst('[/?#].*$', '');
        }
        return Pattern.matches('[\\p{L}\\p{N}%_-]{2,}', key) && !ValueRules.isPlaceholder(key) ? key : null;
    }
}
