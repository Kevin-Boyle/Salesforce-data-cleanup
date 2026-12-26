/**
 * Does one research request, saves the result, then starts itself again for the next request.
 *
 * One transaction can wait only 120 seconds for other systems, so each request has its own job.
 */
public with sharing class ResearchJob implements Queueable, Database.AllowsCallouts, Finalizer {
    private static final Integer MAX_TRIES = 3;
    private static final Set<Integer> RETRY_CODES = new Set<Integer>{ 408, 429, 500, 502, 503, 504, 529 };
    // Without a key, or without credit, all other requests also fail.
    private static final Set<Integer> STOP_CODES = new Set<Integer>{ 400, 401, 402, 403, 404 };

    private final Id runId;
    private final Integer tries;

    public ResearchJob(Id runId) {
        this(runId, 0);
    }

    private ResearchJob(Id runId, Integer tries) {
        this.runId = runId;
        this.tries = tries;
    }

    /** Salesforce calls this after each job. It ends the run if the job stopped without a result. */
    public void execute(FinalizerContext context) {
        if (context.getResult() == ParentJobResult.UNHANDLED_EXCEPTION) {
            Research_Run__c run = readRun();
            if (run != null && run.Status__c == 'Running') {
                ResearchService.finish(run, 'Failed', context.getException().getMessage());
            }
        }
    }

    public void execute(QueueableContext context) {
        if (!Test.isRunningTest()) {
            System.attachFinalizer(new ResearchJob(runId));
        }
        Research_Run__c run = readRun();
        if (run == null || run.Status__c != 'Running') {
            return;
        }
        List<Account_Research__c> next = [
            SELECT Id, Account__c, Status__c, Domain__c, Message__c
            FROM Account_Research__c
            WHERE Run__c = :runId AND Status__c IN ('Waiting', 'Search')
            WITH USER_MODE
            ORDER BY Name
            LIMIT 1
        ];
        if (next.isEmpty()) {
            ResearchService.finish(run, 'Completed', null);
            return;
        }
        work(run, next[0]);
    }

    private Research_Run__c readRun() {
        List<Research_Run__c> runs = [
            SELECT Status__c, Limit__c, Cost__c
            FROM Research_Run__c
            WHERE Id = :runId
            WITH USER_MODE
        ];
        return runs.isEmpty() ? null : runs[0];
    }

    private void work(Research_Run__c run, Account_Research__c item) {
        Map<String, String> available = ResearchFields.available();
        List<Account> accounts = ResearchService.readAccounts(new List<Id>{ item.Account__c }, available);
        if (accounts.isEmpty()) {
            closeItem(item, 'You cannot see this account now.');
            continueRun(0);
            return;
        }
        Account subject = accounts[0];
        Map<String, String> wanted = ResearchFields.missing(subject, available);
        for (Research_Value__c found : [
            SELECT Field__c FROM Research_Value__c WHERE Account_Research__c = :item.Id WITH USER_MODE
        ]) {
            removeField(wanted, found.Field__c);
        }

        List<Research_Value__c> values = new List<Research_Value__c>();
        if (item.Status__c == 'Waiting') {
            item.Domain__c = DomainRules.companyDomain(subject.Website);
            if (item.Domain__c == null) {
                Research_Value__c fromContacts = domainFromContacts(item, wanted.get('website'));
                if (fromContacts != null) {
                    values.add(fromContacts);
                    wanted.remove('website');
                }
            }
        }
        Boolean isWebsiteStep = item.Status__c == 'Waiting' && item.Domain__c != null;
        if (wanted.isEmpty()) {
            saveStep(item, values, wanted, false);
            continueRun(0);
            return;
        }
        Decimal expected = isWebsiteStep ? ResearchService.WEBSITE_ESTIMATE : ResearchService.SEARCH_ESTIMATE;
        if (run.Cost__c + expected > run.Limit__c) {
            // Values from contacts cost nothing, so keep them.
            insert as user values;
            ResearchService.finish(run, 'Stopped', 'The next request could go over the spending limit.');
            return;
        }
        String step = isWebsiteStep ? ResearchClient.WEBSITE : ResearchClient.SEARCH;
        HttpResponse response;
        String failure;
        try {
            response = ResearchClient.send(step, toSubject(subject, item.Domain__c, wanted.keySet()));
        } catch (CalloutException error) {
            failure = error.getMessage();
        }
        if (response == null || response.getStatusCode() != 200) {
            handleFailure(run, item, values, response, failure);
            return;
        }
        // A person can stop the run while this request waits. The request still has a cost.
        run = [SELECT Status__c, Limit__c, Cost__c FROM Research_Run__c WHERE Id = :runId WITH USER_MODE FOR UPDATE];
        Boolean canSearch = isWebsiteStep && run.Status__c == 'Running';
        ResearchReply reply;
        try {
            reply = new ResearchReply(response.getBody(), wanted, subject);
        } catch (Exception error) {
            // The cost is not known, so use the estimate.
            run.Cost__c += expected;
            update as user run;
            item.Message__c = 'The app could not read the answer from Claude.';
            saveStep(item, values, wanted, canSearch);
            continueRun(0);
            return;
        }
        run.Cost__c += reply.cost;
        update as user run;
        for (Research_Value__c value : reply.values) {
            value.Account_Research__c = item.Id;
            values.add(value);
        }
        for (String key : reply.foundKeys) {
            wanted.remove(key);
        }
        item.Message__c = reply.problem == null ? null : reply.problem.left(255);
        saveStep(item, values, wanted, canSearch);
        continueRun(0);
    }

    private void handleFailure(
        Research_Run__c run,
        Account_Research__c item,
        List<Research_Value__c> values,
        HttpResponse response,
        String failure
    ) {
        Integer code = response == null ? null : response.getStatusCode();
        if (code != null && STOP_CODES.contains(code)) {
            insert as user values;
            ResearchService.finish(run, 'Failed', messageFor(response));
            return;
        }
        // A request that ran out of time can have a cost, so do not send it again.
        if (code != null && RETRY_CODES.contains(code) && tries + 1 < MAX_TRIES) {
            continueRun(tries + 1);
            return;
        }
        if (code == null) {
            run.Cost__c += ResearchService.SEARCH_ESTIMATE;
            update as user run;
        }
        item.Message__c = (failure == null ? messageFor(response) : 'Claude did not answer: ' + failure).left(255);
        saveStep(item, values, new Map<String, String>(), false);
        continueRun(0);
    }

    public static String messageFor(HttpResponse response) {
        Integer code = response.getStatusCode();
        if (code == 401 || code == 403) {
            return 'Claude refused the API key. An administrator can check the key in Setup.';
        }
        String detail = '';
        try {
            Map<String, Object> body = (Map<String, Object>) JSON.deserializeUntyped(response.getBody());
            detail = (String) ((Map<String, Object>) body.get('error')).get('message');
        } catch (Exception error) {
            detail = response.getStatus();
        }
        return ('Claude returned error ' + code + ': ' + detail).left(255);
    }

    /** Saves the values, then moves the account to the web search or to the review. */
    private static void saveStep(
        Account_Research__c item,
        List<Research_Value__c> values,
        Map<String, String> wanted,
        Boolean canSearch
    ) {
        insert as user values;
        if (canSearch && !wanted.isEmpty()) {
            item.Status__c = 'Search';
            update as user item;
            return;
        }
        closeItem(item, item.Message__c);
    }

    private static void closeItem(Account_Research__c item, String message) {
        Integer open = [
            SELECT COUNT() FROM Research_Value__c WHERE Account_Research__c = :item.Id AND Status__c = 'Open' WITH USER_MODE
        ];
        item.Status__c = open > 0 ? 'Review' : 'Failed';
        item.Message__c = open == 0 && message == null ? 'Research found no value with a source.' : message;
        update as user item;
        if (open > 0) {
            replaceOlder(item);
        }
    }

    /** New results replace the open results of an earlier run for the same account. */
    private static void replaceOlder(Account_Research__c item) {
        List<Account_Research__c> older = [
            SELECT Id
            FROM Account_Research__c
            WHERE Account__c = :item.Account__c AND Status__c = 'Review' AND Id != :item.Id
            WITH USER_MODE
        ];
        for (Account_Research__c old : older) {
            old.Status__c = 'Done';
            old.Message__c = 'A later run replaced these results.';
        }
        update as user older;
    }

    private void continueRun(Integer nextTry) {
        if (Test.isRunningTest()) {
            // A test cannot start a job from a job.
            return;
        }
        if (nextTry == 0) {
            System.enqueueJob(new ResearchJob(runId));
        } else {
            System.enqueueJob(new ResearchJob(runId, nextTry), nextTry * 2);
        }
    }

    private static ResearchClient.Subject toSubject(Account item, String domain, Set<String> wanted) {
        ResearchClient.Subject result = new ResearchClient.Subject();
        result.name = item.Name;
        result.domain = domain;
        result.wanted = wanted;
        List<String> places = new List<String>();
        for (String place : new List<String>{ item.BillingCity, item.BillingState, item.BillingCountry }) {
            if (ValueRules.hasValue(place)) {
                places.add(place);
            }
        }
        result.location = places.isEmpty() ? null : String.join(places, ', ');
        return result;
    }

    private static void removeField(Map<String, String> wanted, String fieldName) {
        for (String key : new List<String>(wanted.keySet())) {
            if (wanted.get(key) == fieldName) {
                wanted.remove(key);
            }
        }
    }

    /** Uses the most common email domain of the contacts. This costs nothing. */
    private static Research_Value__c domainFromContacts(Account_Research__c item, String websiteField) {
        Map<String, Integer> counts = new Map<String, Integer>();
        Integer total = 0;
        for (Contact person : [
            SELECT Email FROM Contact WHERE AccountId = :item.Account__c AND Email != NULL WITH USER_MODE LIMIT 500
        ]) {
            String domain = DomainRules.emailDomain(person.Email);
            if (domain != null) {
                total++;
                counts.put(domain, (counts.containsKey(domain) ? counts.get(domain) : 0) + 1);
            }
        }
        String best;
        for (String domain : counts.keySet()) {
            if (best == null || counts.get(domain) > counts.get(best)) {
                best = domain;
            }
        }
        // If no domain has more than half of the contacts, the company domain is not clear.
        if (best == null || counts.get(best) * 2 <= total) {
            return null;
        }
        item.Domain__c = best;
        return websiteField == null ? null : new Research_Value__c(
            Account_Research__c = item.Id,
            Field__c = websiteField,
            Found__c = best,
            Value__c = 'https://' + best,
            Quote__c = counts.get(best) + ' of ' + total + ' company email addresses on this account use ' + best + '.',
            Quote_Checked__c = true,
            Status__c = 'Open'
        );
    }
}
