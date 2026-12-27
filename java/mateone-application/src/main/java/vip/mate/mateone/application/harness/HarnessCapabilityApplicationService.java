package vip.mate.mateone.application.harness;

import vip.mate.mateone.application.port.EnterpriseJsonCodecPort;
import vip.mate.mateone.application.port.RealtimeEventPublisherPort;
import vip.mate.mateone.application.security.AuditApplicationService;
import vip.mate.mateone.application.tenant.EnterpriseTenantAccessGuard;
import vip.mate.mateone.domain.harness.DeviceControlCommand;
import vip.mate.mateone.domain.harness.DeviceControlRepository;
import vip.mate.mateone.domain.harness.DeviceHarnessSyncState;
import vip.mate.mateone.domain.harness.HarnessCapabilityBundle;
import vip.mate.mateone.domain.harness.HarnessCapabilityBundle.ManagedMcpServerSpec;
import vip.mate.mateone.domain.harness.HarnessCapabilityBundle.SystemRuleSpec;
import vip.mate.mateone.domain.harness.HarnessCapabilityBundle.ToolPolicySpec;
import vip.mate.mateone.domain.harness.HarnessCapabilityBundleRepository;
import vip.mate.mateone.domain.identity.Device;
import vip.mate.mateone.domain.identity.DeviceRepository;
import vip.mate.mateone.domain.marketplace.SkillRecord;
import vip.mate.mateone.domain.marketplace.SkillRepository;
import vip.mate.mateone.domain.shared.DomainException;
import vip.mate.mateone.domain.shared.ErrorCode;
import vip.mate.mateone.domain.tenant.TenantRepository;
import vip.mate.mateone.domain.tenant.WorkspaceMember;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

public class HarnessCapabilityApplicationService {

    private static final Set<String> ALLOWED_APPROVAL_MODES = Set.of("strict", "balanced", "auto_safe");
    private static final Set<String> ALLOWED_COMMAND_TYPES = Set.of(
            "sync_bundle",
            "run_harness_probe",
            "revoke_credentials",
            "stop_session",
            "install_skill",
            "apply_tool_policy"
    );

    public record UpsertHarnessBundleCommand(
            String id,
            String targetRole,
            String targetHarness,
            String name,
            String description,
            List<String> allowedHarnesses,
            List<String> blockedHarnesses,
            String defaultHarness,
            Map<String, String> defaultModelByHarness,
            ToolPolicySpec toolPolicy,
            List<SystemRuleSpec> systemRules,
            List<String> mandatorySkillSlugs,
            List<String> recommendedSkillSlugs,
            List<ManagedMcpServerSpec> managedMcpServers,
            Integer maxStepsPerTurn,
            Integer turnTimeoutSeconds,
            String approvalMode,
            Boolean enabled
    ) {
    }

    public record HarnessBundleView(
            String id,
            String tenantId,
            String targetRole,
            String targetHarness,
            String name,
            String description,
            List<String> allowedHarnesses,
            List<String> blockedHarnesses,
            String defaultHarness,
            Map<String, String> defaultModelByHarness,
            ToolPolicySpec toolPolicy,
            List<SystemRuleSpec> systemRules,
            List<String> mandatorySkillSlugs,
            List<String> recommendedSkillSlugs,
            List<ManagedMcpServerSpec> managedMcpServers,
            int maxStepsPerTurn,
            int turnTimeoutSeconds,
            String approvalMode,
            boolean enabled,
            int bundleVersion,
            String updatedBy,
            long createdAt,
            long updatedAt
    ) {
    }

    public record DeliveredSkill(
            String slug,
            String name,
            String summary,
            String contentMarkdown,
            boolean mandatory
    ) {
    }

    public record EffectiveHarnessCapabilityBundle(
            String tenantId,
            String effectiveRole,
            String requestedHarness,
            String sourceBundleId,
            String bundleName,
            int bundleVersion,
            String effectiveVersion,
            String etag,
            String defaultHarness,
            List<String> allowedHarnesses,
            List<String> blockedHarnesses,
            Map<String, String> defaultModelByHarness,
            ToolPolicySpec toolPolicy,
            List<SystemRuleSpec> systemRules,
            List<DeliveredSkill> skills,
            List<ManagedMcpServerSpec> managedMcpServers,
            int maxStepsPerTurn,
            int turnTimeoutSeconds,
            String approvalMode,
            long updatedAtMs
    ) {
    }

