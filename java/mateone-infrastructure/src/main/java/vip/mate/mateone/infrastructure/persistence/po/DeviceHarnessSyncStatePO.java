package vip.mate.mateone.infrastructure.persistence.po;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;

@TableName("device_harness_sync_states")
public class DeviceHarnessSyncStatePO {

    @TableId(type = IdType.INPUT)
    private String deviceId;
    private String accountId;
    private String tenantId;
    private String appliedBundleVersion;
    private String appliedBundleEtag;
    private String syncStatus;
    private String installedHarnessesJson;
    private String installedSkillsJson;
    private String installedMcpServersJson;
    private String runtimeVersion;
    private String lastError;
    private long lastSyncedAt;
    private long updatedAt;

    public String getDeviceId() { return deviceId; }
    public void setDeviceId(String deviceId) { this.deviceId = deviceId; }
    public String getAccountId() { return accountId; }
    public void setAccountId(String accountId) { this.accountId = accountId; }
    public String getTenantId() { return tenantId; }
    public void setTenantId(String tenantId) { this.tenantId = tenantId; }
    public String getAppliedBundleVersion() { return appliedBundleVersion; }
    public void setAppliedBundleVersion(String appliedBundleVersion) { this.appliedBundleVersion = appliedBundleVersion; }
    public String getAppliedBundleEtag() { return appliedBundleEtag; }
    public void setAppliedBundleEtag(String appliedBundleEtag) { this.appliedBundleEtag = appliedBundleEtag; }
    public String getSyncStatus() { return syncStatus; }
    public void setSyncStatus(String syncStatus) { this.syncStatus = syncStatus; }
    public String getInstalledHarnessesJson() { return installedHarnessesJson; }
    public void setInstalledHarnessesJson(String installedHarnessesJson) { this.installedHarnessesJson = installedHarnessesJson; }
    public String getInstalledSkillsJson() { return installedSkillsJson; }
    public void setInstalledSkillsJson(String installedSkillsJson) { this.installedSkillsJson = installedSkillsJson; }
    public String getInstalledMcpServersJson() { return installedMcpServersJson; }
    public void setInstalledMcpServersJson(String installedMcpServersJson) { this.installedMcpServersJson = installedMcpServersJson; }
    public String getRuntimeVersion() { return runtimeVersion; }
    public void setRuntimeVersion(String runtimeVersion) { this.runtimeVersion = runtimeVersion; }
    public String getLastError() { return lastError; }
    public void setLastError(String lastError) { this.lastError = lastError; }
    public long getLastSyncedAt() { return lastSyncedAt; }
    public void setLastSyncedAt(long lastSyncedAt) { this.lastSyncedAt = lastSyncedAt; }
    public long getUpdatedAt() { return updatedAt; }
    public void setUpdatedAt(long updatedAt) { this.updatedAt = updatedAt; }
}
