/**
 * The score of a pair of records, and the reasons for the score.
 */
public with sharing class MatchResult {
    public static final Integer LIKELY_SCORE = 70;
    public static final Integer POSSIBLE_SCORE = 40;

    @AuraEnabled
    public Integer score = 0;
    @AuraEnabled
    public List<String> reasons = new List<String>();
    /** True if the records look like a parent company and a part of it. */
    @AuraEnabled
    public Boolean isFamily = false;

    public void add(Integer points, String reason) {
        score += points;
        reasons.add(reason);
    }

    public void finish() {
        score = Math.max(0, Math.min(100, score));
    }

    public String strength() {
        if (score >= LIKELY_SCORE) {
            return 'Likely';
        }
        return score >= POSSIBLE_SCORE ? 'Possible' : 'Weak';
    }
}