    public record DeviceSyncAckCommand(
            String appliedBundleVersion,
            String appliedBundleEtag,
            String syncStatus,
            List<String> installedHarnesses,
            List<String> installedSkills,
            List<String> installedMcpServers,
            String runtimeVersion,
            String lastError
    ) {
    }

    public record DeviceSyncStateView(
            String deviceId,
            String accountId,
            String tenantId,
            String appliedBundleVersion,
            String appliedBundleEtag,
            String syncStatus,
            String complianceStatus,
            List<String> installedHarnesses,
            List<String> installedSkills,
            List<String> installedMcpServers,
            String runtimeVersion,
            String lastError,
            long lastSyncedAt,
            long updatedAt
    ) {
    }

    public record FleetComplianceSummary(
            String tenantId,
            int latestBundleVersion,
            int totalDevices,
            int syncedDevices,
            int driftedDevices,
            int errorDevices,
            List<DeviceSyncStateView> devices
    ) {
    }

    public record DispatchDeviceCommand(
            String commandType,
            String payloadJson,
            Long ttlSeconds
    ) {
    }

    public record AckDeviceCommand(
            String status,
            String resultJson
    ) {
    }

    private final HarnessCapabilityBundleRepository bundleRepo;
    private final DeviceControlRepository deviceControlRepo;
    private final DeviceRepository deviceRepo;
    private final SkillRepository skillRepo;
    private final TenantRepository tenantRepo;
    private final EnterpriseJsonCodecPort jsonCodec;
    private final RealtimeEventPublisherPort eventPublisher;
    private final AuditApplicationService auditService;

    public HarnessCapabilityApplicationService(
            HarnessCapabilityBundleRepository bundleRepo,
            DeviceControlRepository deviceControlRepo,
            DeviceRepository deviceRepo,
            SkillRepository skillRepo,
            TenantRepository tenantRepo,
            EnterpriseJsonCodecPort jsonCodec,
            RealtimeEventPublisherPort eventPublisher,
            AuditApplicationService auditService
    ) {
        this.bundleRepo = bundleRepo;
        this.deviceControlRepo = deviceControlRepo;
        this.deviceRepo = deviceRepo;
        this.skillRepo = skillRepo;
        this.tenantRepo = tenantRepo;
        this.jsonCodec = jsonCodec;
        this.eventPublisher = eventPublisher;
        this.auditService = auditService;
    }

    public List<HarnessBundleView> listBundles(String rawTenantId) {
        String tenantId = EnterpriseTenantAccessGuard.normalizeTenantId(rawTenantId);
        return bundleRepo.findByTenantId(tenantId).stream()
                .sorted(Comparator.comparing(HarnessCapabilityBundle::targetRole)
                        .thenComparing(HarnessCapabilityBundle::targetHarness)
                        .thenComparing(HarnessCapabilityBundle::name))
                .map(this::toBundleView)
                .toList();
    }

