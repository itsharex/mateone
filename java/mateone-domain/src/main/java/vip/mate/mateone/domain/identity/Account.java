package vip.mate.mateone.domain.identity;

import vip.mate.mateone.domain.shared.LocaleCode;
import vip.mate.mateone.domain.shared.ThemeMode;

public record Account(
        String id,
        String username,
        String email,
        String passwordHash,
        String displayName,
        String region,
        LocaleCode locale,
        ThemeMode themeMode,
        String themeId,
        boolean skipLoginLocal,
        String status,
        String role,
        long createdAt,
        long updatedAt,
        int tokenVersion
) {
    public Account(
            String id,
            String username,
            String email,
            String passwordHash,
            String displayName,
            String region,
            LocaleCode locale,
            ThemeMode themeMode,
            String themeId,
            boolean skipLoginLocal,
            String status,
            String role,
            long createdAt,
            long updatedAt
    ) {
        this(id, username, email, passwordHash, displayName, region, locale, themeMode,
                themeId, skipLoginLocal, status, role, createdAt, updatedAt, 1);
    }

    public Account withPasswordAndNextTokenVersion(String newPasswordHash, long now) {
        return new Account(
                id, username, email, newPasswordHash, displayName, region, locale, themeMode,
                themeId, skipLoginLocal, status, role, createdAt, now, Math.max(1, tokenVersion) + 1
        );
    }

    public Account withNextTokenVersion(long now) {
        return new Account(
                id, username, email, passwordHash, displayName, region, locale, themeMode,
                themeId, skipLoginLocal, status, role, createdAt, now, Math.max(1, tokenVersion) + 1
        );
    }

    public Account withProfile(String newDisplayName, String newEmail, String newRegion, long now) {
        return new Account(
                id, username, newEmail, passwordHash, newDisplayName, newRegion, locale, themeMode,
                themeId, skipLoginLocal, status, role, createdAt, now, tokenVersion
        );
    }

    public Account withStatus(String newStatus, long now) {
        return new Account(
                id, username, email, passwordHash, displayName, region, locale, themeMode,
                themeId, skipLoginLocal, newStatus, role, createdAt, now, tokenVersion
        );
    }
}
