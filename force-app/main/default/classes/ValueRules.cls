/**
 * Finds values that fill a field but give no information.
 */
public with sharing class ValueRules {
    private static final Set<String> PLACEHOLDERS = new Set<String>{
        'na', 'none', 'null', 'nil', 'unknown', 'tbd', 'tbc', 'test', 'testing', 'xxx', 'xx', 'x',
        'not available', 'not applicable', 'not known', 'no website', 'no phone', 'asdf', 'other', 'n a'
    };

    public static Boolean isPlaceholder(String value) {
        if (String.isBlank(value)) {
            return true;
        }
        String key = value.toLowerCase().replaceAll('[^\\p{L}\\p{N}]+', ' ').trim();
        return key == '' || PLACEHOLDERS.contains(key) || Pattern.matches('0+|1234567890|(.)\\1{4,}', key.replace(' ', ''));
    }

    public static Boolean hasValue(String value) {
        return !isPlaceholder(value);
    }

    public static Boolean isEmail(String email) {
        return !String.isBlank(email)
            && Pattern.matches('[^\\s@]+@([a-z0-9-]+\\.)+[a-z]{2,}', email.trim().toLowerCase());
    }
}
