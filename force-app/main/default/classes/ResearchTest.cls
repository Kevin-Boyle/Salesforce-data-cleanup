@IsTest
private class ResearchTest {
    private static final String ABOUT = 'https://zenith-foods.example/about';

    /** Returns one prepared answer for each request, in order. */
    private class Answers implements HttpCalloutMock {
        List<HttpResponse> responses = new List<HttpResponse>();
        List<String> bodies = new List<String>();

        public HttpResponse respond(HttpRequest request) {
            Assert.isTrue(request.getEndpoint().startsWith('callout:Claude_API/'));
            bodies.add(request.getBody());
            return responses.remove(0);
        }
    }

    @TestSetup
    static void prepareUser() {
        User administrator = TestData.makeUser('Cleanup_Administrator');
        System.runAs(administrator) {
            insert new Cleanup_Settings__c(
                SetupOwnerId = UserInfo.getOrganizationId(), Changes_Enabled__c = true,
                Research_Enabled__c = true, Research_Limit__c = 5
            );
        }
    }

    private static User administrator() {
        return [SELECT Id FROM User WHERE LastName = 'Cleanup_Administrator' AND Alias = 'cleanup' LIMIT 1];
    }

    private static Account makeAccount(String website) {
        Account item = new Account(Name = 'Zenith Foods', Website = website, Description = 'Makes frozen meals.');
        insert item;
        return item;
    }

    private static HttpResponse response(Integer code, Object body) {
        HttpResponse result = new HttpResponse();
        result.setStatusCode(code);
        result.setBody(JSON.serialize(body));
        return result;
    }

    private static Map<String, Object> value(String field, String found, String quote) {
        return new Map<String, Object>{
            'field' => field, 'value' => found, 'currency' => null, 'source_url' => ABOUT, 'quote' => quote
        };
    }

    private static HttpResponse answer(Boolean sameCompany, List<Object> values) {
        return response(200, new Map<String, Object>{
            'stop_reason' => 'end_turn',
            'usage' => new Map<String, Object>{
                'input_tokens' => 20000, 'output_tokens' => 1000,
                'server_tool_use' => new Map<String, Object>{ 'web_fetch_requests' => 1 }
            },
            'content' => new List<Object>{
                new Map<String, Object>{ 'type' => 'thinking', 'thinking' => '' },
                new Map<String, Object>{
                    'type' => 'server_tool_use', 'id' => 'tool1', 'name' => 'web_fetch',
                    'input' => new Map<String, Object>{ 'url' => ABOUT }
                },
                new Map<String, Object>{
                    'type' => 'web_fetch_tool_result', 'tool_use_id' => 'tool1',
                    'content' => new Map<String, Object>{
                        'type' => 'web_fetch_result', 'url' => ABOUT,
                        'content' => new Map<String, Object>{
                            'type' => 'document',
                            'source' => new Map<String, Object>{
                                'type' => 'text', 'media_type' => 'text/plain',
                                'data' => 'Zenith Foods has 240 people. Our head office is in Leeds, England.'
                            }
                        }
                    }
                },
                new Map<String, Object>{ 'type' => 'text', 'text' => 'I read the page.' },
                new Map<String, Object>{
                    'type' => 'text',
                    'text' => JSON.serialize(new Map<String, Object>{
                        'same_company' => sameCompany, 'reason' => 'Name and website', 'values' => values
                    })
                }
            }
        });
    }

    private static HttpResponse goodAnswer() {
        return answer(true, new List<Object>{
            value('employees', '240', 'Zenith Foods has 240 people'),
            value('city', 'Leeds', 'Our head office is in Leeds, England'),
            // The page does not have this quote, so the app must not keep the value.
            value('country', 'France', 'Our head office is in Paris, France')
        });
    }

    /** Calls the job directly, because a test cannot start a job from a job. */
    private static void runJob(Id runId, Integer times) {
        for (Integer i = 0; i < times; i++) {
            new ResearchJob(runId).execute((QueueableContext) null);
        }
    }

    private static Research_Run__c makeRun(Id accountId, Decimal spendingLimit) {
        Research_Run__c run = new Research_Run__c(
            Status__c = 'Running', Account_Count__c = 1, Limit__c = spendingLimit, Cost__c = 0
        );
        insert run;
        insert new Account_Research__c(Account__c = accountId, Run__c = run.Id, Status__c = 'Waiting');
        return run;
    }

