/**
 * Gives an account a grade from A to F and lists the missing items.
 */
public with sharing class AccountGrader {
    public class Input {
        public String website;
        public String industry;
        public Integer employees;
        public String city;
        public String country;
        public String description;
        public String linkedIn;
        public String type;
        public Boolean ownerIsActive = false;
        public Integer contactsWithEmail = 0;
        public Boolean hasRecentActivity = false;
        public Boolean hasOpenOpportunity = false;
    }

    public class Grade {
        public Integer detailPoints = 0;
        public Integer relatedPoints = 0;
        public List<String> missing = new List<String>();
        public String letter;

        public Integer total() {
            return detailPoints + relatedPoints;
        }

        private void detail(Boolean present, Integer points, String label) {
            if (present) {
                detailPoints += points;
            } else {
                missing.add(label);
            }
        }

        private void related(Boolean present, Integer points, String label) {
            if (present) {
                relatedPoints += points;
            } else {
                missing.add(label);
            }
        }
    }

    public static Grade grade(Input value) {
        Grade result = new Grade();
        Boolean hasDomain = DomainRules.companyDomain(value.website) != null;
        result.detail(hasDomain, 25, 'Website');
        result.detail(ValueRules.hasValue(value.industry), 10, 'Industry');
        result.detail(value.employees != null && value.employees > 0, 10, 'Employees');
        result.detail(ValueRules.hasValue(value.city) && ValueRules.hasValue(value.country), 10, 'Location');
        result.detail(ValueRules.hasValue(value.description), 5, 'Description');
        result.detail(AccountMatcher.linkedInKey(value.linkedIn) != null, 5, 'LinkedIn page');
        result.detail(ValueRules.hasValue(value.type), 5, 'Type');
        result.detail(value.ownerIsActive == true, 5, 'Active owner');
        result.related(value.contactsWithEmail > 0, 15, 'Contact with email');
        result.related(value.hasRecentActivity || value.hasOpenOpportunity, 10, 'Recent activity');
        result.letter = letterFor(result.total(), hasDomain);
        return result;
    }

    /** An account without a valid company domain cannot get a grade above D. */
    public static String letterFor(Integer points, Boolean hasDomain) {
        if (points < 30) {
            return 'F';
        }
        if (points < 50 || !hasDomain) {
            return 'D';
        }
        if (points < 70) {
            return 'C';
        }
        return points < 85 ? 'B' : 'A';
    }
}
