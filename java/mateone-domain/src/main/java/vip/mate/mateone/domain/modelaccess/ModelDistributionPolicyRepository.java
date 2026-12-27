package vip.mate.mateone.domain.modelaccess;

import java.util.List;
import java.util.Optional;

public interface ModelDistributionPolicyRepository {

    List<ModelDistributionPolicy> findAll();

    List<ModelDistributionPolicy> findByTenantId(String tenantId);

    Optional<ModelDistributionPolicy> findById(String id);

    Optional<ModelDistributionPolicy> findByScope(String tenantId, String planTier, String modelId);

    ModelDistributionPolicy save(ModelDistributionPolicy policy);

    void deleteById(String id);
}
