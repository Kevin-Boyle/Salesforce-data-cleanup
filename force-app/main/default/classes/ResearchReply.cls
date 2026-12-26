/**
 * Reads the answer from Claude, and keeps only the values that have a source which Claude opened or found.
 */
public with sharing class ResearchReply {
    public class ReplyException extends Exception {
    }

    // Prices in USD for one token, from the Anthropic price list on 2026-12-26.
    private static final Decimal INPUT_PRICE = 0.0000001;
    private static final Decimal OUTPUT_PRICE = 0.0000005;
    // A prompt of more than 100,000 tokens costs five times as much.
    private static final Integer LONG_PROMPT = 100000;
    private static final Integer LONG_PROMPT_FACTOR = 5;
    private static final Decimal SEARCH_PRICE = 0.01;

    public Decimal cost = 0;
    /** Set if the answer is not usable, or if the pages were about a different company. */
    public String problem;
    public List<Research_Value__c> values = new List<Research_Value__c>();
    public Set<String> foundKeys = new Set<String>();

    // The key is the page address. The value is the page text, or null if the app did not get the text.
    private final Map<String, String> pages = new Map<String, String>();
    private final Map<String, String> requestedUrls = new Map<String, String>();

    /** @param wanted the fields to fill. The key is the name that Claude uses. */
    public ResearchReply(String body, Map<String, String> wanted, Account item) {
        Map<String, Object> message = (Map<String, Object>) JSON.deserializeUntyped(body);
        cost = costOf((Map<String, Object>) message.get('usage'));
        String stopReason = (String) message.get('stop_reason');
        if (stopReason != 'end_turn') {
            problem = stopReason == 'refusal'
                ? 'Claude declined this request.'
                : 'Claude did not complete the answer (' + stopReason + ').';
            return;
        }
        String answerText;
        for (Object entry : (List<Object>) message.get('content')) {
            Map<String, Object> block = (Map<String, Object>) entry;
            if (block.get('type') == 'text') {
                // The answer is in the last text block. The blocks before it are notes.
                answerText = (String) block.get('text');
            } else {
                readTool(block);
            }
        }
        if (String.isBlank(answerText)) {
            problem = 'Claude gave no answer.';
            return;
        }
        Map<String, Object> answer = (Map<String, Object>) JSON.deserializeUntyped(answerText);
        if (answer.get('same_company') != true) {
            problem = 'Claude could not confirm that the pages are about this company. ' + (String) answer.get('reason');
            return;
        }
        for (Object entry : (List<Object>) answer.get('values')) {
            addValue((Map<String, Object>) entry, wanted, item);
        }
    }

    @TestVisible
    private static Decimal costOf(Map<String, Object> usage) {
        Decimal input = numberOf(usage, 'input_tokens') + numberOf(usage, 'cache_read_input_tokens') +
            numberOf(usage, 'cache_creation_input_tokens');
        // The usage is a total for all steps. The high price can make this result more than the bill, but not less.
        Integer factor = input > LONG_PROMPT ? LONG_PROMPT_FACTOR : 1;
        Map<String, Object> tools = (Map<String, Object>) usage.get('server_tool_use');
        Decimal searches = tools == null ? 0 : numberOf(tools, 'web_search_requests');
        return factor * (input * INPUT_PRICE + numberOf(usage, 'output_tokens') * OUTPUT_PRICE) + searches * SEARCH_PRICE;
    }

    private static Decimal numberOf(Map<String, Object> source, String name) {
        Object found = source.get(name);
        return found == null ? 0 : Decimal.valueOf(String.valueOf(found));
    }

    private void readTool(Map<String, Object> block) {
        String blockType = (String) block.get('type');
        if (blockType == 'server_tool_use') {
            Map<String, Object> input = (Map<String, Object>) block.get('input');
            requestedUrls.put((String) block.get('id'), (String) input.get('url'));
        } else if (blockType == 'web_search_tool_result' && block.get('content') instanceof List<Object>) {
            for (Object entry : (List<Object>) block.get('content')) {
                addPage((String) ((Map<String, Object>) entry).get('url'), null);
            }
        } else if (blockType == 'web_fetch_tool_result') {
            Map<String, Object> result = (Map<String, Object>) block.get('content');
            if (result.get('type') == 'web_fetch_result') {
                String text = pageText(result);
                addPage((String) result.get('url'), text);
                // The website can send the request to a different address.
                addPage(requestedUrls.get((String) block.get('tool_use_id')), text);
            }
        }
    }

    private static String pageText(Map<String, Object> result) {
        Map<String, Object> document = (Map<String, Object>) result.get('content');
        Map<String, Object> source = (Map<String, Object>) document.get('source');
        // The app cannot read a PDF, so it cannot check quotes from it.
        return source.get('type') == 'text' ? (String) source.get('data') : null;
    }

    private void addPage(String url, String text) {
        String key = ResearchRules.pageKey(url);
        if (key != null && (text != null || !pages.containsKey(key))) {
            pages.put(key, text);
        }
    }

    private void addValue(Map<String, Object> entry, Map<String, String> wanted, Account item) {
        String key = (String) entry.get('field');
        String found = ((String) entry.get('value'))?.trim();
        String url = (String) entry.get('source_url');
        String quote = (String) entry.get('quote');
        String page = ResearchRules.pageKey(url);
        Boolean isUsable =
            wanted.containsKey(key) && !foundKeys.contains(key) && ValueRules.hasValue(found) &&
            page != null && pages.containsKey(page) && !String.isBlank(quote);
        if (!isUsable) {
            return;
        }
        String text = pages.get(page);
        if (text != null && !ResearchRules.hasQuote(text, quote)) {
            return;
        }
        if ((key == 'employees' || key == 'revenue') && !(ResearchRules.hasDigit(found) && ResearchRules.hasDigit(quote))) {
            return;
        }
        String moneyCode = (String) entry.get('currency');
        String toSave;
        try {
            toSave = ResearchFields.toFieldValue(key, wanted.get(key), found, moneyCode, item);
        } catch (ReplyException error) {
            return;
        }
        foundKeys.add(key);
        values.add(new Research_Value__c(
            Field__c = wanted.get(key),
            Found__c = (key == 'revenue' && moneyCode != null ? moneyCode + ' ' + found : found).left(4000),
            Value__c = toSave,
            Source_Url__c = url.left(2000),
            Quote__c = quote.left(2000),
            Quote_Checked__c = text != null,
            Status__c = 'Open'
        ));
    }
}
