/**
 * Gets the company domain from a website or an email address.
 */
public with sharing class DomainRules {
    // These endings have two parts. The company name is the part before them.
    private static final Set<String> TWO_PART_ENDINGS = new Set<String>{
        'co.uk', 'org.uk', 'ac.uk', 'gov.uk', 'ltd.uk', 'plc.uk',
        'com.au', 'net.au', 'org.au', 'edu.au', 'gov.au',
        'co.nz', 'org.nz', 'co.jp', 'ne.jp', 'or.jp', 'ac.jp',
        'com.br', 'net.br', 'org.br', 'com.mx', 'com.ar', 'com.co', 'com.pe', 'com.cl',
        'co.in', 'net.in', 'org.in', 'co.za', 'org.za', 'co.kr', 'or.kr',
        'com.cn', 'net.cn', 'org.cn', 'com.hk', 'com.tw', 'com.sg', 'com.my', 'co.id',
        'co.th', 'com.ph', 'com.vn', 'com.tr', 'co.il', 'com.sa', 'com.eg', 'com.ng',
        'co.ke', 'com.ua', 'com.pl', 'com.pt', 'com.es', 'com.gr'
    };

    // Many unrelated companies use these domains.
    private static final Set<String> SHARED_DOMAINS = new Set<String>{
        'gmail.com', 'googlemail.com', 'yahoo.com', 'outlook.com', 'hotmail.com', 'live.com',
        'msn.com', 'aol.com', 'icloud.com', 'me.com', 'mac.com', 'proton.me', 'protonmail.com',
        'gmx.com', 'gmx.de', 'web.de', 'mail.com', 'mail.ru', 'yandex.ru', 'qq.com', '163.com',
        'comcast.net', 'verizon.net', 'att.net', 'sbcglobal.net',
        'linkedin.com', 'facebook.com', 'twitter.com', 'x.com', 'instagram.com', 'youtube.com',
        'crunchbase.com', 'wikipedia.org', 'bit.ly', 'linktr.ee',
        'wixsite.com', 'wordpress.com', 'blogspot.com', 'weebly.com', 'squarespace.com',
        'myshopify.com', 'github.io', 'herokuapp.com', 'webflow.io', 'godaddysites.com',
        'example.com', 'test.com', 'none.com', 'na.com', 'unknown.com'
    };

    /** Returns the host name, or null if the value is not a website. */
    public static String host(String website) {
        if (String.isBlank(website)) {
            return null;
        }
        String value = website.trim().toLowerCase();
        value = value.replaceFirst('^[a-z][a-z0-9+.-]*://', '');
        value = value.replaceFirst('[/?#].*$', '');
        value = value.replaceFirst('^.*@', '');
        value = value.replaceFirst(':[0-9]+$', '');
        value = value.replaceFirst('^www[0-9]?\\.', '');
        value = value.removeEnd('.');
        if (!Pattern.matches('([a-z0-9]([a-z0-9-]*[a-z0-9])?\\.)+[a-z][a-z0-9-]*[a-z0-9]', value)) {
            return null;
        }
        return value;
    }

    /** Returns the registered domain. For us.example.co.uk, this is example.co.uk. */
    public static String registeredDomain(String website) {
        String hostName = host(website);
        if (hostName == null) {
            return null;
        }
        List<String> parts = hostName.split('\\.');
        Integer count = parts.size();
        Integer keep = 2;
        if (count >= 2) {
            String ending = parts[count - 2] + '.' + parts[count - 1];
            if (TWO_PART_ENDINGS.contains(ending)) {
                keep = 3;
            }
        }
        if (count < keep) {
            return null;
        }
        List<String> kept = new List<String>();
        for (Integer i = count - keep; i < count; i++) {
            kept.add(parts[i]);
        }
        return String.join(kept, '.');
    }

    /** Returns the registered domain, or null if many companies share the domain. */
    public static String companyDomain(String website) {
        String domain = registeredDomain(website);
        if (domain == null || SHARED_DOMAINS.contains(domain)) {
            return null;
        }
        return domain;
    }

    /** Returns the first part of the company domain. For acme.co.uk, this is acme. */
    public static String mainWord(String website) {
        String domain = companyDomain(website);
        return domain == null ? null : domain.substringBefore('.');
    }

    /** Returns the company domain of an email address. */
    public static String emailDomain(String email) {
        if (String.isBlank(email) || !email.contains('@')) {
            return null;
        }
        return companyDomain(email.substringAfterLast('@'));
    }
}