    @IsTest
    static void keepsOnlyValuesThatThePageStates() {
        System.runAs(administrator()) {
            Account item = makeAccount('zenith-foods.example');
            Map<String, String> wanted = new Map<String, String>{
                'employees' => 'NumberOfEmployees', 'city' => 'BillingCity', 'country' => 'BillingCountry'
            };
            ResearchReply reply = new ResearchReply(goodAnswer().getBody(), wanted, item);
            Assert.areEqual(2, reply.values.size());
            Assert.areEqual('240', reply.values[0].Value__c);
            Assert.isTrue(reply.values[0].Quote_Checked__c);
            Assert.areEqual(0.0025, reply.cost);

            ResearchReply other = new ResearchReply(answer(false, new List<Object>()).getBody(), wanted, item);
            Assert.isTrue(other.values.isEmpty());
            Assert.isTrue(other.problem.contains('could not confirm'));
        }
    }

    @IsTest
    static void leavesARangeForAPerson() {
        System.runAs(administrator()) {
            Account item = makeAccount('zenith-foods.example');
            Assert.isNull(ResearchFields.toFieldValue('employees', 'NumberOfEmployees', '201-500', null, item));
            Assert.isNull(ResearchFields.toFieldValue('revenue', 'AnnualRevenue', '4000000', 'XXX', item));
            Assert.areEqual(
                'https://acme.com',
                ResearchFields.toFieldValue('website', 'Website', 'www.acme.com', null, item)
            );
        }
    }

    @IsTest
    static void sendsOnlyTheNameDomainAndLocation() {
        ResearchClient.Subject subject = new ResearchClient.Subject();
        subject.name = 'Zenith Foods';
        subject.domain = 'zenith-foods.example';
        subject.wanted = new Set<String>{ 'employees' };
        Map<String, Object> body = ResearchClient.bodyFor(ResearchClient.WEBSITE, subject);
        String tools = JSON.serialize(body.get('tools'));
        Assert.isTrue(tools.contains('zenith-foods.example'));
        Assert.isFalse(tools.contains('web_search'));
        Assert.isTrue(JSON.serialize(ResearchClient.bodyFor(ResearchClient.SEARCH, subject)).contains('web_search'));
    }

    @IsTest
    static void researchesApprovesAndRestores() {
        System.runAs(administrator()) {
            Account item = makeAccount('zenith-foods.example');
            Research_Run__c run = makeRun(item.Id, 1);
            Answers answers = new Answers();
            answers.responses.add(goodAnswer());
            Test.setMock(HttpCalloutMock.class, answers);
            Test.startTest();
            runJob(run.Id, 1);
            Test.stopTest();

            Account_Research__c research = [SELECT Status__c FROM Account_Research__c WHERE Run__c = :run.Id];
            Assert.areEqual('Search', research.Status__c);
            Assert.areEqual(0.0025, [SELECT Cost__c FROM Research_Run__c WHERE Id = :run.Id].Cost__c);
            ResearchService.stop(run.Id);

            ResearchReview.AccountRow row = ResearchController.getResearch(0).accounts[0];
            Assert.areEqual(2, row.values.size());
            List<ResearchReview.Decision> decisions = new List<ResearchReview.Decision>();
            for (ResearchReview.ValueRow found : row.values) {
                ResearchReview.Decision decision = new ResearchReview.Decision();
                decision.valueId = found.id;
                decision.value = found.value;
                decision.current = found.current;
                decisions.add(decision);
            }
            ResearchController.approveValues(research.Id, decisions);
            Account saved = [SELECT NumberOfEmployees, BillingCity FROM Account WHERE Id = :item.Id];
            Assert.areEqual(240, saved.NumberOfEmployees);
            Assert.areEqual('Leeds', saved.BillingCity);
            Assert.areEqual('Done', [SELECT Status__c FROM Account_Research__c WHERE Id = :research.Id].Status__c);

            Id logId = [SELECT Id FROM Change_Log__c WHERE Action__c = 'Update'].Id;
            Assert.isTrue(CleanupController.restoreMerge(logId).success);
            Assert.isNull([SELECT BillingCity FROM Account WHERE Id = :item.Id].BillingCity);
        }
    }

