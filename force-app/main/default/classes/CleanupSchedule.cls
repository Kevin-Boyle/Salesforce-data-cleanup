/**
 * Runs the scan each night. On Sunday it reads all records again, because a change to a
 * related record does not always change the account.
 */
public with sharing class CleanupSchedule implements Schedulable {
    public void execute(SchedulableContext context) {
        Boolean isSunday = System.now().format('u') == '7';
        // Two days of overlap makes sure that one missed run does not lose changes.
        DateTime changedSince = isSunday ? null : System.now().addDays(-2);
        Database.executeBatch(new AccountProfileBatch(changedSince), AccountProfileBatch.STEP_SIZE);
    }
}
