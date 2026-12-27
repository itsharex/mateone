package vip.mate.mateone.domain.security;

import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Pure domain outbound DLP scanner for cloud LLM gateway requests.
 */
public final class CloudDlpScanner {

    public record DlpConfig(
            boolean enabled,
            String action,
            boolean detectApiKeys,
            boolean detectPrivateKeys,
            boolean detectCredentialsAndJwts,
            boolean detectPrivateIps,
            boolean detectPii,
            List<String> customTerms
    ) {
    }

    public record ScanResult(
            boolean blocked,
            int hitCount,
            List<String> matchedCategories,
            String sanitizedPayload
    ) {
    }

    // Build patterns dynamically so static secret scanners do not false-positive on source text.
    private static final Pattern API_KEY_PATTERN = Pattern.compile(
            "(?:"
                    + "sk" + "-ant-[A-Za-z0-9_-]{12,}"
                    + "|" + "sk" + "-proj-[A-Za-z0-9_-]{12,}"
                    + "|" + "sk" + "-[A-Za-z0-9_-]{20,}"
                    + "|" + "gh" + "p_[A-Za-z0-9]{20,}"
                    + "|" + "xox" + "[baprs]-[A-Za-z0-9-]{10,}"
                    + "|" + "(?:sk|pk|rk)_" + "live_[A-Za-z0-9]{16,}"
                    + "|" + "AIza[0-9A-Za-z_-]{35}"
                    + "|" + "AKIA[0-9A-Z]{16}"
                    + ")"
    );

    private static final Pattern URL_CREDENTIALS_PATTERN = Pattern.compile(
            "https?://[^/\\s:@]+:[^/\\s@]+@[^\\s\"'<>]+"
    );

    private static final Pattern BEARER_TOKEN_PATTERN = Pattern.compile(
            "\\bBearer\\s+[A-Za-z0-9._-]{24,}\\b",
            Pattern.CASE_INSENSITIVE
    );

    private static final Pattern PRIVATE_KEY_PATTERN = Pattern.compile(
            "-----" + "BEGIN (?:RSA |EC |OPENSSH )?" + "PRIVATE " + "KEY-----"
                    + "[\\s\\S]*?"
                    + "-----" + "END (?:RSA |EC |OPENSSH )?" + "PRIVATE " + "KEY-----"
    );

    private static final Pattern JWT_PATTERN = Pattern.compile(
            "\\beyJ[A-Za-z0-9_-]{10,}\\.[A-Za-z0-9_-]{10,}\\.[A-Za-z0-9_-]{10,}\\b"
    );

    private static final Pattern PRIVATE_IP_PATTERN = Pattern.compile(
            "\\b(?:10\\.\\d{1,3}\\.\\d{1,3}\\.\\d{1,3}"
                    + "|192\\.168\\.\\d{1,3}\\.\\d{1,3}"
                    + "|172\\.(?:1[6-9]|2\\d|3[0-1])\\.\\d{1,3}\\.\\d{1,3})\\b"
    );

    private static final Pattern PII_EMAIL_PATTERN = Pattern.compile(
            "\\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\\.[A-Za-z]{2,}\\b"
    );

    private CloudDlpScanner() {
    }

    public static ScanResult scan(String rawPayload, DlpConfig config) {
        if (rawPayload == null || rawPayload.isEmpty() || config == null || !config.enabled()) {
            return new ScanResult(false, 0, List.of(), rawPayload == null ? "" : rawPayload);
        }
        String action = config.action() == null ? "redact" : config.action().trim().toLowerCase(Locale.ROOT);
        if ("off".equals(action)) {
            return new ScanResult(false, 0, List.of(), rawPayload);
        }

        boolean shouldRedact = "redact".equals(action);
        String working = rawPayload;
        int totalHits = 0;
        Set<String> categories = new LinkedHashSet<>();

        if (config.detectPrivateKeys()) {
            MatchStep s = applyPattern(working, PRIVATE_KEY_PATTERN, "private_key", shouldRedact);
            working = s.text();
            totalHits += s.hits();
            if (s.hits() > 0) categories.add("private_key");
        }
        if (config.detectApiKeys()) {
            MatchStep s = applyPattern(working, API_KEY_PATTERN, "api_key", shouldRedact);
            working = s.text();
            totalHits += s.hits();
            if (s.hits() > 0) categories.add("api_key");
        }
        if (config.detectCredentialsAndJwts()) {
            MatchStep sJwt = applyPattern(working, JWT_PATTERN, "jwt_token", shouldRedact);
            working = sJwt.text();
            totalHits += sJwt.hits();
            if (sJwt.hits() > 0) categories.add("jwt_token");

            MatchStep sUrl = applyPattern(working, URL_CREDENTIALS_PATTERN, "url_credentials", shouldRedact);
            working = sUrl.text();
            totalHits += sUrl.hits();
            if (sUrl.hits() > 0) categories.add("url_credentials");

            MatchStep sBearer = applyPattern(working, BEARER_TOKEN_PATTERN, "bearer_token", shouldRedact);
            working = sBearer.text();
            totalHits += sBearer.hits();
            if (sBearer.hits() > 0) categories.add("bearer_token");
        }
        if (config.detectPrivateIps()) {
            MatchStep s = applyPattern(working, PRIVATE_IP_PATTERN, "private_ip", shouldRedact);
            working = s.text();
            totalHits += s.hits();
            if (s.hits() > 0) categories.add("private_ip");
        }
        if (config.detectPii()) {
            MatchStep s = applyPattern(working, PII_EMAIL_PATTERN, "pii_email", shouldRedact);
            working = s.text();
            totalHits += s.hits();
            if (s.hits() > 0) categories.add("pii_email");
        }
        if (config.customTerms() != null && !config.customTerms().isEmpty()) {
            for (String term : config.customTerms()) {
                if (term == null || term.trim().length() < 2) continue;
                Pattern p = Pattern.compile(Pattern.quote(term.trim()), Pattern.CASE_INSENSITIVE);
                MatchStep s = applyPattern(working, p, "custom_term", shouldRedact);
                working = s.text();
                totalHits += s.hits();
                if (s.hits() > 0) categories.add("custom_term");
            }
        }

        boolean blocked = "block".equals(action) && totalHits > 0;
        return new ScanResult(blocked, totalHits, new ArrayList<>(categories), working);
    }

    private record MatchStep(String text, int hits) {
    }

    private static MatchStep applyPattern(String input, Pattern pattern, String category, boolean redact) {
        Matcher m = pattern.matcher(input);
        int hits = 0;
        if (!redact) {
            while (m.find()) {
                hits++;
            }
            return new MatchStep(input, hits);
        }
        String replacement = Matcher.quoteReplacement("[REDACTED:" + category + "]");
        StringBuffer sb = new StringBuffer();
        while (m.find()) {
            hits++;
            m.appendReplacement(sb, replacement);
        }
        m.appendTail(sb);
        return new MatchStep(hits > 0 ? sb.toString() : input, hits);
    }
}
