package vip.mate.mateone.infrastructure.security;

import io.jsonwebtoken.Claims;
import io.jsonwebtoken.JwtException;
import io.jsonwebtoken.Jwts;
import io.jsonwebtoken.security.Keys;
import org.springframework.stereotype.Component;
import vip.mate.mateone.application.port.TokenIssuerPort;
import vip.mate.mateone.infrastructure.config.MateOneProperties;

import javax.crypto.SecretKey;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Instant;
import java.util.Date;
import java.util.Optional;

@Component
public class JjwtTokenIssuerAdapter implements TokenIssuerPort {

    private final SecretKey key;
    private final MateOneProperties properties;

    public JjwtTokenIssuerAdapter(MateOneProperties properties) {
        this.properties = properties;
        this.key = deriveKey(properties.getJwt().getSecret());
    }

    private static SecretKey deriveKey(String secret) {
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256")
                    .digest(secret.getBytes(StandardCharsets.UTF_8));
            return Keys.hmacShaKeyFor(digest);
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }

    @Override
    public String issueAccessToken(String accountId, String username, String role, boolean localSkip) {
        return issueAccessToken(accountId, username, role, localSkip, 1);
    }

    @Override
    public String issueRefreshToken(String accountId, String username, String role, boolean localSkip) {
        return issueRefreshToken(accountId, username, role, localSkip, 1);
    }

    @Override
    public String issueAccessToken(String accountId, String username, String role, boolean localSkip, int tokenVersion) {
        return issue(accountId, username, role, localSkip, "access", Math.max(1, tokenVersion), properties.getJwt().getAccessTtlSeconds());
    }

    @Override
    public String issueRefreshToken(String accountId, String username, String role, boolean localSkip, int tokenVersion) {
        return issue(accountId, username, role, localSkip, "refresh", Math.max(1, tokenVersion), properties.getJwt().getRefreshTtlSeconds());
    }

    private String issue(String accountId, String username, String role, boolean localSkip, String typ, int tokenVersion, long ttlSec) {
        Instant now = Instant.now();
        return Jwts.builder()
                .id(java.util.UUID.randomUUID().toString())
                .subject(accountId)
                .claim("username", username)
                .claim("role", role)
                .claim("localSkip", localSkip)
                .claim("typ", typ)
                .claim("tv", tokenVersion)
                .issuedAt(Date.from(now))
                .expiration(Date.from(now.plusSeconds(ttlSec)))
                .signWith(key)
                .compact();
    }

    @Override
    public Optional<TokenClaims> parseAndVerify(String token) {
        try {
            Claims claims = Jwts.parser()
                    .verifyWith(key)
                    .build()
                    .parseSignedClaims(token)
                    .getPayload();
            Integer tv = claims.get("tv", Integer.class);
            int tokenVersion = (tv == null || tv < 1) ? 1 : tv;
            return Optional.of(new TokenClaims(
                    claims.getSubject(),
                    claims.get("username", String.class),
                    claims.get("role", String.class),
                    Boolean.TRUE.equals(claims.get("localSkip", Boolean.class)),
                    claims.get("typ", String.class),
                    tokenVersion
            ));
        } catch (JwtException | IllegalArgumentException ex) {
            return Optional.empty();
        }
    }
}
