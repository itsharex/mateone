package vip.mate.mateone.infrastructure.persistence.adapter;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import org.springframework.stereotype.Repository;
import vip.mate.mateone.domain.harness.DeviceControlCommand;
import vip.mate.mateone.domain.harness.DeviceControlRepository;
import vip.mate.mateone.domain.harness.DeviceHarnessSyncState;
import vip.mate.mateone.infrastructure.persistence.mapper.DeviceControlCommandMapper;
import vip.mate.mateone.infrastructure.persistence.mapper.DeviceHarnessSyncStateMapper;
import vip.mate.mateone.infrastructure.persistence.po.DeviceControlCommandPO;
import vip.mate.mateone.infrastructure.persistence.po.DeviceHarnessSyncStatePO;

import java.util.List;
import java.util.Optional;

@Repository
public class DeviceControlRepositoryAdapter implements DeviceControlRepository {

    private final DeviceHarnessSyncStateMapper syncMapper;
    private final DeviceControlCommandMapper commandMapper;

    public DeviceControlRepositoryAdapter(
            DeviceHarnessSyncStateMapper syncMapper,
            DeviceControlCommandMapper commandMapper
    ) {
        this.syncMapper = syncMapper;
        this.commandMapper = commandMapper;
    }

    @Override
    public DeviceHarnessSyncState saveSyncState(DeviceHarnessSyncState s) {
        DeviceHarnessSyncStatePO po = new DeviceHarnessSyncStatePO();
        po.setDeviceId(s.deviceId());
        po.setAccountId(s.accountId());
        po.setTenantId(s.tenantId());
        po.setAppliedBundleVersion(s.appliedBundleVersion());
        po.setAppliedBundleEtag(s.appliedBundleEtag());
        po.setSyncStatus(s.syncStatus());
        po.setInstalledHarnessesJson(s.installedHarnessesJson());
        po.setInstalledSkillsJson(s.installedSkillsJson());
        po.setInstalledMcpServersJson(s.installedMcpServersJson());
        po.setRuntimeVersion(s.runtimeVersion());
        po.setLastError(s.lastError());
        po.setLastSyncedAt(s.lastSyncedAt());
        po.setUpdatedAt(s.updatedAt());
        if (syncMapper.selectById(s.deviceId()) == null) {
            syncMapper.insert(po);
        } else {
            syncMapper.updateById(po);
        }
        return s;
    }

    @Override
    public Optional<DeviceHarnessSyncState> findSyncStateByDeviceId(String deviceId) {
        return Optional.ofNullable(syncMapper.selectById(deviceId))
                .map(DeviceControlRepositoryAdapter::toSyncDomain);
    }

    @Override
    public List<DeviceHarnessSyncState> findSyncStatesByTenantId(String tenantId) {
        return syncMapper.selectList(new LambdaQueryWrapper<DeviceHarnessSyncStatePO>()
                        .eq(DeviceHarnessSyncStatePO::getTenantId, tenantId)
                        .orderByDesc(DeviceHarnessSyncStatePO::getUpdatedAt))
                .stream()
                .map(DeviceControlRepositoryAdapter::toSyncDomain)
                .toList();
    }

    @Override
    public List<DeviceHarnessSyncState> findSyncStatesByAccountId(String accountId) {
        return syncMapper.selectList(new LambdaQueryWrapper<DeviceHarnessSyncStatePO>()
                        .eq(DeviceHarnessSyncStatePO::getAccountId, accountId)
                        .orderByDesc(DeviceHarnessSyncStatePO::getUpdatedAt))
                .stream()
                .map(DeviceControlRepositoryAdapter::toSyncDomain)
                .toList();
    }

    @Override
    public DeviceControlCommand saveCommand(DeviceControlCommand c) {
        DeviceControlCommandPO po = new DeviceControlCommandPO();
        po.setId(c.id());
        po.setDeviceId(c.deviceId());
        po.setAccountId(c.accountId());
        po.setTenantId(c.tenantId());
        po.setCommandType(c.commandType());
        po.setPayloadJson(c.payloadJson());
        po.setStatus(c.status());
        po.setResultJson(c.resultJson());
        po.setIssuedBy(c.issuedBy());
        po.setCreatedAt(c.createdAt());
        po.setAckedAt(c.ackedAt());
        po.setExpiresAt(c.expiresAt());
        if (commandMapper.selectById(c.id()) == null) {
            commandMapper.insert(po);
        } else {
            commandMapper.updateById(po);
        }
        return c;
    }

    @Override
    public Optional<DeviceControlCommand> findCommandById(String id) {
        return Optional.ofNullable(commandMapper.selectById(id))
                .map(DeviceControlRepositoryAdapter::toCommandDomain);
    }

    @Override
    public List<DeviceControlCommand> findPendingCommandsForDevice(String deviceId, long nowMs) {
        return commandMapper.selectList(new LambdaQueryWrapper<DeviceControlCommandPO>()
                        .eq(DeviceControlCommandPO::getDeviceId, deviceId)
                        .eq(DeviceControlCommandPO::getStatus, "pending")
                        .gt(DeviceControlCommandPO::getExpiresAt, nowMs)
                        .orderByAsc(DeviceControlCommandPO::getCreatedAt))
                .stream()
                .map(DeviceControlRepositoryAdapter::toCommandDomain)
                .toList();
    }

    @Override
    public List<DeviceControlCommand> findCommandsByDeviceId(String deviceId, int limit) {
        return commandMapper.selectList(new LambdaQueryWrapper<DeviceControlCommandPO>()
                        .eq(DeviceControlCommandPO::getDeviceId, deviceId)
                        .orderByDesc(DeviceControlCommandPO::getCreatedAt)
                        .last("LIMIT " + Math.max(1, limit)))
                .stream()
                .map(DeviceControlRepositoryAdapter::toCommandDomain)
                .toList();
    }

    private static DeviceHarnessSyncState toSyncDomain(DeviceHarnessSyncStatePO po) {
        return new DeviceHarnessSyncState(
                po.getDeviceId(),
                po.getAccountId(),
                po.getTenantId(),
                po.getAppliedBundleVersion(),
                po.getAppliedBundleEtag(),
                po.getSyncStatus(),
                po.getInstalledHarnessesJson(),
                po.getInstalledSkillsJson(),
                po.getInstalledMcpServersJson(),
                po.getRuntimeVersion(),
                po.getLastError(),
                po.getLastSyncedAt(),
                po.getUpdatedAt()
        );
    }

    private static DeviceControlCommand toCommandDomain(DeviceControlCommandPO po) {
        return new DeviceControlCommand(
                po.getId(),
                po.getDeviceId(),
                po.getAccountId(),
                po.getTenantId(),
                po.getCommandType(),
                po.getPayloadJson(),
                po.getStatus(),
                po.getResultJson(),
                po.getIssuedBy(),
                po.getCreatedAt(),
                po.getAckedAt(),
                po.getExpiresAt()
        );
    }
}
