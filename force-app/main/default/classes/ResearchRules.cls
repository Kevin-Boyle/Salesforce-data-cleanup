/**
 * Checks the values that research finds, before a person sees them. It makes no Salesforce calls.
 */
public with sharing class ResearchRules {
    /** Returns the same text for two addresses of the same page. */
    public static String pageKey(String url) {
        if (String.isBlank(url)) {
            return null;
        }
        String key = url.trim().toLowerCase();
        if (!key.startsWith('http://') && !key.startsWith('https://')) {
            return null;
        }
        key = key.replaceFirst('^https?://', '').replaceFirst('^www\\.', '').replaceFirst('#.*$', '');
        return key.removeEnd('/');
    }

    /** Looks for a quote in the text of a page. Spaces, punctuation and case can be different. */
    public static Boolean hasQuote(String pageText, String quote) {
        String wanted = plainText(quote);
        return wanted.length() >= 3 && (' ' + plainText(pageText) + ' ').contains(' ' + wanted + ' ');
    }

    private static String plainText(String text) {
        return text == null ? '' : text.toLowerCase().replaceAll('[^\\p{L}\\p{N}]+', ' ').trim();
    }

    /** Returns the digits of a whole number, or null if the text has a range or other words. */
    public static String exactNumber(String text) {
        if (String.isBlank(text)) {
            return null;
        }
        String digits = text.trim();
        if (Pattern.matches('[0-9]{1,3}(,[0-9]{3})+', digits)) {
            digits = digits.replace(',', '');
        }
        return Pattern.matches('[1-9][0-9]{0,14}', digits) ? digits : null;
    }

    public static Boolean hasDigit(String text) {
        return text != null && Pattern.matches('[^0-9]*[0-9][\\s\\S]*', text);
    }

    /** Returns the short address of a LinkedIn company page, or null for other pages. */
    public static String linkedInPage(String url) {
        if (String.isBlank(url)) {
            return null;
        }
        String host = DomainRules.host(url);
        String key = AccountMatcher.linkedInKey(url);
        if (host == null || !url.toLowerCase().contains('/company/') || key == null) {
            return null;
        }
        return host == 'linkedin.com' || host.endsWith('.linkedin.com') ? 'https://www.linkedin.com/company/' + key : null;
    }
}
