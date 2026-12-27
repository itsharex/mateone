package vip.mate.mateone.domain.identity;

public record PasswordResetToken(
        String id,
        String accountId,
        String tokenHash,
        boolean used,
        long expiresAt,
        long createdAt
) {
    public PasswordResetToken withUsed(boolean isUsed) {
        return new PasswordResetToken(id, accountId, tokenHash, isUsed, expiresAt, createdAt);
    }
}
