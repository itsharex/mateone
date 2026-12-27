package vip.mate.mateone.domain.identity;

import java.util.Optional;

public interface RefreshTokenRepository {

    RefreshToken save(RefreshToken token);

    Optional<RefreshToken> findByTokenHash(String tokenHash);

    void revokeFamily(String familyId);

    void revokeAllByAccountId(String accountId);
}