    public HarnessBundleView upsertBundle(
            String rawTenantId,
            String actorAccountId,
            UpsertHarnessBundleCommand cmd
    ) {
        if (cmd == null || cmd.name() == null || cmd.name().isBlank()) {
            throw new DomainException(
                    ErrorCode.BAD_REQUEST,
                    "error.harness.bundle_name_required",
                    "Harness capability bundle name is required"
            );
        }
        String tenantId = EnterpriseTenantAccessGuard.normalizeTenantId(rawTenantId);
        String targetRole = (cmd.targetRole() == null || cmd.targetRole().isBlank())
                ? "*"
                : cmd.targetRole().trim().toUpperCase(Locale.ROOT);
        String targetHarness = (cmd.targetHarness() == null || cmd.targetHarness().isBlank())
                ? "*"
                : cmd.targetHarness().trim().toLowerCase(Locale.ROOT);

        HarnessCapabilityBundle existing = null;
        if (cmd.id() != null && !cmd.id().isBlank()) {
            existing = bundleRepo.findById(cmd.id().trim())
                    .filter(b -> tenantId.equals(b.tenantId()))
                    .orElse(null);
        }
        if (existing == null) {
            existing = bundleRepo.findByScope(tenantId, targetRole, targetHarness).orElse(null);
        }

        long now = Instant.now().toEpochMilli();
        String id = existing != null
                ? existing.id()
                : "hcb_" + UUID.randomUUID().toString().replace("-", "").substring(0, 14);
        int nextVersion = existing != null ? existing.bundleVersion() + 1 : 1;

        List<String> allowedHarnesses = sanitizeStringList(cmd.allowedHarnesses());
        List<String> blockedHarnesses = sanitizeStringList(cmd.blockedHarnesses());
        String defaultHarness = (cmd.defaultHarness() != null && !cmd.defaultHarness().isBlank())
                ? cmd.defaultHarness().trim().toLowerCase(Locale.ROOT)
                : (existing != null ? existing.defaultHarness() : null);
        Map<String, String> modelByHarness = cmd.defaultModelByHarness() == null
                ? (existing != null ? jsonCodec.readStringMap(existing.defaultModelByHarnessJson()) : Map.of())
                : new LinkedHashMap<>(cmd.defaultModelByHarness());
        ToolPolicySpec toolPolicy = cmd.toolPolicy() != null
                ? sanitizeToolPolicy(cmd.toolPolicy())
                : (existing != null ? safeReadToolPolicy(existing.toolPolicyJson()) : ToolPolicySpec.defaults());
        List<SystemRuleSpec> systemRules = cmd.systemRules() != null
                ? cmd.systemRules()
                : (existing != null ? safeReadList(existing.systemRulesJson(), SystemRuleSpec.class) : List.of());
        List<String> mandatorySkills = sanitizeStringList(cmd.mandatorySkillSlugs());
        List<String> recommendedSkills = sanitizeStringList(cmd.recommendedSkillSlugs());
        List<ManagedMcpServerSpec> mcpServers = cmd.managedMcpServers() != null
                ? cmd.managedMcpServers()
                : (existing != null ? safeReadList(existing.managedMcpServersJson(), ManagedMcpServerSpec.class) : List.of());

        int maxSteps = cmd.maxStepsPerTurn() != null
                ? Math.max(1, Math.min(200, cmd.maxStepsPerTurn()))
                : (existing != null ? existing.maxStepsPerTurn() : 30);
        int timeoutSec = cmd.turnTimeoutSeconds() != null
                ? Math.max(10, Math.min(1800, cmd.turnTimeoutSeconds()))
                : (existing != null ? existing.turnTimeoutSeconds() : 180);
        String approvalMode = normalizeApprovalMode(
                cmd.approvalMode(),
                existing != null ? existing.approvalMode() : "balanced"
        );
        boolean enabled = cmd.enabled() != null ? cmd.enabled() : (existing == null || existing.enabled());

        HarnessCapabilityBundle saved = bundleRepo.save(new HarnessCapabilityBundle(
                id,
                tenantId,
                targetRole,
                targetHarness,
                cmd.name().trim(),
                cmd.description() != null ? cmd.description().trim() : (existing != null ? existing.description() : null),
                jsonCodec.writeStringList(allowedHarnesses),
                jsonCodec.writeStringList(blockedHarnesses),
                defaultHarness,
                jsonCodec.writeObject(modelByHarness),
                jsonCodec.writeObject(toolPolicy),
                jsonCodec.writeObject(systemRules),
                jsonCodec.writeStringList(mandatorySkills),
                jsonCodec.writeStringList(recommendedSkills),
                jsonCodec.writeObject(mcpServers),
                maxSteps,
                timeoutSec,
                approvalMode,
                enabled,
                nextVersion,
                actorAccountId,
                existing != null ? existing.createdAt() : now,
                now
        ));

        publishEvent(tenantId, null, "enterprise.harness.bundle.updated",
                "{\"tenantId\":\"" + safeJson(tenantId) + "\",\"bundleId\":\"" + safeJson(saved.id())
                        + "\",\"version\":" + saved.bundleVersion() + "}");
        recordAudit(tenantId, actorAccountId, "harness.bundle.upserted", saved.id(), "success",
                "{\"version\":" + saved.bundleVersion() + "}");
        return toBundleView(saved);
    }

