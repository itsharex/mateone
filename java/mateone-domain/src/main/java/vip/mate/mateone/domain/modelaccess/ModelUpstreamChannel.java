package vip.mate.mateone.domain.modelaccess;

public record ModelUpstreamChannel(
        String id,
        String modelId,
        String channelName,
        String vendor,
        String protocolType,
        String upstreamBaseUrl,
        String upstreamModelId,
        String apiKeyEncrypted,
        int weight,
        int priority,
        String region,
        int rpmLimit,
        boolean enabled,
        String healthStatus,
        int consecutiveFailures,
        long cooldownUntil,
        String lastError,
        Long lastUsedAt,
        long createdAt,
        long updatedAt
) {
    public boolean isAvailableAt(long nowMs) {
        return enabled && cooldownUntil <= nowMs;
    }

    public String effectiveUpstreamModelId() {
        return (upstreamModelId != null && !upstreamModelId.isBlank()) ? upstreamModelId.trim() : modelId;
    }

    public ModelUpstreamChannel withSuccess(long nowMs) {
        return new ModelUpstreamChannel(
                id, modelId, channelName, vendor, protocolType, upstreamBaseUrl, upstreamModelId,
                apiKeyEncrypted, weight, priority, region, rpmLimit, enabled,
                "healthy", 0, 0L, null, nowMs, createdAt, nowMs
        );
    }

    public ModelUpstreamChannel withFailure(long nowMs, long cooldownMs, String error) {
        String truncated = error == null ? null : (error.length() > 500 ? error.substring(0, 500) : error);
        long safeCooldown = Math.max(0L, cooldownMs);
        String nextStatus = safeCooldown > 0L ? "cooldown" : "degraded";
        return new ModelUpstreamChannel(
                id, modelId, channelName, vendor, protocolType, upstreamBaseUrl, upstreamModelId,
                apiKeyEncrypted, weight, priority, region, rpmLimit, enabled,
                nextStatus, consecutiveFailures + 1, nowMs + safeCooldown, truncated, nowMs, createdAt, nowMs
        );
    }

    public ModelUpstreamChannel withResetHealth(long nowMs) {
        return new ModelUpstreamChannel(
                id, modelId, channelName, vendor, protocolType, upstreamBaseUrl, upstreamModelId,
                apiKeyEncrypted, weight, priority, region, rpmLimit, enabled,
                "healthy", 0, 0L, null, lastUsedAt, createdAt, nowMs
        );
    }
}
