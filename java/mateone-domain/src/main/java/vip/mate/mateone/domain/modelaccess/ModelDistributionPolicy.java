package vip.mate.mateone.domain.modelaccess;

import java.util.List;

public record ModelDistributionPolicy(
        String id,
        String tenantId,
        String planTier,
        String modelId,
        boolean allowed,
        int rpmLimit,
        long dailyTokenLimit,
        int priceMultiplierBps,
        String fallbackModelId,
        String routingStrategy,
        int version,
        long updatedAt
) {
    public static ModelDistributionPolicy defaultFor(String modelId) {
        return new ModelDistributionPolicy(
                "default:" + modelId,
                "*",
                "*",
                modelId,
                true,
                60,
                0L,
                10_000,
                null,
                "priority_weighted",
                0,
                0L
        );
    }

    /**
     * Resolves the most specific effective policy using precedence:
     * (tenantId, planTier) > (tenantId, "*") > ("*", planTier) > ("*", "*") > defaultFor(modelId).
     */
    public static ModelDistributionPolicy resolveEffective(
            List<ModelDistributionPolicy> policies,
            String tenantId,
            String planTier,
            String modelId
    ) {
        if (policies == null || policies.isEmpty() || modelId == null || modelId.isBlank()) {
            return defaultFor(modelId);
        }
        String normTenant = (tenantId == null || tenantId.isBlank()) ? "*" : tenantId.trim();
        String normPlan = (planTier == null || planTier.isBlank()) ? "*" : planTier.trim().toLowerCase();
        String normModel = modelId.trim();

        ModelDistributionPolicy best = null;
        int bestScore = -1;
        for (ModelDistributionPolicy p : policies) {
            if (p == null || p.modelId() == null || !p.modelId().equalsIgnoreCase(normModel)) {
                continue;
            }
            boolean tenantExact = normTenant.equals(p.tenantId());
            boolean tenantWild = "*".equals(p.tenantId());
            boolean planExact = normPlan.equalsIgnoreCase(p.planTier());
            boolean planWild = "*".equals(p.planTier());
            if ((!tenantExact && !tenantWild) || (!planExact && !planWild)) {
                continue;
            }
            int score = (tenantExact ? 2 : 0) + (planExact ? 1 : 0);
            if (score > bestScore) {
                bestScore = score;
                best = p;
            }
        }
        return best != null ? best : defaultFor(normModel);
    }
}