    public void deleteBundle(String rawTenantId, String actorAccountId, String bundleId) {
        String tenantId = EnterpriseTenantAccessGuard.normalizeTenantId(rawTenantId);
        HarnessCapabilityBundle existing = bundleRepo.findById(bundleId)
                .filter(b -> tenantId.equals(b.tenantId()))
                .orElseThrow(() -> new DomainException(
                        ErrorCode.NOT_FOUND,
                        "error.harness.bundle_not_found",
                        "Harness capability bundle was not found"
                ));
        bundleRepo.deleteById(existing.id());
        publishEvent(tenantId, null, "enterprise.harness.bundle.updated",
                "{\"tenantId\":\"" + safeJson(tenantId) + "\",\"bundleId\":\"" + safeJson(existing.id())
                        + "\",\"action\":\"deleted\"}");
        recordAudit(tenantId, actorAccountId, "harness.bundle.deleted", existing.id(), "success", null);
    }

    public EffectiveHarnessCapabilityBundle resolveEffectiveBundle(
            String accountId,
            String rawTenantId,
            String requestedHarness
    ) {
        String tenantId = EnterpriseTenantAccessGuard.normalizeTenantId(rawTenantId);
        String effectiveRole = tenantRepo.findMember(tenantId, accountId)
                .map(WorkspaceMember::role)
                .orElse("MEMBER");
        String normHarness = (requestedHarness == null || requestedHarness.isBlank())
                ? null
                : requestedHarness.trim().toLowerCase(Locale.ROOT);

        List<HarnessCapabilityBundle> candidates = new ArrayList<>(bundleRepo.findByTenantId(tenantId));
        if (!EnterpriseTenantAccessGuard.DEFAULT_TENANT_ID.equals(tenantId)) {
            candidates.addAll(bundleRepo.findByTenantId(EnterpriseTenantAccessGuard.DEFAULT_TENANT_ID));
        }

        HarnessCapabilityBundle chosen = HarnessCapabilityBundle.resolveMostSpecific(
                candidates, tenantId, effectiveRole, normHarness
        ).orElse(null);

        String sourceBundleId;
        String bundleName;
        int bundleVersion;
        String defaultHarness;
        List<String> allowedHarnesses;
        List<String> blockedHarnesses;
        Map<String, String> defaultModelByHarness;
        ToolPolicySpec toolPolicy;
        List<SystemRuleSpec> systemRules;
        List<String> mandatorySlugs;
        List<String> recommendedSlugs;
        List<ManagedMcpServerSpec> mcpServers;
        int maxSteps;
        int timeoutSec;
        String approvalMode;
        long updatedAt;

        if (chosen == null) {
            sourceBundleId = "baseline";
            bundleName = "Default Harness Baseline";
            bundleVersion = 0;
            defaultHarness = normHarness != null ? normHarness : "claude-code";
            allowedHarnesses = List.of();
            blockedHarnesses = List.of();
            defaultModelByHarness = Map.of();
            toolPolicy = ToolPolicySpec.defaults();
            systemRules = List.of();
            mandatorySlugs = List.of();
            recommendedSlugs = List.of();
            mcpServers = List.of();
            maxSteps = 30;
            timeoutSec = 180;
            approvalMode = "balanced";
            updatedAt = 0L;
        } else {
            sourceBundleId = chosen.id();
            bundleName = chosen.name();
            bundleVersion = chosen.bundleVersion();
            defaultHarness = chosen.defaultHarness();
            allowedHarnesses = jsonCodec.readStringList(chosen.allowedHarnessesJson());
            blockedHarnesses = jsonCodec.readStringList(chosen.blockedHarnessesJson());
            defaultModelByHarness = jsonCodec.readStringMap(chosen.defaultModelByHarnessJson());
            toolPolicy = safeReadToolPolicy(chosen.toolPolicyJson());
            systemRules = safeReadList(chosen.systemRulesJson(), SystemRuleSpec.class).stream()
                    .filter(r -> matchesHarnessFilter(r.appliesToHarnesses(), normHarness))
                    .toList();
            mandatorySlugs = jsonCodec.readStringList(chosen.mandatorySkillSlugsJson());
            recommendedSlugs = jsonCodec.readStringList(chosen.recommendedSkillSlugsJson());
            mcpServers = safeReadList(chosen.managedMcpServersJson(), ManagedMcpServerSpec.class).stream()
                    .filter(m -> matchesHarnessFilter(m.allowedHarnesses(), normHarness))
                    .toList();
            maxSteps = chosen.maxStepsPerTurn();
            timeoutSec = chosen.turnTimeoutSeconds();
            approvalMode = chosen.approvalMode();
            updatedAt = chosen.updatedAt();
        }

        List<DeliveredSkill> skills = hydrateSkills(mandatorySlugs, recommendedSlugs);
        String digestPayload = tenantId + "|" + effectiveRole + "|" + (normHarness == null ? "*" : normHarness)
                + "|" + sourceBundleId + "|" + bundleVersion + "|" + approvalMode + "|" + maxSteps + "|" + timeoutSec
                + "|" + jsonCodec.writeObject(toolPolicy)
                + "|" + jsonCodec.writeObject(systemRules)
                + "|" + jsonCodec.writeObject(skills)
                + "|" + jsonCodec.writeObject(mcpServers)
                + "|" + jsonCodec.writeStringList(allowedHarnesses)
                + "|" + jsonCodec.writeStringList(blockedHarnesses)
                + "|" + jsonCodec.writeObject(defaultModelByHarness);
        String hash = sha256Hex(digestPayload).substring(0, 16);
        String etag = "\"" + hash + "\"";
        String effectiveVersion = "hb-v" + bundleVersion + "-" + hash.substring(0, 8);

        return new EffectiveHarnessCapabilityBundle(
                tenantId,
                effectiveRole,
                normHarness,
                sourceBundleId,
                bundleName,
                bundleVersion,
                effectiveVersion,
                etag,
                defaultHarness,
                allowedHarnesses,
                blockedHarnesses,
                defaultModelByHarness,
                toolPolicy,
                systemRules,
                skills,
                mcpServers,
                maxSteps,
                timeoutSec,
                approvalMode,
                updatedAt
        );
    }

