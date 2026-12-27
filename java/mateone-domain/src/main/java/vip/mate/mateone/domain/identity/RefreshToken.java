package vip.mate.mateone.domain.identity;

public record RefreshToken(
        String id,
        String accountId,
        String tokenHash,
        String familyId,
        String replacedById,
        boolean revoked,
        long expiresAt,
        long createdAt,
        Long lastUsedAt
) {
    public RefreshToken withReplacedBy(String nextId, long usedAt) {
        return new RefreshToken(id, accountId, tokenHash, familyId, nextId, true, expiresAt, createdAt, usedAt);
    }

    public RefreshToken withRevoked(boolean isRevoked) {
        return new RefreshToken(id, accountId, tokenHash, familyId, replacedById, isRevoked, expiresAt, createdAt, lastUsedAt);
    }
}
