/**
 * Lists the account fields that research can fill, and changes a found value into a field value.
 */
public with sharing class ResearchFields {
    private static final Integer MAX_INDUSTRIES = 150;
    /** The key is the name that Claude uses. The value is the Salesforce field. */
    private static final Map<String, String> STANDARD_FIELDS = new Map<String, String>{
        'website' => 'Website',
        'industry' => 'Industry',
        'description' => 'Description',
        'employees' => 'NumberOfEmployees',
        'city' => 'BillingCity',
        'state' => 'BillingState',
        'country' => 'BillingCountry',
        'revenue' => 'AnnualRevenue'
    };

    /** Returns the fields that this user can see and change. */
    public static Map<String, String> available() {
        Map<String, String> result = new Map<String, String>();
        Map<String, SObjectField> fields = Account.SObjectType.getDescribe().fields.getMap();
        for (String key : STANDARD_FIELDS.keySet()) {
            addIfUsable(result, fields, key, STANDARD_FIELDS.get(key));
        }
        addIfUsable(result, fields, 'linkedin', CleanupAccess.settings().Account_LinkedIn_Field__c);
        return result;
    }

    private static void addIfUsable(
        Map<String, String> result,
        Map<String, SObjectField> fields,
        String key,
        String fieldName
    ) {
        String readable = CleanupAccess.readableField(Account.SObjectType, fieldName);
        if (readable != null && fields.get(readable).getDescribe().isUpdateable()) {
            result.put(key, readable);
        }
    }

    /** Returns the fields of this account that have no usable value. */
    public static Map<String, String> missing(Account item, Map<String, String> available) {
        Map<String, String> result = new Map<String, String>();
        for (String key : available.keySet()) {
            String current = FieldValues.toText(item.get(available.get(key)));
            Boolean isMissing = key == 'website'
                ? DomainRules.companyDomain(current) == null
                : !ValueRules.hasValue(current);
            if (isMissing) {
                result.put(key, available.get(key));
            }
        }
        return result;
    }

    public static List<String> industries() {
        List<String> result = new List<String>();
        for (PicklistEntry entry : Account.Industry.getDescribe().getPicklistValues()) {
            if (entry.isActive() && result.size() < MAX_INDUSTRIES) {
                result.add(entry.getLabel());
            }
        }
        return result;
    }

    /**
     * Returns the value to save. Returns null if a person must choose the value, for example
     * when the source gives a range. Throws an exception if the value is not usable.
     */
    public static String toFieldValue(String key, String fieldName, String found, String moneyCode, Account item) {
        switch on key {
            when 'website' {
                String domain = DomainRules.companyDomain(found);
                require(domain != null);
                return 'https://' + domain;
            }
            when 'industry' {
                for (PicklistEntry entry : Account.Industry.getDescribe().getPicklistValues()) {
                    if (entry.isActive() && (entry.getLabel() == found || entry.getValue() == found)) {
                        return entry.getValue();
                    }
                }
                require(false);
            }
            when 'employees' {
                return ResearchRules.exactNumber(found);
            }
            when 'revenue' {
                // A number in a different currency needs a person to convert it.
                return moneyCode == currencyOf(item) ? ResearchRules.exactNumber(found) : null;
            }
            when 'linkedin' {
                String page = ResearchRules.linkedInPage(found);
                require(page != null);
                return page;
            }
        }
        Integer maximum = Account.SObjectType.getDescribe().fields.getMap().get(fieldName).getDescribe().getLength();
        require(found.length() <= maximum);
        return found;
    }

    private static String currencyOf(Account item) {
        return UserInfo.isMultiCurrencyOrganization()
            ? (String) item.get('CurrencyIsoCode')
            : UserInfo.getDefaultCurrency();
    }

    private static void require(Boolean isUsable) {
        if (!isUsable) {
            throw new ResearchReply.ReplyException('The value is not usable for this field.');
        }
    }
}