    public DeviceSyncStateView reportDeviceSyncAck(
            String accountId,
            String rawTenantId,
            String deviceId,
            DeviceSyncAckCommand cmd
    ) {
        Device device = deviceRepo.findByIdAndAccountId(deviceId, accountId)
                .orElseThrow(() -> new DomainException(
                        ErrorCode.NOT_FOUND,
                        "error.harness.device_not_found",
                        "Target device was not found or is not accessible"
                ));
        String tenantId = EnterpriseTenantAccessGuard.normalizeTenantId(rawTenantId);
        long now = Instant.now().toEpochMilli();
        String syncStatus = (cmd != null && cmd.syncStatus() != null && !cmd.syncStatus().isBlank())
                ? cmd.syncStatus().trim().toLowerCase(Locale.ROOT)
                : "synced";
        DeviceHarnessSyncState saved = deviceControlRepo.saveSyncState(new DeviceHarnessSyncState(
                device.id(),
                accountId,
                tenantId,
                cmd != null ? cmd.appliedBundleVersion() : null,
                cmd != null ? cmd.appliedBundleEtag() : null,
                syncStatus,
                jsonCodec.writeStringList(sanitizeStringList(cmd != null ? cmd.installedHarnesses() : null)),
                jsonCodec.writeStringList(sanitizeStringList(cmd != null ? cmd.installedSkills() : null)),
                jsonCodec.writeStringList(sanitizeStringList(cmd != null ? cmd.installedMcpServers() : null)),
                cmd != null ? cmd.runtimeVersion() : null,
                cmd != null ? cmd.lastError() : null,
                now,
                now
        ));
        int latestVersion = computeLatestBundleVersion(tenantId);
        publishEvent(tenantId, accountId, "enterprise.device.sync.updated",
                "{\"deviceId\":\"" + safeJson(device.id()) + "\",\"syncStatus\":\"" + safeJson(syncStatus) + "\"}");
        return toSyncStateView(saved, latestVersion);
    }

    public FleetComplianceSummary getFleetCompliance(String rawTenantId) {
        String tenantId = EnterpriseTenantAccessGuard.normalizeTenantId(rawTenantId);
        int latestVersion = computeLatestBundleVersion(tenantId);
        List<DeviceSyncStateView> views = deviceControlRepo.findSyncStatesByTenantId(tenantId).stream()
                .map(s -> toSyncStateView(s, latestVersion))
                .toList();
        int synced = 0;
        int drifted = 0;
        int errored = 0;
        for (DeviceSyncStateView v : views) {
            if ("error".equals(v.complianceStatus())) {
                errored++;
            } else if ("synced".equals(v.complianceStatus())) {
                synced++;
            } else {
                drifted++;
            }
        }
        return new FleetComplianceSummary(tenantId, latestVersion, views.size(), synced, drifted, errored, views);
    }

