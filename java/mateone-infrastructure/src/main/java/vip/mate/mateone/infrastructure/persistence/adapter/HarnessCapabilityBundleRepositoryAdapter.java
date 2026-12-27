package vip.mate.mateone.infrastructure.persistence.adapter;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import org.springframework.stereotype.Repository;
import vip.mate.mateone.domain.harness.HarnessCapabilityBundle;
import vip.mate.mateone.domain.harness.HarnessCapabilityBundleRepository;
import vip.mate.mateone.infrastructure.persistence.mapper.HarnessCapabilityBundleMapper;
import vip.mate.mateone.infrastructure.persistence.po.HarnessCapabilityBundlePO;

import java.util.List;
import java.util.Optional;

@Repository
public class HarnessCapabilityBundleRepositoryAdapter implements HarnessCapabilityBundleRepository {

    private final HarnessCapabilityBundleMapper mapper;

    public HarnessCapabilityBundleRepositoryAdapter(HarnessCapabilityBundleMapper mapper) {
        this.mapper = mapper;
    }

    @Override
    public List<HarnessCapabilityBundle> findByTenantId(String tenantId) {
        return mapper.selectList(new LambdaQueryWrapper<HarnessCapabilityBundlePO>()
                        .eq(HarnessCapabilityBundlePO::getTenantId, tenantId))
                .stream()
                .map(HarnessCapabilityBundleRepositoryAdapter::toDomain)
                .toList();
    }

    @Override
    public Optional<HarnessCapabilityBundle> findById(String id) {
        return Optional.ofNullable(mapper.selectById(id))
                .map(HarnessCapabilityBundleRepositoryAdapter::toDomain);
    }

    @Override
    public Optional<HarnessCapabilityBundle> findByScope(String tenantId, String targetRole, String targetHarness) {
        HarnessCapabilityBundlePO po = mapper.selectOne(new LambdaQueryWrapper<HarnessCapabilityBundlePO>()
                .eq(HarnessCapabilityBundlePO::getTenantId, tenantId)
                .eq(HarnessCapabilityBundlePO::getTargetRole, targetRole)
                .eq(HarnessCapabilityBundlePO::getTargetHarness, targetHarness)
                .last("LIMIT 1"));
        return Optional.ofNullable(po).map(HarnessCapabilityBundleRepositoryAdapter::toDomain);
    }

    @Override
    public HarnessCapabilityBundle save(HarnessCapabilityBundle b) {
        HarnessCapabilityBundlePO po = toPO(b);
        if (mapper.selectById(b.id()) == null) {
            mapper.insert(po);
        } else {
            mapper.updateById(po);
        }
        return b;
    }

    @Override
    public void deleteById(String id) {
        mapper.deleteById(id);
    }

    private static HarnessCapabilityBundlePO toPO(HarnessCapabilityBundle b) {
        HarnessCapabilityBundlePO po = new HarnessCapabilityBundlePO();
        po.setId(b.id());
        po.setTenantId(b.tenantId());
        po.setTargetRole(b.targetRole());
        po.setTargetHarness(b.targetHarness());
        po.setName(b.name());
        po.setDescription(b.description());
        po.setAllowedHarnessesJson(b.allowedHarnessesJson());
        po.setBlockedHarnessesJson(b.blockedHarnessesJson());
        po.setDefaultHarness(b.defaultHarness());
        po.setDefaultModelByHarnessJson(b.defaultModelByHarnessJson());
        po.setToolPolicyJson(b.toolPolicyJson());
        po.setSystemRulesJson(b.systemRulesJson());
        po.setMandatorySkillSlugsJson(b.mandatorySkillSlugsJson());
        po.setRecommendedSkillSlugsJson(b.recommendedSkillSlugsJson());
        po.setManagedMcpServersJson(b.managedMcpServersJson());
        po.setMaxStepsPerTurn(b.maxStepsPerTurn());
        po.setTurnTimeoutSeconds(b.turnTimeoutSeconds());
        po.setApprovalMode(b.approvalMode());
        po.setEnabled(b.enabled());
        po.setBundleVersion(b.bundleVersion());
        po.setUpdatedBy(b.updatedBy());
        po.setCreatedAt(b.createdAt());
        po.setUpdatedAt(b.updatedAt());
        return po;
    }

    private static HarnessCapabilityBundle toDomain(HarnessCapabilityBundlePO po) {
        return new HarnessCapabilityBundle(
                po.getId(),
                po.getTenantId(),
                po.getTargetRole(),
                po.getTargetHarness(),
                po.getName(),
                po.getDescription(),
                po.getAllowedHarnessesJson(),
                po.getBlockedHarnessesJson(),
                po.getDefaultHarness(),
                po.getDefaultModelByHarnessJson(),
                po.getToolPolicyJson(),
                po.getSystemRulesJson(),
                po.getMandatorySkillSlugsJson(),
                po.getRecommendedSkillSlugsJson(),
                po.getManagedMcpServersJson(),
                po.getMaxStepsPerTurn(),
                po.getTurnTimeoutSeconds(),
                po.getApprovalMode(),
                po.isEnabled(),
                po.getBundleVersion(),
                po.getUpdatedBy(),
                po.getCreatedAt(),
                po.getUpdatedAt()
        );
    }
}