    @IsTest
    static void refusesToReplaceAValueThatChanged() {
        System.runAs(administrator()) {
            Account item = makeAccount('zenith-foods.example');
            Research_Run__c run = makeRun(item.Id, 1);
            Account_Research__c research = [SELECT Id FROM Account_Research__c WHERE Run__c = :run.Id];
            research.Status__c = 'Review';
            update research;
            Research_Value__c found = new Research_Value__c(
                Account_Research__c = research.Id, Field__c = 'BillingCity', Value__c = 'Leeds', Status__c = 'Open'
            );
            insert found;
            update new Account(Id = item.Id, BillingCity = 'York');
            ResearchReview.Decision decision = new ResearchReview.Decision();
            decision.valueId = found.Id;
            decision.value = 'Leeds';
            try {
                ResearchController.approveValues(research.Id, new List<ResearchReview.Decision>{ decision });
                Assert.fail('The app replaced a value that a person entered.');
            } catch (AuraHandledException error) {
                Assert.isTrue(error.getMessage().contains('changed after'));
            }
            Assert.areEqual('York', [SELECT BillingCity FROM Account WHERE Id = :item.Id].BillingCity);
            ResearchController.rejectValues(research.Id, new List<String>{ found.Id });
            Assert.areEqual('Rejected', [SELECT Status__c FROM Research_Value__c WHERE Id = :found.Id].Status__c);
        }
    }

    @IsTest
    static void stopsAtTheLimit() {
        System.runAs(administrator()) {
            Account item = makeAccount('zenith-foods.example');
            Research_Run__c small = makeRun(item.Id, 0.001);
            runJob(small.Id, 1);
            Assert.areEqual('Stopped', [SELECT Status__c FROM Research_Run__c WHERE Id = :small.Id].Status__c);
        }
    }

    @IsTest
    static void endsTheRunIfTheKeyIsRefused() {
        System.runAs(administrator()) {
            Research_Run__c run = makeRun(makeAccount('zenith-foods.example').Id, 1);
            Answers answers = new Answers();
            answers.responses.add(response(401, new Map<String, Object>()));
            Test.setMock(HttpCalloutMock.class, answers);
            Test.startTest();
            runJob(run.Id, 1);
            Test.stopTest();
            Research_Run__c ended = [SELECT Status__c, Message__c FROM Research_Run__c WHERE Id = :run.Id];
            Assert.areEqual('Failed', ended.Status__c);
            Assert.isTrue(ended.Message__c.contains('API key'));
        }
    }

    @IsTest
    static void plansARunAndUsesContactEmails() {
        System.runAs(administrator()) {
            Account item = makeAccount(null);
            insert new Contact(LastName = 'Reed', Email = 'reed@zenithfoods.com', AccountId = item.Id);
            ResearchService.Plan plan = ResearchController.planResearch(new List<Id>{ item.Id });
            Assert.areEqual(1, plan.accountIds.size());
            Assert.areEqual(0.02, plan.estimate);
            // The limit is too small for a request, so the run keeps only the website from the contacts.
            Research_Run__c run = makeRun(item.Id, 0.001);
            runJob(run.Id, 1);
            Research_Value__c found = [SELECT Value__c, Source_Url__c FROM Research_Value__c];
            Assert.areEqual('https://zenithfoods.com', found.Value__c);
        }
    }

    @IsTest
    static void savesTheSetup() {
        System.runAs(administrator()) {
            SetupController.Settings settings = SetupController.getSetup().settings;
            settings.changesEnabled = false;
            settings.scanHour = 3;
            settings.activeDays = 90;
            Test.startTest();
            SetupController.saveSetup(settings);
            Test.stopTest();
            SetupController.Settings saved = SetupController.getSetup().settings;
            Assert.areEqual(3, saved.scanHour);
            Assert.areEqual(90, saved.activeDays);
            Assert.isFalse(CleanupAccess.changesAreEnabled());
            settings.accountLinkedInField = 'Name';
            settings.activeDays = 0;
            try {
                SetupController.saveSetup(settings);
                Assert.fail('The app saved settings that are not correct.');
            } catch (AuraHandledException error) {
                Assert.isTrue(error.getMessage().contains('must be from'));
            }
        }
    }
}
