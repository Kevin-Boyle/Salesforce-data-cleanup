/**
 * Reads and saves the settings on the Setup page. Only an administrator can use it.
 */
public with sharing class SetupController {
    private static final String SCAN_JOB = 'Data Cleanup nightly scan';
    private static final Integer DEFAULT_ACTIVE_DAYS = 180;
    private static final Set<DisplayType> TEXT_TYPES = new Set<DisplayType>{
        DisplayType.STRING, DisplayType.URL, DisplayType.TEXTAREA
    };

    public class Settings {
        @AuraEnabled
        public Boolean changesEnabled { get; set; }
        @AuraEnabled
        public String accountLinkedInField { get; set; }
        @AuraEnabled
        public String contactLinkedInField { get; set; }
        @AuraEnabled
        public String alternateEmailField { get; set; }
        @AuraEnabled
        public Integer activeDays { get; set; }
        @AuraEnabled
        public Boolean researchEnabled { get; set; }
        @AuraEnabled
        public Decimal researchLimit { get; set; }
        /** The hour of the nightly scan, from 0 to 23, or null for no nightly scan. */
        @AuraEnabled
        public Integer scanHour { get; set; }
    }

    public class SetupPage {
        @AuraEnabled
        public Settings settings;
        /** Fields that look correct for a setting that has no value. The administrator must confirm them. */
        @AuraEnabled
        public Settings suggestions = new Settings();
        @AuraEnabled
        public List<RecordReader.Choice> accountTextFields;
        @AuraEnabled
        public List<RecordReader.Choice> contactTextFields;
        @AuraEnabled
        public List<RecordReader.Choice> contactEmailFields;
        @AuraEnabled
        public String timeZone;
    }

    @AuraEnabled
    public static SetupPage getSetup() {
        try {
            CleanupAccess.requireAdministrator();
            SetupPage page = new SetupPage();
            page.settings = readSettings();
            page.accountTextFields = choices(Account.SObjectType, TEXT_TYPES);
            page.contactTextFields = choices(Contact.SObjectType, TEXT_TYPES);
            page.contactEmailFields = choices(Contact.SObjectType, new Set<DisplayType>{ DisplayType.EMAIL });
            page.suggestions.accountLinkedInField = suggest(page.accountTextFields, 'linkedin');
            page.suggestions.contactLinkedInField = suggest(page.contactTextFields, 'linkedin');
            page.suggestions.alternateEmailField = suggest(page.contactEmailFields, '');
            page.timeZone = UserInfo.getTimeZone().getDisplayName();
            return page;
        } catch (Exception error) {
            throw pageError(error);
        }
    }

    @AuraEnabled
    public static void saveSetup(Settings settings) {
        try {
            CleanupAccess.requireAdministrator();
            requireRange(settings.activeDays, 1, 3650, 'Days for recent activity');
            if (settings.scanHour != null) {
                requireRange(settings.scanHour, 0, 23, 'Hour of the nightly scan');
            }
            if (settings.researchLimit == null || settings.researchLimit <= 0 || settings.researchLimit > 1000) {
                throw new CleanupAccess.AccessException('Enter a research limit of more than 0 and not more than 1000 USD.');
            }
            Cleanup_Settings__c record = Cleanup_Settings__c.getOrgDefaults();
            if (record == null) {
                record = new Cleanup_Settings__c();
            }
            record.SetupOwnerId = UserInfo.getOrganizationId();
            record.Changes_Enabled__c = settings.changesEnabled == true;
            record.Account_LinkedIn_Field__c = checkField(Account.SObjectType, settings.accountLinkedInField, TEXT_TYPES);
            record.Contact_LinkedIn_Field__c = checkField(Contact.SObjectType, settings.contactLinkedInField, TEXT_TYPES);
            record.Alternate_Email_Field__c = checkField(
                Contact.SObjectType,
                settings.alternateEmailField,
                new Set<DisplayType>{ DisplayType.EMAIL }
            );
            record.Active_Days__c = settings.activeDays;
            record.Research_Enabled__c = settings.researchEnabled == true;
            record.Research_Limit__c = settings.researchLimit;
            AppStore.saveSettings(record);
            saveSchedule(settings.scanHour);
        } catch (Exception error) {
            throw pageError(error);
        }
    }

    /** Checks the Claude key. Returns null if the key works. */
    @AuraEnabled
    public static String checkResearchKey() {
        try {
            CleanupAccess.requireAdministrator();
            HttpResponse response = ResearchClient.checkKey();
            return response.getStatusCode() == 200 ? null : ResearchJob.messageFor(response);
        } catch (CalloutException error) {
            return 'Salesforce could not send the request. Make sure that the key is saved. ' + error.getMessage();
        } catch (Exception error) {
            throw pageError(error);
        }
    }

    private static Settings readSettings() {
        Cleanup_Settings__c record = Cleanup_Settings__c.getOrgDefaults();
        if (record == null) {
            record = new Cleanup_Settings__c();
        }
        Settings result = new Settings();
        result.changesEnabled = record.Changes_Enabled__c == true;
        result.accountLinkedInField = record.Account_LinkedIn_Field__c;
        result.contactLinkedInField = record.Contact_LinkedIn_Field__c;
        result.alternateEmailField = record.Alternate_Email_Field__c;
        result.activeDays = record.Active_Days__c == null ? DEFAULT_ACTIVE_DAYS : record.Active_Days__c.intValue();
        result.researchEnabled = record.Research_Enabled__c == true;
        result.researchLimit = ResearchService.highestLimit();
        for (CronTrigger job : scheduledJobs()) {
            // The third part of the expression is the hour.
            result.scanHour = Integer.valueOf(job.CronExpression.split(' ')[2]);
        }
        return result;
    }

    private static List<CronTrigger> scheduledJobs() {
        return [SELECT Id, CronExpression FROM CronTrigger WHERE CronJobDetail.Name = :SCAN_JOB];
    }

    private static void saveSchedule(Integer hour) {
        String expression = '0 0 ' + hour + ' * * ?';
        for (CronTrigger job : scheduledJobs()) {
            if (hour != null && job.CronExpression == expression) {
                return;
            }
            System.abortJob(job.Id);
        }
        if (hour != null) {
            System.schedule(SCAN_JOB, expression, new CleanupSchedule());
        }
    }

    private static List<RecordReader.Choice> choices(SObjectType objectType, Set<DisplayType> types) {
        List<RecordReader.Choice> result = new List<RecordReader.Choice>();
        for (SObjectField field : objectType.getDescribe().fields.getMap().values()) {
            DescribeFieldResult info = field.getDescribe();
            if (info.isCustom() && info.isAccessible() && types.contains(info.getType())) {
                RecordReader.Choice option = new RecordReader.Choice();
                option.value = info.getName();
                option.label = info.getLabel() + ' (' + info.getName() + ')';
                result.add(option);
            }
        }
        return result;
    }

    /** Suggests a field only if one field matches. */
    private static String suggest(List<RecordReader.Choice> options, String word) {
        String found;
        for (RecordReader.Choice option : options) {
            if (option.label.toLowerCase().replaceAll('[^a-z]', '').contains(word)) {
                if (found != null) {
                    return null;
                }
                found = option.value;
            }
        }
        return found;
    }

    private static String checkField(SObjectType objectType, String fieldName, Set<DisplayType> types) {
        if (String.isBlank(fieldName)) {
            return null;
        }
        String readable = CleanupAccess.readableField(objectType, fieldName);
        if (
            readable == null ||
            !types.contains(objectType.getDescribe().fields.getMap().get(readable).getDescribe().getType())
        ) {
            throw new CleanupAccess.AccessException('This field cannot be used: ' + fieldName);
        }
        return readable;
    }

    private static void requireRange(Integer value, Integer lowest, Integer highest, String label) {
        if (value == null || value < lowest || value > highest) {
            throw new CleanupAccess.AccessException(label + ' must be from ' + lowest + ' to ' + highest + '.');
        }
    }

    private static AuraHandledException pageError(Exception error) {
        AuraHandledException result = new AuraHandledException(error.getMessage());
        result.setMessage(error.getMessage());
        return result;
    }
}
