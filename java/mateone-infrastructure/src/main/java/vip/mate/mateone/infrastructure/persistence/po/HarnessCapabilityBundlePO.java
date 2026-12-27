package vip.mate.mateone.infrastructure.persistence.po;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;

@TableName("harness_capability_bundles")
public class HarnessCapabilityBundlePO {

    @TableId(type = IdType.INPUT)
    private String id;
    private String tenantId;
    private String targetRole;
    private String targetHarness;
    private String name;
    private String description;
    private String allowedHarnessesJson;
    private String blockedHarnessesJson;
    private String defaultHarness;
    private String defaultModelByHarnessJson;
    private String toolPolicyJson;
    private String systemRulesJson;
    private String mandatorySkillSlugsJson;
    private String recommendedSkillSlugsJson;
    private String managedMcpServersJson;
    private int maxStepsPerTurn;
    private int turnTimeoutSeconds;
    private String approvalMode;
    private boolean enabled;
    private int bundleVersion;
    private String updatedBy;
    private long createdAt;
    private long updatedAt;

    public String getId() { return id; }
    public void setId(String id) { this.id = id; }
    public String getTenantId() { return tenantId; }
    public void setTenantId(String tenantId) { this.tenantId = tenantId; }
    public String getTargetRole() { return targetRole; }
    public void setTargetRole(String targetRole) { this.targetRole = targetRole; }
    public String getTargetHarness() { return targetHarness; }
    public void setTargetHarness(String targetHarness) { this.targetHarness = targetHarness; }
    public String getName() { return name; }
    public void setName(String name) { this.name = name; }
    public String getDescription() { return description; }
    public void setDescription(String description) { this.description = description; }
    public String getAllowedHarnessesJson() { return allowedHarnessesJson; }
    public void setAllowedHarnessesJson(String allowedHarnessesJson) { this.allowedHarnessesJson = allowedHarnessesJson; }
    public String getBlockedHarnessesJson() { return blockedHarnessesJson; }
    public void setBlockedHarnessesJson(String blockedHarnessesJson) { this.blockedHarnessesJson = blockedHarnessesJson; }
    public String getDefaultHarness() { return defaultHarness; }
    public void setDefaultHarness(String defaultHarness) { this.defaultHarness = defaultHarness; }
    public String getDefaultModelByHarnessJson() { return defaultModelByHarnessJson; }
    public void setDefaultModelByHarnessJson(String defaultModelByHarnessJson) { this.defaultModelByHarnessJson = defaultModelByHarnessJson; }
    public String getToolPolicyJson() { return toolPolicyJson; }
    public void setToolPolicyJson(String toolPolicyJson) { this.toolPolicyJson = toolPolicyJson; }
    public String getSystemRulesJson() { return systemRulesJson; }
    public void setSystemRulesJson(String systemRulesJson) { this.systemRulesJson = systemRulesJson; }
    public String getMandatorySkillSlugsJson() { return mandatorySkillSlugsJson; }
    public void setMandatorySkillSlugsJson(String mandatorySkillSlugsJson) { this.mandatorySkillSlugsJson = mandatorySkillSlugsJson; }
    public String getRecommendedSkillSlugsJson() { return recommendedSkillSlugsJson; }
    public void setRecommendedSkillSlugsJson(String recommendedSkillSlugsJson) { this.recommendedSkillSlugsJson = recommendedSkillSlugsJson; }
    public String getManagedMcpServersJson() { return managedMcpServersJson; }
    public void setManagedMcpServersJson(String managedMcpServersJson) { this.managedMcpServersJson = managedMcpServersJson; }
    public int getMaxStepsPerTurn() { return maxStepsPerTurn; }
    public void setMaxStepsPerTurn(int maxStepsPerTurn) { this.maxStepsPerTurn = maxStepsPerTurn; }
    public int getTurnTimeoutSeconds() { return turnTimeoutSeconds; }
    public void setTurnTimeoutSeconds(int turnTimeoutSeconds) { this.turnTimeoutSeconds = turnTimeoutSeconds; }
    public String getApprovalMode() { return approvalMode; }
    public void setApprovalMode(String approvalMode) { this.approvalMode = approvalMode; }
    public boolean isEnabled() { return enabled; }
    public void setEnabled(boolean enabled) { this.enabled = enabled; }
    public int getBundleVersion() { return bundleVersion; }
    public void setBundleVersion(int bundleVersion) { this.bundleVersion = bundleVersion; }
    public String getUpdatedBy() { return updatedBy; }
    public void setUpdatedBy(String updatedBy) { this.updatedBy = updatedBy; }
    public long getCreatedAt() { return createdAt; }
    public void setCreatedAt(long createdAt) { this.createdAt = createdAt; }
    public long getUpdatedAt() { return updatedAt; }
    public void setUpdatedAt(long updatedAt) { this.updatedAt = updatedAt; }
}
