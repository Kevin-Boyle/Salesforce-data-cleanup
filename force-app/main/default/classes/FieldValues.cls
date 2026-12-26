/**
 * Changes field values into text and back. The page, the snapshot and the log use the text.
 */
public with sharing class FieldValues {
    public static String toText(Object value) {
        if (value == null) {
            return null;
        }
        // An Apex Date is also an instance of DateTime in some checks, so Date is first.
        if (value instanceof Date) {
            Date day = (Date) value;
            return DateTime.newInstanceGmt(day, Time.newInstance(0, 0, 0, 0)).formatGmt('yyyy-MM-dd');
        }
        if (value instanceof DateTime) {
            return ((DateTime) value).formatGmt('yyyy-MM-dd\'T\'HH:mm:ss\'Z\'');
        }
        if (value instanceof Decimal) {
            return ((Decimal) value).stripTrailingZeros().toPlainString();
        }
        String text = String.valueOf(value);
        return text == '' ? null : text;
    }

    /** Makes a record with the given values. Refuses fields that the user cannot change. */
    public static SObject toRecord(Id recordId, Map<String, String> values) {
        SObjectType objectType = recordId.getSObjectType();
        Map<String, SObjectField> fields = objectType.getDescribe().fields.getMap();
        SObject record = objectType.newSObject(recordId);
        for (String name : values.keySet()) {
            SObjectField field = fields.get(name);
            if (field == null || !field.getDescribe().isUpdateable()) {
                throw new CleanupAccess.AccessException('You cannot change this field: ' + name);
            }
            record.put(field, fromText(field.getDescribe().getType(), values.get(name)));
        }
        return record;
    }

    @TestVisible
    private static Object fromText(DisplayType type, String text) {
        if (type == DisplayType.BOOLEAN) {
            return text == 'true';
        }
        if (String.isBlank(text)) {
            return null;
        }
        switch on type {
            when INTEGER {
                return Decimal.valueOf(text).intValue();
            }
            when DOUBLE, CURRENCY, PERCENT, LONG {
                return Decimal.valueOf(text);
            }
            when DATE {
                return Date.valueOf(text.left(10));
            }
            when DATETIME {
                return (DateTime) JSON.deserialize(JSON.serialize(text), DateTime.class);
            }
            when TIME {
                return (Time) JSON.deserialize(JSON.serialize(text), Time.class);
            }
            when REFERENCE {
                return Id.valueOf(text);
            }
            when else {
                return text;
            }
        }
    }

    /**
     * Compares a value that the user chose with the value in the record.
     * Salesforce removes spaces at the end of text and can round numbers, so this
     * converts the chosen value first.
     */
    public static Boolean isSame(SObject expected, SObject actual, String fieldName) {
        String first = toText(expected.get(fieldName));
        String second = toText(actual.get(fieldName));
        first = first == null ? '' : first.trim().replace('\r\n', '\n');
        second = second == null ? '' : second.trim().replace('\r\n', '\n');
        return first.equals(second);
    }
}
