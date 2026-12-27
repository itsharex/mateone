package vip.mate.mateone.domain.harness;

public record DeviceControlCommand(
        String id,
        String deviceId,
        String accountId,
        String tenantId,
        String commandType,
        String payloadJson,
        String status,
        String resultJson,
        String issuedBy,
        long createdAt,
        Long ackedAt,
        long expiresAt
) {
    public DeviceControlCommand withAck(String nextStatus, String nextResultJson, long ackTimestamp) {
        return new DeviceControlCommand(
                id, deviceId, accountId, tenantId, commandType, payloadJson,
                nextStatus, nextResultJson, issuedBy, createdAt, ackTimestamp, expiresAt
        );
    }
}