    public DeviceControlCommand dispatchDeviceCommand(
            String rawTenantId,
            String actorAccountId,
            boolean isAdminOrTenantManager,
            String deviceId,
            DispatchDeviceCommand cmd
    ) {
        if (cmd == null || cmd.commandType() == null || cmd.commandType().isBlank()
                || !ALLOWED_COMMAND_TYPES.contains(cmd.commandType().trim().toLowerCase(Locale.ROOT))) {
            throw new DomainException(
                    ErrorCode.BAD_REQUEST,
                    "error.harness.command_type_unsupported",
                    "Unsupported device control command type"
            );
        }
        String tenantId = EnterpriseTenantAccessGuard.normalizeTenantId(rawTenantId);
        Device target = resolveAccessibleDevice(tenantId, actorAccountId, isAdminOrTenantManager, deviceId);

        long now = Instant.now().toEpochMilli();
        long ttlSec = (cmd.ttlSeconds() != null && cmd.ttlSeconds() > 0L)
                ? Math.min(86_400L, cmd.ttlSeconds())
                : 300L;
        String normalizedType = cmd.commandType().trim().toLowerCase(Locale.ROOT);
        String payload = (cmd.payloadJson() == null || cmd.payloadJson().isBlank()) ? "{}" : cmd.payloadJson();

        DeviceControlCommand saved = deviceControlRepo.saveCommand(new DeviceControlCommand(
                "dcmd_" + UUID.randomUUID().toString().replace("-", "").substring(0, 14),
                target.id(),
                target.accountId(),
                tenantId,
                normalizedType,
                payload,
                "pending",
                null,
                actorAccountId,
                now,
                null,
                now + ttlSec * 1000L
        ));
        publishEvent(null, target.accountId(), "device.command.dispatched",
                "{\"commandId\":\"" + safeJson(saved.id()) + "\",\"deviceId\":\"" + safeJson(target.id())
                        + "\",\"commandType\":\"" + safeJson(normalizedType) + "\"}");
        recordAudit(tenantId, actorAccountId, "device.command.dispatched", saved.id(), "success",
                "{\"deviceId\":\"" + safeJson(target.id()) + "\",\"type\":\"" + safeJson(normalizedType) + "\"}");
        return saved;
    }

    public List<DeviceControlCommand> listPendingCommands(String accountId, String deviceId) {
        deviceRepo.findByIdAndAccountId(deviceId, accountId)
                .orElseThrow(() -> new DomainException(
                        ErrorCode.NOT_FOUND,
                        "error.harness.device_not_found",
                        "Target device was not found or is not accessible"
                ));
        return deviceControlRepo.findPendingCommandsForDevice(deviceId, Instant.now().toEpochMilli());
    }

    public DeviceControlCommand ackDeviceCommand(
            String accountId,
            String deviceId,
            String commandId,
            AckDeviceCommand cmd
    ) {
        deviceRepo.findByIdAndAccountId(deviceId, accountId)
                .orElseThrow(() -> new DomainException(
                        ErrorCode.NOT_FOUND,
                        "error.harness.device_not_found",
                        "Target device was not found or is not accessible"
                ));
        DeviceControlCommand existing = deviceControlRepo.findCommandById(commandId)
                .filter(c -> deviceId.equals(c.deviceId()) && accountId.equals(c.accountId()))
                .orElseThrow(() -> new DomainException(
                        ErrorCode.NOT_FOUND,
                        "error.harness.command_not_found",
                        "Device control command was not found"
                ));
        long now = Instant.now().toEpochMilli();
        if (existing.expiresAt() <= now && "pending".equalsIgnoreCase(existing.status())) {
            throw new DomainException(
                    ErrorCode.BAD_REQUEST,
                    "error.harness.command_expired",
                    "Device control command has expired"
            );
        }
        String nextStatus = (cmd != null && "failed".equalsIgnoreCase(cmd.status())) ? "failed" : "completed";
        String resultJson = (cmd != null && cmd.resultJson() != null && !cmd.resultJson().isBlank())
                ? cmd.resultJson()
                : "{}";
        DeviceControlCommand updated = deviceControlRepo.saveCommand(existing.withAck(nextStatus, resultJson, now));
        publishEvent(updated.tenantId(), accountId, "device.command.acked",
                "{\"commandId\":\"" + safeJson(updated.id()) + "\",\"deviceId\":\"" + safeJson(deviceId)
                        + "\",\"status\":\"" + safeJson(nextStatus) + "\"}");
        return updated;
    }

