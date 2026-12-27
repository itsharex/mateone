package vip.mate.mateone.application.port;

import java.util.Optional;

public interface TokenIssuerPort {
    record TokenClaims(
            String accountId,
            String username,
            String role,
            boolean localSkip,
            String tokenType,
            int tokenVersion
    ) {
        public TokenClaims(String accountId, String username, String role, boolean localSkip, String tokenType) {
            this(accountId, username, role, localSkip, tokenType, 1);
        }
    }

    String issueAccessToken(String accountId, String username, String role, boolean localSkip);

    String issueRefreshToken(String accountId, String username, String role, boolean localSkip);

    default String issueAccessToken(String accountId, String username, String role, boolean localSkip, int tokenVersion) {
        return issueAccessToken(accountId, username, role, localSkip);
    }

    default String issueRefreshToken(String accountId, String username, String role, boolean localSkip, int tokenVersion) {
        return issueRefreshToken(accountId, username, role, localSkip);
    }

    Optional<TokenClaims> parseAndVerify(String token);
}
