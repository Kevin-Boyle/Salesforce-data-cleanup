/**
 * Prepares company names for comparison.
 */
public with sharing class NameRules {
    private static final Set<String> LEGAL_ENDINGS = new Set<String>{
        'inc', 'incorporated', 'llc', 'llp', 'lp', 'ltd', 'limited', 'corp', 'corporation',
        'co', 'company', 'plc', 'gmbh', 'ag', 'kg', 'sa', 'sas', 'sarl', 'srl', 'spa',
        'bv', 'nv', 'ab', 'as', 'oy', 'oyj', 'aps', 'pty', 'pte', 'pvt', 'kk'
    };
    private static final Set<String> SMALL_WORDS = new Set<String>{ 'and', 'of', 'the', 'for', 'de', 'la' };
    private static final String ACCENTED = 'àáâãäåçèéêëìíîïñòóôõöøùúûüýÿšžčřğşłńśźżąęćőű';
    private static final String PLAIN    = 'aaaaaaceeeeiiiinoooooouuuuyyszcrgslnszzaecou';

    /**
     * Returns the name in lowercase, without accents, punctuation, a first "the",
     * or legal endings. Descriptive words such as "group" stay in the name.
     */
    public static String clean(String name) {
        if (String.isBlank(name)) {
            return '';
        }
        String value = removeAccents(name.toLowerCase());
        value = value.replace('&', ' and ').replace('+', ' and ');
        value = value.replaceAll('[.\'’]', '');
        value = value.replaceAll('[^\\p{L}\\p{N}]+', ' ').trim();
        List<String> words = new List<String>();
        for (String word : value.split(' ')) {
            if (word != '') {
                words.add(word);
            }
        }
        if (words.size() > 1 && words[0] == 'the') {
            words.remove(0);
        }
        while (words.size() > 1 && LEGAL_ENDINGS.contains(words[words.size() - 1])) {
            words.remove(words.size() - 1);
            if (words.size() > 1 && words[words.size() - 1] == 'and') {
                words.remove(words.size() - 1);
            }
        }
        return String.join(words, ' ');
    }

    /** Returns the first letters of a cleaned name that has three or more words. */
    public static String initials(String cleanName) {
        if (String.isBlank(cleanName)) {
            return null;
        }
        String result = '';
        for (String word : cleanName.split(' ')) {
            if (!SMALL_WORDS.contains(word)) {
                result += word.left(1);
            }
        }
        return result.length() >= 3 ? result : null;
    }

    /** Returns the first word that is not a small word. The scan uses it to select pairs. */
    public static String firstWord(String cleanName) {
        if (String.isBlank(cleanName)) {
            return null;
        }
        for (String word : cleanName.split(' ')) {
            if (!SMALL_WORDS.contains(word) && word.length() > 1) {
                return word;
            }
        }
        return null;
    }

    /** Returns a value from 0 to 1. Spaces do not change the result. */
    public static Decimal similarity(String first, String second) {
        if (String.isBlank(first) || String.isBlank(second)) {
            return 0;
        }
        String a = first.replace(' ', '');
        String b = second.replace(' ', '');
        Integer longest = Math.max(a.length(), b.length());
        Decimal distance = a.getLevenshteinDistance(b);
        return 1 - (distance / longest);
    }

    /** Tells if all words of the shorter name are, in order, at the start or end of the longer name. */
    public static Boolean isNameInside(String first, String second) {
        if (String.isBlank(first) || String.isBlank(second) || first == second) {
            return false;
        }
        String shorter = first.length() < second.length() ? first : second;
        String longer = first.length() < second.length() ? second : first;
        if (shorter.length() < 4) {
            return false;
        }
        return longer.startsWith(shorter + ' ') || longer.endsWith(' ' + shorter);
    }

    public static String removeAccents(String value) {
        String result = value;
        for (Integer i = 0; i < ACCENTED.length(); i++) {
            result = result.replace(ACCENTED.substring(i, i + 1), PLAIN.substring(i, i + 1));
        }
        return result.replace('ß', 'ss').replace('æ', 'ae').replace('œ', 'oe');
    }
}
