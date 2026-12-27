package vip.mate.mateone.infrastructure.persistence.adapter;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import org.springframework.stereotype.Repository;
import vip.mate.mateone.domain.modelaccess.ModelDistributionPolicy;
import vip.mate.mateone.domain.modelaccess.ModelDistributionPolicyRepository;
import vip.mate.mateone.infrastructure.persistence.mapper.ModelDistributionPolicyMapper;
import vip.mate.mateone.infrastructure.persistence.po.ModelDistributionPolicyPO;

import java.util.List;
import java.util.Optional;

@Repository
public class ModelDistributionPolicyRepositoryAdapter implements ModelDistributionPolicyRepository {

    private final ModelDistributionPolicyMapper mapper;

    public ModelDistributionPolicyRepositoryAdapter(ModelDistributionPolicyMapper mapper) {
        this.mapper = mapper;
    }

    @Override
    public List<ModelDistributionPolicy> findAll() {
        return mapper.selectList(new LambdaQueryWrapper<ModelDistributionPolicyPO>()
                        .orderByAsc(ModelDistributionPolicyPO::getTenantId)
                        .orderByAsc(ModelDistributionPolicyPO::getModelId))
                .stream()
                .map(ModelDistributionPolicyRepositoryAdapter::toDomain)
                .toList();
    }

    @Override
    public List<ModelDistributionPolicy> findByTenantId(String tenantId) {
        return mapper.selectList(new LambdaQueryWrapper<ModelDistributionPolicyPO>()
                        .eq(ModelDistributionPolicyPO::getTenantId, tenantId)
                        .orderByAsc(ModelDistributionPolicyPO::getModelId))
                .stream()
                .map(ModelDistributionPolicyRepositoryAdapter::toDomain)
                .toList();
    }

    @Override
    public Optional<ModelDistributionPolicy> findById(String id) {
        return Optional.ofNullable(mapper.selectById(id))
                .map(ModelDistributionPolicyRepositoryAdapter::toDomain);
    }

    @Override
    public Optional<ModelDistributionPolicy> findByScope(String tenantId, String planTier, String modelId) {
        ModelDistributionPolicyPO po = mapper.selectOne(new LambdaQueryWrapper<ModelDistributionPolicyPO>()
                .eq(ModelDistributionPolicyPO::getTenantId, tenantId)
                .eq(ModelDistributionPolicyPO::getPlanTier, planTier)
                .eq(ModelDistributionPolicyPO::getModelId, modelId)
                .last("LIMIT 1"));
        return Optional.ofNullable(po).map(ModelDistributionPolicyRepositoryAdapter::toDomain);
    }

    @Override
    public ModelDistributionPolicy save(ModelDistributionPolicy p) {
        ModelDistributionPolicyPO po = new ModelDistributionPolicyPO();
        po.setId(p.id());
        po.setTenantId(p.tenantId());
        po.setPlanTier(p.planTier());
        po.setModelId(p.modelId());
        po.setAllowed(p.allowed());
        po.setRpmLimit(p.rpmLimit());
        po.setDailyTokenLimit(p.dailyTokenLimit());
        po.setPriceMultiplierBps(p.priceMultiplierBps());
        po.setFallbackModelId(p.fallbackModelId());
        po.setRoutingStrategy(p.routingStrategy());
        po.setVersion(p.version());
        po.setUpdatedAt(p.updatedAt());
        if (mapper.selectById(p.id()) == null) {
            mapper.insert(po);
        } else {
            mapper.updateById(po);
        }
        return p;
    }

    @Override
    public void deleteById(String id) {
        mapper.deleteById(id);
    }

    private static ModelDistributionPolicy toDomain(ModelDistributionPolicyPO po) {
        return new ModelDistributionPolicy(
                po.getId(),
                po.getTenantId(),
                po.getPlanTier(),
                po.getModelId(),
                po.isAllowed(),
                po.getRpmLimit(),
                po.getDailyTokenLimit(),
                po.getPriceMultiplierBps(),
                po.getFallbackModelId(),
                po.getRoutingStrategy(),
                po.getVersion(),
                po.getUpdatedAt()
        );
    }
}
