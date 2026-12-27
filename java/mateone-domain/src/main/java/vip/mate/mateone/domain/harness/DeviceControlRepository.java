package vip.mate.mateone.domain.harness;

import java.util.List;
import java.util.Optional;

public interface DeviceControlRepository {

    DeviceHarnessSyncState saveSyncState(DeviceHarnessSyncState state);

    Optional<DeviceHarnessSyncState> findSyncStateByDeviceId(String deviceId);

    List<DeviceHarnessSyncState> findSyncStatesByTenantId(String tenantId);

    List<DeviceHarnessSyncState> findSyncStatesByAccountId(String accountId);

    DeviceControlCommand saveCommand(DeviceControlCommand command);

    Optional<DeviceControlCommand> findCommandById(String id);

    List<DeviceControlCommand> findPendingCommandsForDevice(String deviceId, long nowMs);

    List<DeviceControlCommand> findCommandsByDeviceId(String deviceId, int limit);
}
