/**
 * Compares two contacts and gives points for each piece of evidence.
 */
public with sharing class ContactMatcher {
    private static final Set<String> SHARED_MAILBOXES = new Set<String>{
        'info', 'sales', 'support', 'contact', 'admin', 'office', 'hello', 'help', 'marketing',
        'billing', 'accounts', 'accounting', 'hr', 'jobs', 'careers', 'press', 'team', 'noreply'
    };
    // Each line holds the short forms of one name.
    private static final List<String> NAME_FAMILIES = new List<String>{
        'alexander,alexandra,alex,sasha', 'andrew,andy,drew', 'anthony,tony', 'barbara,barb',
        'benjamin,ben', 'catherine,katherine,kathryn,cathy,kathy,kate,katie', 'charles,charlie,chuck',
        'christopher,christine,christina,chris', 'daniel,dan,danny', 'david,dave', 'deborah,debbie,deb',
        'donald,don', 'edward,ed,eddie,ted', 'elizabeth,liz,beth,betsy,eliza', 'frederick,fred',
        'gregory,greg', 'james,jim,jimmy,jamie', 'jeffrey,jeff', 'jennifer,jen,jenny', 'john,jack,johnny',
        'jonathan,jon', 'joseph,joe,joey', 'joshua,josh', 'kenneth,ken', 'lawrence,larry',
        'margaret,maggie,meg,peggy', 'matthew,matt', 'michael,mike,mick', 'nathaniel,nathan,nate',
        'nicholas,nick', 'pamela,pam', 'patricia,patrick,pat,patty', 'peter,pete', 'philip,phillip,phil',
        'rebecca,becky', 'richard,rich,rick,dick', 'robert,rob,bob,bobby', 'ronald,ron',
        'samuel,samantha,sam', 'stephen,steven,steve', 'susan,sue', 'theodore,ted,theo',
        'thomas,tom,tommy', 'timothy,tim', 'victoria,vicky,tori', 'william,will,bill,billy', 'zachary,zach'
    };

    public class Candidate {
        public String firstName;
        public String lastName;
        public String accountId;
        public String title;
        public String phone;
        public String linkedIn;
        public Set<String> emails = new Set<String>();

        public Candidate(String firstName, String lastName, String accountId) {
            this.firstName = nameKey(firstName);
            this.lastName = nameKey(lastName);
            this.accountId = accountId;
        }

        public void addEmail(String email) {
            if (ValueRules.isEmail(email)) {
                emails.add(email.trim().toLowerCase());
            }
        }
    }

    public static MatchResult compare(Candidate a, Candidate b) {
        MatchResult result = new MatchResult();
        addEmailEvidence(result, a, b);
        if (a.linkedIn != null && a.linkedIn == b.linkedIn) {
            result.add(90, 'Same LinkedIn profile');
        }
        Integer nameLevel = nameLevel(a, b);
        Boolean sameAccount = a.accountId != null && a.accountId == b.accountId;
        if (sameAccount && nameLevel == 2) {
            result.add(50, 'Same name on the same account');
        } else if (sameAccount && nameLevel == 1) {
            result.add(40, 'Similar names on the same account');
        }
        if (nameLevel > 0 && sameAccount) {
            if (a.phone != null && a.phone == b.phone) {
                result.add(25, 'Same phone number');
            }
            if (ValueRules.hasValue(a.title) && a.title == b.title) {
                result.add(20, 'Same job title');
            }
        }
        result.finish();
        return result;
    }

    private static void addEmailEvidence(MatchResult result, Candidate a, Candidate b) {
        for (String email : a.emails) {
            if (b.emails.contains(email) && !isSharedMailbox(email)) {
                result.add(90, 'Same email: ' + email);
                return;
            }
        }
        for (String first : a.emails) {
            for (String second : b.emails) {
                if (isSharedMailbox(first) || isSharedMailbox(second)) {
                    continue;
                }
                String firstKey = withoutTag(first);
                String secondKey = withoutTag(second);
                if (firstKey == secondKey) {
                    result.add(80, 'Same email without the +tag: ' + firstKey);
                    return;
                }
                Boolean sameDomain = firstKey.substringAfter('@') == secondKey.substringAfter('@');
                if (sameDomain && nameLevel(a, b) > 0 && firstKey.getLevenshteinDistance(secondKey) <= 2) {
                    result.add(45, 'Almost the same email: ' + first + ' and ' + second);
                    return;
                }
            }
        }
    }

    /** Returns 2 for the same name, 1 for a related name, and 0 for different names. */
    public static Integer nameLevel(Candidate a, Candidate b) {
        if (a.lastName == '' || b.lastName == '') {
            return 0;
        }
        if (a.lastName == b.lastName && a.firstName == b.firstName && a.firstName != '') {
            return 2;
        }
        if (a.lastName == b.lastName && isRelatedFirstName(a.firstName, b.firstName)) {
            return 1;
        }
        Boolean isReversed = a.firstName != '' && a.firstName == b.lastName && a.lastName == b.firstName;
        return isReversed ? 1 : 0;
    }

    public static Boolean isRelatedFirstName(String a, String b) {
        if (a == '' || b == '') {
            return false;
        }
        if (a.length() == 1 || b.length() == 1) {
            return a.left(1) == b.left(1);
        }
        String firstA = a.substringBefore(' ');
        String firstB = b.substringBefore(' ');
        if (firstA == firstB) {
            return true;
        }
        for (String family : NAME_FAMILIES) {
            List<String> names = family.split(',');
            if (names.contains(firstA) && names.contains(firstB)) {
                return true;
            }
        }
        return firstA.length() > 4 && firstA.getLevenshteinDistance(firstB) == 1;
    }

    public static String nameKey(String name) {
        if (String.isBlank(name)) {
            return '';
        }
        String value = NameRules.removeAccents(name.toLowerCase()).replaceAll('[.\'’]', '');
        return value.replaceAll('[^\\p{L}]+', ' ').trim();
    }

    public static Boolean isSharedMailbox(String email) {
        return SHARED_MAILBOXES.contains(email.substringBefore('@'));
    }

    private static String withoutTag(String email) {
        return email.substringBefore('@').substringBefore('+') + '@' + email.substringAfter('@');
    }
}