    private Device resolveAccessibleDevice(
            String tenantId,
            String actorAccountId,
            boolean isAdminOrTenantManager,
            String deviceId
    ) {
        var own = deviceRepo.findByIdAndAccountId(deviceId, actorAccountId);
        if (own.isPresent()) {
            return own.get();
        }
        if (isAdminOrTenantManager) {
            for (WorkspaceMember member : tenantRepo.findMembersByTenantId(tenantId)) {
                var found = deviceRepo.findByIdAndAccountId(deviceId, member.accountId());
                if (found.isPresent()) {
                    return found.get();
                }
            }
        }
        throw new DomainException(
                ErrorCode.NOT_FOUND,
                "error.harness.device_not_found",
                "Target device was not found or is not accessible"
        );
    }

    private int computeLatestBundleVersion(String tenantId) {
        int max = 0;
        for (HarnessCapabilityBundle b : bundleRepo.findByTenantId(tenantId)) {
            if (b.enabled() && b.bundleVersion() > max) {
                max = b.bundleVersion();
            }
        }
        if (max == 0 && !EnterpriseTenantAccessGuard.DEFAULT_TENANT_ID.equals(tenantId)) {
            for (HarnessCapabilityBundle b : bundleRepo.findByTenantId(EnterpriseTenantAccessGuard.DEFAULT_TENANT_ID)) {
                if (b.enabled() && b.bundleVersion() > max) {
                    max = b.bundleVersion();
                }
            }
        }
        return max;
    }

    private DeviceSyncStateView toSyncStateView(DeviceHarnessSyncState s, int latestVersion) {
        String compliance;
        if ("error".equalsIgnoreCase(s.syncStatus())) {
            compliance = "error";
        } else if (isVersionSynced(s.appliedBundleVersion(), latestVersion)
                && "synced".equalsIgnoreCase(s.syncStatus())) {
            compliance = "synced";
        } else {
            compliance = "drifted";
        }
        return new DeviceSyncStateView(
                s.deviceId(),
                s.accountId(),
                s.tenantId(),
                s.appliedBundleVersion(),
                s.appliedBundleEtag(),
                s.syncStatus(),
                compliance,
                jsonCodec.readStringList(s.installedHarnessesJson()),
                jsonCodec.readStringList(s.installedSkillsJson()),
                jsonCodec.readStringList(s.installedMcpServersJson()),
                s.runtimeVersion(),
                s.lastError(),
                s.lastSyncedAt(),
                s.updatedAt()
        );
    }

    private static boolean isVersionSynced(String appliedBundleVersion, int latestVersion) {
        if (latestVersion <= 0) {
            return appliedBundleVersion != null && !appliedBundleVersion.isBlank();
        }
        if (appliedBundleVersion == null || appliedBundleVersion.isBlank()) {
            return false;
        }
        String prefix = "hb-v" + latestVersion + "-";
        return appliedBundleVersion.startsWith(prefix)
                || appliedBundleVersion.equals("hb-v" + latestVersion)
                || appliedBundleVersion.equals(String.valueOf(latestVersion));
    }

    private List<DeliveredSkill> hydrateSkills(List<String> mandatorySlugs, List<String> recommendedSlugs) {
        List<DeliveredSkill> out = new ArrayList<>();
        Set<String> seen = new LinkedHashSet<>();
        for (String slug : mandatorySlugs) {
            if (!seen.add(slug.toLowerCase(Locale.ROOT))) continue;
            skillRepo.findBySlug(slug).ifPresent(s -> out.add(toDeliveredSkill(s, true)));
        }
        for (String slug : recommendedSlugs) {
            if (!seen.add(slug.toLowerCase(Locale.ROOT))) continue;
            skillRepo.findBySlug(slug).ifPresent(s -> out.add(toDeliveredSkill(s, false)));
        }
        return out;
    }

