package vip.mate.mateone.domain.harness;

import java.util.List;
import java.util.Optional;

public interface HarnessCapabilityBundleRepository {

    List<HarnessCapabilityBundle> findByTenantId(String tenantId);

    Optional<HarnessCapabilityBundle> findById(String id);

    Optional<HarnessCapabilityBundle> findByScope(String tenantId, String targetRole, String targetHarness);

    HarnessCapabilityBundle save(HarnessCapabilityBundle bundle);

    void deleteById(String id);
}
