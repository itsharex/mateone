package vip.mate.mateone.domain.harness;

import java.util.List;
import java.util.Optional;

public record HarnessCapabilityBundle(
        String id,
        String tenantId,
        String targetRole,
        String targetHarness,
        String name,
        String description,
        String allowedHarnessesJson,
        String blockedHarnessesJson,
        String defaultHarness,
        String defaultModelByHarnessJson,
        String toolPolicyJson,
        String systemRulesJson,
        String mandatorySkillSlugsJson,
        String recommendedSkillSlugsJson,
        String managedMcpServersJson,
        int maxStepsPerTurn,
        int turnTimeoutSeconds,
        String approvalMode,
        boolean enabled,
        int bundleVersion,
        String updatedBy,
        long createdAt,
        long updatedAt
) {
    /**
     * Aligned with Rust `mateone-agent-runtime/src/policy.rs::ToolPolicyRule`.
     */
    public record ToolPolicySpec(
            List<String> workspaceAllowlist,
            List<String> pathDenylist,
            List<String> commandDenylist,
            List<String> egressDomainAllowlist,
            List<String> requireApprovalTools
    ) {
        public static ToolPolicySpec defaults() {
            return new ToolPolicySpec(
                    List.of(),
                    List.of(".ssh", ".aws", "/etc/shadow", ".env"),
                    List.of("rm -rf /", "mkfs", "dd if=", "| sh", "| bash"),
                    List.of("api.github.com", "api.openai.com", "api.anthropic.com", "localhost", "127.0.0.1"),
                    List.of("shell_exec", "git_push", "deploy_worker")
            );
        }
    }

    public record SystemRuleSpec(
            String id,
            String title,
            String content,
            boolean mandatory,
            List<String> appliesToHarnesses
    ) {
    }

    public record ManagedMcpServerSpec(
            String id,
            String name,
            String transport,
            String endpointOrCommand,
            boolean required,
            List<String> allowedHarnesses
    ) {
    }

    /**
     * Scores matching enabled bundles by (tenantExact * 4) + (roleExact * 2) + (harnessExact * 1).
     */
    public static Optional<HarnessCapabilityBundle> resolveMostSpecific(
            List<HarnessCapabilityBundle> bundles,
            String tenantId,
            String memberRole,
            String requestedHarness
    ) {
        if (bundles == null || bundles.isEmpty()) {
            return Optional.empty();
        }
        String normTenant = (tenantId == null || tenantId.isBlank()) ? "org-default" : tenantId.trim();
        String normRole = (memberRole == null || memberRole.isBlank()) ? "*" : memberRole.trim().toUpperCase();
        String normHarness = (requestedHarness == null || requestedHarness.isBlank()) ? "*" : requestedHarness.trim().toLowerCase();

        HarnessCapabilityBundle best = null;
        int bestScore = -1;
        for (HarnessCapabilityBundle b : bundles) {
            if (b == null || !b.enabled()) {
                continue;
            }
            boolean tenantExact = normTenant.equals(b.tenantId());
            boolean tenantDefault = "org-default".equals(b.tenantId());
            if (!tenantExact && !tenantDefault) {
                continue;
            }
            String bRole = (b.targetRole() == null || b.targetRole().isBlank()) ? "*" : b.targetRole().trim().toUpperCase();
            boolean roleExact = !"*".equals(bRole) && bRole.equals(normRole);
            boolean roleWild = "*".equals(bRole);
            if (!roleExact && !roleWild) {
                continue;
            }
            String bHarness = (b.targetHarness() == null || b.targetHarness().isBlank()) ? "*" : b.targetHarness().trim().toLowerCase();
            boolean harnessExact = !"*".equals(bHarness) && bHarness.equals(normHarness);
            boolean harnessWild = "*".equals(bHarness);
            if (!harnessExact && !harnessWild) {
                continue;
            }

            int score = (tenantExact ? 4 : 0) + (roleExact ? 2 : 0) + (harnessExact ? 1 : 0);
            if (score > bestScore || (score == bestScore && best != null && b.bundleVersion() > best.bundleVersion())) {
                bestScore = score;
                best = b;
            }
        }
        return Optional.ofNullable(best);
    }
}
