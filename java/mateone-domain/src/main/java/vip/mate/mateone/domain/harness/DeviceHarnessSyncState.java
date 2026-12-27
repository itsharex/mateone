package vip.mate.mateone.domain.harness;

public record DeviceHarnessSyncState(
        String deviceId,
        String accountId,
        String tenantId,
        String appliedBundleVersion,
        String appliedBundleEtag,
        String syncStatus,
        String installedHarnessesJson,
        String installedSkillsJson,
        String installedMcpServersJson,
        String runtimeVersion,
        String lastError,
        long lastSyncedAt,
        long updatedAt
) {
}
