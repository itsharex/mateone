package vip.mate.mateone.domain.modelaccess;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Pure domain scheduler that filters healthy upstream channels and returns them in failover order
 * respecting priority tiers, optional region affinity, and weighted primary selection.
 */
public final class UpstreamChannelScheduler {

    private UpstreamChannelScheduler() {
    }

    public static List<ModelUpstreamChannel> orderCandidates(
            List<ModelUpstreamChannel> channels,
            String routingStrategy,
            String preferredRegion,
            long nowMs,
            long selectionSeed
    ) {
        if (channels == null || channels.isEmpty()) {
            return List.of();
        }
        List<ModelUpstreamChannel> available = new ArrayList<>();
        for (ModelUpstreamChannel ch : channels) {
            if (ch != null && ch.isAvailableAt(nowMs)) {
                available.add(ch);
            }
        }
        if (available.isEmpty()) {
            return List.of();
        }

        boolean regionAffinity = "region_affinity".equalsIgnoreCase(routingStrategy)
                && preferredRegion != null && !preferredRegion.isBlank();
        String normRegion = regionAffinity ? preferredRegion.trim().toLowerCase() : null;

        // Group by (regionRank if affinity else 0, priority ASC)
        Map<String, List<ModelUpstreamChannel>> groups = new LinkedHashMap<>();
        available.sort(Comparator
                .comparingInt((ModelUpstreamChannel c) -> regionRank(c.region(), normRegion))
                .thenComparingInt(ModelUpstreamChannel::priority)
                .thenComparing(ModelUpstreamChannel::id));

        for (ModelUpstreamChannel ch : available) {
            String key = regionRank(ch.region(), normRegion) + ":" + ch.priority();
            groups.computeIfAbsent(key, ignored -> new ArrayList<>()).add(ch);
        }

        List<ModelUpstreamChannel> ordered = new ArrayList<>(available.size());
        for (List<ModelUpstreamChannel> tier : groups.values()) {
            ordered.addAll(orderWeightedTier(tier, selectionSeed));
        }
        return ordered;
    }

    private static int regionRank(String channelRegion, String preferredRegion) {
        if (preferredRegion == null) {
            return 0;
        }
        String r = (channelRegion == null || channelRegion.isBlank()) ? "global" : channelRegion.trim().toLowerCase();
        if (r.equals(preferredRegion)) {
            return 0;
        }
        if ("global".equals(r)) {
            return 1;
        }
        return 2;
    }

    private static List<ModelUpstreamChannel> orderWeightedTier(List<ModelUpstreamChannel> tier, long seed) {
        if (tier.size() <= 1) {
            return tier;
        }
        long totalWeight = 0L;
        for (ModelUpstreamChannel ch : tier) {
            totalWeight += Math.max(1, ch.weight());
        }
        long pick = Math.floorMod(seed, totalWeight);
        long cumulative = 0L;
        int primaryIndex = 0;
        for (int i = 0; i < tier.size(); i++) {
            cumulative += Math.max(1, tier.get(i).weight());
            if (pick < cumulative) {
                primaryIndex = i;
                break;
            }
        }
        List<ModelUpstreamChannel> result = new ArrayList<>(tier.size());
        result.add(tier.get(primaryIndex));
        for (int i = 0; i < tier.size(); i++) {
            if (i != primaryIndex) {
                result.add(tier.get(i));
            }
        }
        return result;
    }
}
