/**
 * Saves the pairs that a scan found. Keeps the decisions that people made before.
 */
public with sharing class PairStore {
    public class Found {
        public Id first;
        public Id second;
        public MatchResult result;

        public Found(Id first, Id second, MatchResult result) {
            this.first = first;
            this.second = second;
            this.result = result;
        }
    }

    /** The key is the same for both orders of the two records. */
    public static String key(Id first, Id second) {
        String a = String.valueOf(first);
        String b = String.valueOf(second);
        return a.compareTo(b) < 0 ? a + '-' + b : b + '-' + a;
    }

    /**
     * Saves pairs and removes open pairs that the scan did not find again.
     * @param scanned the records that this scan step compared
     */
    public static void save(String objectType, Set<Id> scanned, List<Found> foundPairs) {
        Map<String, Found> byKey = new Map<String, Found>();
        for (Found item : foundPairs) {
            byKey.put(key(item.first, item.second), item);
        }
        Map<String, Duplicate_Pair__c> existing = new Map<String, Duplicate_Pair__c>();
        for (Duplicate_Pair__c pair : [
            SELECT Id, Pair_Key__c, Score__c, Status__c
            FROM Duplicate_Pair__c
            WHERE Pair_Key__c IN :byKey.keySet()
            WITH USER_MODE
        ]) {
            existing.put(pair.Pair_Key__c, pair);
        }

        List<Duplicate_Pair__c> changed = new List<Duplicate_Pair__c>();
        for (String pairKey : byKey.keySet()) {
            changed.add(toRecord(objectType, pairKey, byKey.get(pairKey), existing.get(pairKey)));
        }
        upsert as user changed;

        Set<String> ids = new Set<String>();
        for (Id scannedId : scanned) {
            ids.add(String.valueOf(scannedId));
        }
        List<Duplicate_Pair__c> old = [
            SELECT Id
            FROM Duplicate_Pair__c
            WHERE
                Object_Type__c = :objectType
                AND Status__c = 'Open'
                AND Pair_Key__c NOT IN :byKey.keySet()
                AND (Record_A__c IN :ids OR Record_B__c IN :ids)
            WITH USER_MODE
            LIMIT 5000
        ];
        AppStore.removePairs(old);
    }

    private static Duplicate_Pair__c toRecord(String objectType, String pairKey, Found item, Duplicate_Pair__c before) {
        List<String> ids = pairKey.split('-');
        Duplicate_Pair__c pair = new Duplicate_Pair__c(
            Object_Type__c = objectType,
            Record_A__c = ids[0],
            Record_B__c = ids[1],
            Pair_Key__c = pairKey,
            Score__c = item.result.score,
            Strength__c = item.result.strength(),
            Reasons__c = String.join(item.result.reasons, '\n'),
            Is_Family__c = item.result.isFamily,
            Last_Found__c = System.now(),
            Status__c = 'Open'
        );
        if (before != null) {
            pair.Id = before.Id;
            // Open a dismissed pair again only if there is more evidence than before.
            Boolean hasMoreEvidence = before.Status__c == 'Dismissed' && pair.Score__c > before.Score__c;
            if (!hasMoreEvidence) {
                pair.Status__c = before.Status__c;
            }
            if (before.Status__c == 'Dismissed' && !hasMoreEvidence) {
                pair.Score__c = before.Score__c;
            }
        }
        return pair;
    }
}