    private static DeliveredSkill toDeliveredSkill(SkillRecord s, boolean mandatory) {
        return new DeliveredSkill(s.slug(), s.name(), s.summary(), s.contentMarkdown(), mandatory);
    }

    private HarnessBundleView toBundleView(HarnessCapabilityBundle b) {
        return new HarnessBundleView(
                b.id(),
                b.tenantId(),
                b.targetRole(),
                b.targetHarness(),
                b.name(),
                b.description(),
                jsonCodec.readStringList(b.allowedHarnessesJson()),
                jsonCodec.readStringList(b.blockedHarnessesJson()),
                b.defaultHarness(),
                jsonCodec.readStringMap(b.defaultModelByHarnessJson()),
                safeReadToolPolicy(b.toolPolicyJson()),
                safeReadList(b.systemRulesJson(), SystemRuleSpec.class),
                jsonCodec.readStringList(b.mandatorySkillSlugsJson()),
                jsonCodec.readStringList(b.recommendedSkillSlugsJson()),
                safeReadList(b.managedMcpServersJson(), ManagedMcpServerSpec.class),
                b.maxStepsPerTurn(),
                b.turnTimeoutSeconds(),
                b.approvalMode(),
                b.enabled(),
                b.bundleVersion(),
                b.updatedBy(),
                b.createdAt(),
                b.updatedAt()
        );
    }

    private ToolPolicySpec safeReadToolPolicy(String json) {
        ToolPolicySpec parsed = jsonCodec.readObject(json, ToolPolicySpec.class);
        return parsed != null ? parsed : ToolPolicySpec.defaults();
    }

    private <T> List<T> safeReadList(String json, Class<T> elementType) {
        List<T> parsed = jsonCodec.readList(json, elementType);
        return parsed != null ? parsed : List.of();
    }

    private static ToolPolicySpec sanitizeToolPolicy(ToolPolicySpec input) {
        return new ToolPolicySpec(
                sanitizeStringList(input.workspaceAllowlist()),
                sanitizeStringList(input.pathDenylist()),
                sanitizeStringList(input.commandDenylist()),
                sanitizeStringList(input.egressDomainAllowlist()),
                sanitizeStringList(input.requireApprovalTools())
        );
    }

    private static boolean matchesHarnessFilter(List<String> filter, String requestedHarness) {
        if (requestedHarness == null || requestedHarness.isBlank() || filter == null || filter.isEmpty()) {
            return true;
        }
        return filter.stream().anyMatch(h -> h != null && ("*".equals(h.trim()) || requestedHarness.equalsIgnoreCase(h.trim())));
    }

    private static List<String> sanitizeStringList(List<String> raw) {
        if (raw == null || raw.isEmpty()) {
            return List.of();
        }
        Set<String> seen = new LinkedHashSet<>();
        List<String> out = new ArrayList<>();
        for (String s : raw) {
            if (s == null) continue;
            String trimmed = s.trim();
            if (!trimmed.isEmpty() && seen.add(trimmed)) {
                out.add(trimmed);
            }
        }
        return out;
    }

    private static String normalizeApprovalMode(String raw, String fallback) {
        if (raw == null || raw.isBlank()) {
            return fallback;
        }
        String lower = raw.trim().toLowerCase(Locale.ROOT);
        return ALLOWED_APPROVAL_MODES.contains(lower) ? lower : fallback;
    }

    private void publishEvent(String tenantId, String targetAccountId, String topic, String payload) {
        if (eventPublisher == null) {
            return;
        }
        eventPublisher.publishTenantEvent(tenantId, targetAccountId, topic, payload);
    }

    private void recordAudit(String tenantId, String actorAccountId, String action, String resourceId, String outcome, String detail) {
        if (auditService == null) {
            return;
        }
        try {
            auditService.appendLog(actorAccountId, new AuditApplicationService.AppendAuditCommand(
                    tenantId, action, "harness", resourceId, outcome, detail
            ));
        } catch (Exception ignored) {
            // Non-blocking audit
        }
    }

    private static String safeJson(String s) {
        return s == null ? "" : s.replace("\\", "").replace("\"", "");
    }

    private static String sha256Hex(String input) {
        try {
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            return HexFormat.of().formatHex(md.digest(input.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException ex) {
            throw new IllegalStateException("SHA-256 unavailable", ex);
        }
    }
}
