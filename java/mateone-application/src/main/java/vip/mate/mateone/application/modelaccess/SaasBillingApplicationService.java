package vip.mate.mateone.application.modelaccess;

import vip.mate.mateone.application.port.CloudLlmProxyPort;
import vip.mate.mateone.application.port.RealtimeEventPublisherPort;
import vip.mate.mateone.application.port.SecretVaultPort;
import vip.mate.mateone.domain.modelaccess.AccountWallet;
import vip.mate.mateone.domain.modelaccess.BillingRepository;
import vip.mate.mateone.domain.modelaccess.CreditLedgerEntry;
import vip.mate.mateone.domain.modelaccess.DailyModelUsage;
import vip.mate.mateone.domain.modelaccess.DailyModelUsageRepository;
import vip.mate.mateone.domain.modelaccess.ManagedCloudModel;
import vip.mate.mateone.domain.modelaccess.ModelDistributionPolicy;
import vip.mate.mateone.domain.modelaccess.ModelDistributionPolicyRepository;
import vip.mate.mateone.domain.modelaccess.ModelPricingCalculator;
import vip.mate.mateone.domain.modelaccess.ModelUpstreamChannel;
import vip.mate.mateone.domain.modelaccess.ModelUpstreamChannelRepository;
import vip.mate.mateone.domain.shared.DomainException;
import vip.mate.mateone.domain.shared.ErrorCode;

import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashSet;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.UUID;

public class SaasBillingApplicationService {

    public static final String CLOUD_PROVIDER_ID = "mateone-cloud";

    public record ManagedCloudModelView(
            String id,
            String modelId,
            String displayName,
            String vendor,
            String protocolType,
            String upstreamBaseUrl,
            boolean configured,
            long inputCostPerMtokMicros,
            long outputCostPerMtokMicros,
            int contextWindow,
            boolean supportsThinking,
            boolean supportsVision,
            boolean enabled,
            int sortOrder,
            int priceMultiplierBps
    ) {
        public ManagedCloudModelView(
                String id,
                String modelId,
                String displayName,
                String vendor,
                String protocolType,
                String upstreamBaseUrl,
                boolean configured,
                long inputCostPerMtokMicros,
                long outputCostPerMtokMicros,
                int contextWindow,
                boolean supportsThinking,
                boolean supportsVision,
                boolean enabled,
                int sortOrder
        ) {
            this(id, modelId, displayName, vendor, protocolType, upstreamBaseUrl, configured,
                    inputCostPerMtokMicros, outputCostPerMtokMicros, contextWindow,
                    supportsThinking, supportsVision, enabled, sortOrder, 10_000);
        }
    }

    public record UpsertManagedModelCommand(
            String id,
            String modelId,
            String displayName,
            String vendor,
            String protocolType,
            String upstreamBaseUrl,
            String apiKey,
            long inputCostPerMtokMicros,
            long outputCostPerMtokMicros,
            int contextWindow,
            boolean supportsThinking,
            boolean supportsVision,
            boolean enabled,
            int sortOrder
    ) {
    }

    public record UpstreamChannelView(
            String id,
            String modelId,
            String channelName,
            String vendor,
            String protocolType,
            String upstreamBaseUrl,
            String upstreamModelId,
            boolean configured,
            String apiKeyMasked,
            int weight,
            int priority,
            String region,
            int rpmLimit,
            boolean enabled,
            String healthStatus,
            int consecutiveFailures,
            long cooldownUntil,
            String lastError,
            Long lastUsedAt,
            long createdAt,
            long updatedAt
    ) {
    }

    public record UpsertChannelCommand(
            String id,
            String modelId,
            String channelName,
            String vendor,
            String protocolType,
            String upstreamBaseUrl,
            String upstreamModelId,
            String apiKey,
            Integer weight,
            Integer priority,
            String region,
            Integer rpmLimit,
            Boolean enabled
    ) {
    }

    public record UpsertDistributionPolicyCommand(
            String id,
            String tenantId,
            String planTier,
            String modelId,
            Boolean allowed,
            Integer rpmLimit,
            Long dailyTokenLimit,
            Integer priceMultiplierBps,
            String fallbackModelId,
            String routingStrategy
    ) {
    }

    public record ResolvedManagedUpstream(
            String modelId,
            String upstreamModelId,
            String protocolType,
            String baseUrl,
            String apiKey,
            boolean configured,
            long inputCostPerMtokMicros,
            long outputCostPerMtokMicros
    ) {
        public ResolvedManagedUpstream(
                String modelId,
                String protocolType,
                String baseUrl,
                String apiKey,
                boolean configured,
                long inputCostPerMtokMicros,
                long outputCostPerMtokMicros
        ) {
            this(modelId, modelId, protocolType, baseUrl, apiKey, configured, inputCostPerMtokMicros, outputCostPerMtokMicros);
        }
    }

    public record DebitOutcome(
            long costUsdMicros,
            long balanceAfterMicros
    ) {
    }

    public record DiscoverModelsCommand(
            String protocolType,
            String upstreamBaseUrl,
            String apiKey,
            String existingModelId,
            String existingChannelId
    ) {
    }

    public record TestManagedModelCommand(
            String modelId,
            String channelId,
            String protocolType,
            String upstreamBaseUrl,
            String apiKey,
            String upstreamModelId
    ) {
    }

    public record BatchImportModelSpec(
            String modelId,
            String upstreamModelId,
            String displayName,
            Long inputCostPerMtokMicros,
            Long outputCostPerMtokMicros,
            Integer contextWindow,
            Boolean supportsThinking,
            Boolean supportsVision,
            Boolean enabled,
            Integer sortOrder
    ) {
    }

    public record BatchImportProviderCommand(
            String providerName,
            String vendor,
            String protocolType,
            String upstreamBaseUrl,
            List<String> apiKeys,
            List<BatchImportModelSpec> models,
            Boolean createChannels,
            String channelPrefix,
            Integer priority,
            Integer weight,
            String region,
            Integer rpmLimit
    ) {
    }

    public record BatchImportProviderResult(
            int importedModels,
            int createdChannels,
            int updatedChannels,
            String normalizedBaseUrl,
            List<ManagedCloudModelView> models
    ) {
    }

    private static final String[] ENDPOINT_SUFFIXES = {
            "/chat/completions",
            "/responses",
            "/messages",
            "/models",
            "/api/tags",
            "/api/chat",
            "/api/generate"
    };

    private final BillingRepository billingRepo;
    private final DailyModelUsageRepository usageRepo;
    private final SecretVaultPort secretVault;
    private final long defaultDemoGrantMicros;
    private final ModelUpstreamChannelRepository channelRepo;
    private final ModelDistributionPolicyRepository policyRepo;
    private final RealtimeEventPublisherPort eventPublisher;
    private final CloudLlmProxyPort cloudLlmProxy;
    private static final int LOCK_STRIPES = 256;
    private final Object[] usageBucketStripes = createStripes();
    private final Object[] walletInitStripes = createStripes();

    private static Object[] createStripes() {
        Object[] stripes = new Object[LOCK_STRIPES];
        for (int i = 0; i < LOCK_STRIPES; i++) {
            stripes[i] = new Object();
        }
        return stripes;
    }

    private static Object stripeFor(Object[] stripes, String key) {
        int idx = key == null ? 0 : Math.floorMod(key.hashCode(), stripes.length);
        return stripes[idx];
    }

    public SaasBillingApplicationService(
            BillingRepository billingRepo,
            DailyModelUsageRepository usageRepo,
            SecretVaultPort secretVault,
            long defaultDemoGrantMicros
    ) {
        this(billingRepo, usageRepo, secretVault, defaultDemoGrantMicros, null, null, null);
    }

    public SaasBillingApplicationService(
            BillingRepository billingRepo,
            DailyModelUsageRepository usageRepo,
            SecretVaultPort secretVault,
            long defaultDemoGrantMicros,
            ModelUpstreamChannelRepository channelRepo,
            ModelDistributionPolicyRepository policyRepo,
            RealtimeEventPublisherPort eventPublisher
    ) {
        this(billingRepo, usageRepo, secretVault, defaultDemoGrantMicros, channelRepo, policyRepo, eventPublisher, null);
    }

    public SaasBillingApplicationService(
            BillingRepository billingRepo,
            DailyModelUsageRepository usageRepo,
            SecretVaultPort secretVault,
            long defaultDemoGrantMicros,
            ModelUpstreamChannelRepository channelRepo,
            ModelDistributionPolicyRepository policyRepo,
            RealtimeEventPublisherPort eventPublisher,
            CloudLlmProxyPort cloudLlmProxy
    ) {
        this.billingRepo = billingRepo;
        this.usageRepo = usageRepo;
        this.secretVault = secretVault;
        this.defaultDemoGrantMicros = Math.max(0L, defaultDemoGrantMicros);
        this.channelRepo = channelRepo;
        this.policyRepo = policyRepo;
        this.eventPublisher = eventPublisher;
        this.cloudLlmProxy = cloudLlmProxy;
    }

    public AccountWallet getOrCreateWallet(String accountId) {
        var existing = billingRepo.findWalletByAccountId(accountId);
        if (existing.isPresent()) {
            return existing.get();
        }
        Object lock = stripeFor(walletInitStripes, accountId);
        synchronized (lock) {
            var recheck = billingRepo.findWalletByAccountId(accountId);
            if (recheck.isPresent()) {
                return recheck.get();
            }
            try {
                return provisionStarterWallet(accountId);
            } catch (RuntimeException ex) {
                var afterRace = billingRepo.findWalletByAccountId(accountId);
                if (afterRace.isPresent()) {
                    return afterRace.get();
                }
                throw ex;
            }
        }
    }

    private AccountWallet provisionStarterWallet(String accountId) {
        long now = Instant.now().toEpochMilli();
        AccountWallet wallet = new AccountWallet(
                accountId,
                "starter",
                defaultDemoGrantMicros,
                defaultDemoGrantMicros,
                0L,
                0L,
                now
        );
        billingRepo.saveWallet(wallet);
        if (defaultDemoGrantMicros > 0L) {
            billingRepo.saveLedgerEntry(new CreditLedgerEntry(
                    "led_" + UUID.randomUUID().toString().replace("-", "").substring(0, 14),
                    accountId,
                    "grant",
                    defaultDemoGrantMicros,
                    defaultDemoGrantMicros,
                    CLOUD_PROVIDER_ID,
                    null,
                    0L,
                    0L,
                    "Starter SaaS trial credit grant",
                    now
            ));
        }
        return wallet;
    }

    public AccountWallet rechargeCredits(
            String accountId,
            long amountUsdMicros,
            String planTier,
            String note
    ) {
        if (amountUsdMicros <= 0L || amountUsdMicros > 1_000_000_000L) {
            throw new DomainException(
                    ErrorCode.BAD_REQUEST,
                    "error.billing.invalid_recharge_amount",
                    "Recharge amountUsdMicros must be between 1 and 1,000,000,000"
            );
        }
        AccountWallet current = getOrCreateWallet(accountId);
        long now = Instant.now().toEpochMilli();
        long projectedBalance = current.balanceUsdMicros() + amountUsdMicros;
        String nextTier = (planTier != null && !planTier.isBlank())
                ? planTier.trim().toLowerCase()
                : (projectedBalance >= 20_000_000L && "starter".equalsIgnoreCase(current.planTier()) ? "pro" : current.planTier());
        AccountWallet updated = billingRepo.atomicCreditWallet(accountId, amountUsdMicros, nextTier, now);
        String desc = (note != null && !note.isBlank()) ? note.trim() : "Credit top-up";
        billingRepo.saveLedgerEntry(new CreditLedgerEntry(
                "led_" + UUID.randomUUID().toString().replace("-", "").substring(0, 14),
                accountId,
                "recharge",
                amountUsdMicros,
                updated.balanceUsdMicros(),
                CLOUD_PROVIDER_ID,
                null,
                0L,
                0L,
                desc,
                now
        ));
        return updated;
    }

    public boolean tryReserveCredits(String accountId, long reserveMicros) {
        if (reserveMicros <= 0L) {
            return true;
        }
        getOrCreateWallet(accountId);
        return billingRepo.atomicReserveCredits(accountId, reserveMicros, Instant.now().toEpochMilli());
    }

    public void releaseReservation(String accountId, long reserveMicros) {
        if (reserveMicros <= 0L) {
            return;
        }
        billingRepo.atomicReleaseReservation(accountId, reserveMicros, Instant.now().toEpochMilli());
    }

    public List<CreditLedgerEntry> listLedger(String accountId, int limit) {
        getOrCreateWallet(accountId);
        int clamped = Math.max(1, Math.min(100, limit));
        return billingRepo.findLedgerByAccountId(accountId, clamped);
    }

    public List<ManagedCloudModelView> listManagedModels(boolean includeDisabled) {
        return listManagedModels(includeDisabled, false);
    }

    public List<ManagedCloudModelView> listManagedModels(boolean includeDisabled, boolean onlyConfigured) {
        return listManagedModelsForAccount(null, null, includeDisabled, onlyConfigured);
    }

    public List<ManagedCloudModelView> listManagedModelsForAccount(
            String accountId,
            String tenantId,
            boolean includeDisabled,
            boolean onlyConfigured
    ) {
        String planTier = "starter";
        if (accountId != null && !accountId.isBlank()) {
            planTier = billingRepo.findWalletByAccountId(accountId)
                    .map(AccountWallet::planTier)
                    .filter(p -> p != null && !p.isBlank())
                    .orElse("starter");
        }
        String effectivePlanTier = planTier;
        List<ModelDistributionPolicy> policies = policyRepo != null ? policyRepo.findAll() : List.of();

        Set<String> channelConfiguredModels = new HashSet<>();
        if (channelRepo != null) {
            for (ModelUpstreamChannel ch : channelRepo.findAll()) {
                if (!ch.enabled()) {
                    continue;
                }
                boolean hasChannelKey = ch.apiKeyEncrypted() != null && !ch.apiKeyEncrypted().isBlank();
                if (hasChannelKey || isKeylessLocalEndpoint(ch.upstreamBaseUrl())) {
                    channelConfiguredModels.add(ch.modelId().toLowerCase(Locale.ROOT));
                }
            }
        }
        return billingRepo.findAllManagedModels().stream()
                .filter(m -> includeDisabled || m.enabled())
                .map(m -> {
                    boolean directConfigured = (m.apiKeyEncrypted() != null && !m.apiKeyEncrypted().isBlank())
                            || isKeylessLocalEndpoint(m.upstreamBaseUrl());
                    boolean effectiveConfigured = directConfigured
                            || channelConfiguredModels.contains(m.modelId().toLowerCase(Locale.ROOT));
                    ModelDistributionPolicy eff = ModelDistributionPolicy.resolveEffective(
                            policies, tenantId, effectivePlanTier, m.modelId()
                    );
                    if (onlyConfigured && !eff.allowed()) {
                        return null;
                    }
                    return toView(m, effectiveConfigured, eff.priceMultiplierBps());
                })
                .filter(v -> v != null && (!onlyConfigured || v.configured()))
                .sorted(Comparator.comparing(ManagedCloudModelView::configured).reversed()
                        .thenComparingInt(ManagedCloudModelView::sortOrder)
                        .thenComparing(ManagedCloudModelView::modelId))
                .toList();
    }

    public ManagedCloudModelView upsertManagedModel(UpsertManagedModelCommand cmd) {
        if (cmd == null || cmd.modelId() == null || cmd.modelId().isBlank()
                || cmd.upstreamBaseUrl() == null || cmd.upstreamBaseUrl().isBlank()) {
            throw new DomainException(
                    ErrorCode.BAD_REQUEST,
                    "error.billing.model_upstream_required",
                    "modelId and upstreamBaseUrl are required"
            );
        }
        String normalizedModelId = cmd.modelId().trim();
        ManagedCloudModel existing = null;
        if (cmd.id() != null && !cmd.id().isBlank()) {
            existing = billingRepo.findManagedModelById(cmd.id().trim()).orElse(null);
        }
        if (existing == null) {
            existing = billingRepo.findManagedModelByModelId(normalizedModelId).orElse(null);
        }

        long now = Instant.now().toEpochMilli();
        String encrypted = (cmd.apiKey() != null && !cmd.apiKey().isBlank())
                ? secretVault.encrypt(cmd.apiKey().trim())
                : (existing != null ? existing.apiKeyEncrypted() : "");

        String id = existing != null
                ? existing.id()
                : "mcm_" + UUID.randomUUID().toString().replace("-", "").substring(0, 14);
        String displayName = (cmd.displayName() != null && !cmd.displayName().isBlank())
                ? cmd.displayName().trim()
                : normalizedModelId;
        String normalizedBaseUrl = normalizeUpstreamBaseUrl(cmd.upstreamBaseUrl());
        if (normalizedBaseUrl.isBlank()) {
            throw new DomainException(
                    ErrorCode.BAD_REQUEST,
                    "error.billing.model_upstream_required",
                    "modelId and upstreamBaseUrl are required"
            );
        }
        String vendor = (cmd.vendor() != null && !cmd.vendor().isBlank())
                ? cmd.vendor().trim().toLowerCase(Locale.ROOT)
                : inferVendor(normalizedModelId, normalizedBaseUrl);
        String protocol = (cmd.protocolType() != null && !cmd.protocolType().isBlank())
                ? cmd.protocolType().trim()
                : "openai-chat";
        int ctx = cmd.contextWindow() > 0 ? cmd.contextWindow() : 128_000;
        long createdAt = existing != null ? existing.createdAt() : now;

        ManagedCloudModel entity = new ManagedCloudModel(
                id,
                normalizedModelId,
                displayName,
                vendor,
                protocol,
                normalizedBaseUrl,
                encrypted,
                Math.max(0L, cmd.inputCostPerMtokMicros()),
                Math.max(0L, cmd.outputCostPerMtokMicros()),
                ctx,
                cmd.supportsThinking(),
                cmd.supportsVision(),
                cmd.enabled(),
                cmd.sortOrder(),
                createdAt,
                now
        );
        ManagedCloudModel saved = billingRepo.saveManagedModel(entity);
        publishModelsUpdated(null, "managed_model_upserted", saved.modelId());
        return toView(saved);
    }

    public void deleteManagedModel(String id) {
        billingRepo.deleteManagedModelById(id);
        publishModelsUpdated(null, "managed_model_deleted", id);
    }

    public CloudLlmProxyPort.DiscoverModelsResult discoverUpstreamModels(DiscoverModelsCommand cmd) {
        if (cloudLlmProxy == null) {
            throw new DomainException(ErrorCode.INTERNAL_ERROR, "error.internal", "Cloud LLM proxy adapter not configured");
        }
        DiscoverModelsCommand safe = cmd != null ? cmd : new DiscoverModelsCommand(null, null, null, null, null);
        String baseUrl = safe.upstreamBaseUrl();
        String protocol = safe.protocolType();
        String apiKey = safe.apiKey();

        if ((baseUrl == null || baseUrl.isBlank() || apiKey == null || apiKey.isBlank())
                && safe.existingChannelId() != null && !safe.existingChannelId().isBlank() && channelRepo != null) {
            ModelUpstreamChannel ch = channelRepo.findById(safe.existingChannelId().trim()).orElse(null);
            if (ch != null) {
                if (baseUrl == null || baseUrl.isBlank()) baseUrl = ch.upstreamBaseUrl();
                if (protocol == null || protocol.isBlank()) protocol = ch.protocolType();
                if (apiKey == null || apiKey.isBlank()) apiKey = decryptSafe(ch.apiKeyEncrypted());
            }
        }
        if ((baseUrl == null || baseUrl.isBlank() || apiKey == null || apiKey.isBlank())
                && safe.existingModelId() != null && !safe.existingModelId().isBlank()) {
            ManagedCloudModel model = findManagedModelByIdOrModelId(safe.existingModelId().trim());
            if (model != null) {
                if (baseUrl == null || baseUrl.isBlank()) baseUrl = model.upstreamBaseUrl();
                if (protocol == null || protocol.isBlank()) protocol = model.protocolType();
                if (apiKey == null || apiKey.isBlank()) apiKey = decryptSafe(model.apiKeyEncrypted());
            }
        }
        String normalizedBase = normalizeUpstreamBaseUrl(baseUrl);
        if (normalizedBase.isBlank()) {
            throw new DomainException(
                    ErrorCode.BAD_REQUEST,
                    "error.billing.model_upstream_required",
                    "upstreamBaseUrl is required for model discovery"
            );
        }
        return cloudLlmProxy.discoverModels(new CloudLlmProxyPort.DiscoverModelsRequest(
                (protocol == null || protocol.isBlank()) ? "openai-chat" : protocol.trim(),
                normalizedBase,
                apiKey == null ? "" : apiKey.trim()
        ));
    }

    public CloudLlmProxyPort.ProbeModelResult testManagedModel(TestManagedModelCommand cmd) {
        if (cloudLlmProxy == null) {
            throw new DomainException(ErrorCode.INTERNAL_ERROR, "error.internal", "Cloud LLM proxy adapter not configured");
        }
        TestManagedModelCommand safe = cmd != null ? cmd : new TestManagedModelCommand(null, null, null, null, null, null);
        String protocol = safe.protocolType();
        String baseUrl = safe.upstreamBaseUrl();
        String apiKey = safe.apiKey();
        String targetModel = safe.upstreamModelId();

        if (safe.channelId() != null && !safe.channelId().isBlank() && channelRepo != null) {
            ModelUpstreamChannel ch = channelRepo.findById(safe.channelId().trim()).orElse(null);
            if (ch != null) {
                if (protocol == null || protocol.isBlank()) protocol = ch.protocolType();
                if (baseUrl == null || baseUrl.isBlank()) baseUrl = ch.upstreamBaseUrl();
                if (apiKey == null || apiKey.isBlank()) apiKey = decryptSafe(ch.apiKeyEncrypted());
                if (targetModel == null || targetModel.isBlank()) {
                    targetModel = (ch.upstreamModelId() != null && !ch.upstreamModelId().isBlank())
                            ? ch.upstreamModelId()
                            : ch.modelId();
                }
            }
        }

        if (safe.modelId() != null && !safe.modelId().isBlank()) {
            ManagedCloudModel m = findManagedModelByIdOrModelId(safe.modelId().trim());
            if (m != null) {
                if (protocol == null || protocol.isBlank()) protocol = m.protocolType();
                if (baseUrl == null || baseUrl.isBlank()) baseUrl = m.upstreamBaseUrl();
                if (apiKey == null || apiKey.isBlank()) apiKey = decryptSafe(m.apiKeyEncrypted());
                if (targetModel == null || targetModel.isBlank()) targetModel = m.modelId();
                if ((apiKey == null || apiKey.isBlank()) && channelRepo != null) {
                    ModelUpstreamChannel configuredCh = channelRepo.findByModelId(m.modelId()).stream()
                            .filter(ModelUpstreamChannel::enabled)
                            .filter(ch -> ch.apiKeyEncrypted() != null && !ch.apiKeyEncrypted().isBlank())
                            .sorted(Comparator.comparingInt(ModelUpstreamChannel::priority))
                            .findFirst()
                            .orElse(null);
                    if (configuredCh != null) {
                        apiKey = decryptSafe(configuredCh.apiKeyEncrypted());
                        if (safe.upstreamBaseUrl() == null || safe.upstreamBaseUrl().isBlank()) {
                            baseUrl = configuredCh.upstreamBaseUrl();
                        }
                        if (safe.protocolType() == null || safe.protocolType().isBlank()) {
                            protocol = configuredCh.protocolType();
                        }
                        if (configuredCh.upstreamModelId() != null && !configuredCh.upstreamModelId().isBlank()) {
                            targetModel = configuredCh.upstreamModelId();
                        }
                    }
                }
            } else if (targetModel == null || targetModel.isBlank()) {
                targetModel = safe.modelId().trim();
            }
        }

        String normalizedBase = normalizeUpstreamBaseUrl(baseUrl);
        if (normalizedBase.isBlank() || targetModel == null || targetModel.isBlank()) {
            throw new DomainException(
                    ErrorCode.BAD_REQUEST,
                    "error.billing.model_upstream_required",
                    "upstreamBaseUrl and modelId are required for live test"
            );
        }
        return cloudLlmProxy.probeModel(new CloudLlmProxyPort.ProbeModelRequest(
                (protocol == null || protocol.isBlank()) ? "openai-chat" : protocol.trim(),
                normalizedBase,
                apiKey == null ? "" : apiKey.trim(),
                targetModel.trim()
        ));
    }

    public BatchImportProviderResult batchImportProviderModels(BatchImportProviderCommand cmd) {
        if (cmd == null || cmd.upstreamBaseUrl() == null || cmd.upstreamBaseUrl().isBlank()) {
            throw new DomainException(
                    ErrorCode.BAD_REQUEST,
                    "error.billing.model_upstream_required",
                    "upstreamBaseUrl is required for batch import"
            );
        }
        if (cmd.models() == null || cmd.models().isEmpty()) {
            throw new DomainException(
                    ErrorCode.BAD_REQUEST,
                    "error.billing.batch_models_required",
                    "At least one model must be selected for batch import"
            );
        }
        if (cmd.models().size() > 100) {
            throw new DomainException(
                    ErrorCode.BAD_REQUEST,
                    "error.billing.batch_too_many_models",
                    "At most 100 models can be imported per batch"
            );
        }

        String normalizedBase = normalizeUpstreamBaseUrl(cmd.upstreamBaseUrl());
        if (normalizedBase.isBlank()) {
            throw new DomainException(
                    ErrorCode.BAD_REQUEST,
                    "error.billing.model_upstream_required",
                    "upstreamBaseUrl is required for batch import"
            );
        }
        String protocol = (cmd.protocolType() != null && !cmd.protocolType().isBlank())
                ? cmd.protocolType().trim()
                : "openai-chat";
        List<String> cleanedKeys = cleanApiKeyList(cmd.apiKeys());
        String primaryKey = cleanedKeys.isEmpty() ? "" : cleanedKeys.get(0);
        String defaultVendor = (cmd.vendor() != null && !cmd.vendor().isBlank())
                ? cmd.vendor().trim().toLowerCase(Locale.ROOT)
                : inferVendor(cmd.models().get(0).modelId(), normalizedBase);
        String prefix = (cmd.channelPrefix() != null && !cmd.channelPrefix().isBlank())
                ? cmd.channelPrefix().trim()
                : ((cmd.providerName() != null && !cmd.providerName().isBlank())
                ? cmd.providerName().trim()
                : defaultVendor);
        int basePriority = cmd.priority() != null ? cmd.priority() : 10;
        int weight = cmd.weight() != null ? Math.max(1, cmd.weight()) : 100;
        String region = (cmd.region() != null && !cmd.region().isBlank())
                ? cmd.region().trim().toLowerCase(Locale.ROOT)
                : "global";
        int rpmLimit = cmd.rpmLimit() != null ? Math.max(0, cmd.rpmLimit()) : 0;
        boolean shouldCreateChannels = (cmd.createChannels() == null || cmd.createChannels()) && channelRepo != null;

        long now = Instant.now().toEpochMilli();
        List<ManagedCloudModelView> importedViews = new ArrayList<>();
        int createdChannels = 0;
        int updatedChannels = 0;
        int sortBase = 100;

        for (BatchImportModelSpec spec : cmd.models()) {
            if (spec == null || spec.modelId() == null || spec.modelId().isBlank()) {
                continue;
            }
            String modelId = spec.modelId().trim();
            String upstreamModelId = (spec.upstreamModelId() != null && !spec.upstreamModelId().isBlank())
                    ? spec.upstreamModelId().trim()
                    : modelId;
            ManagedCloudModel existingModel = billingRepo.findManagedModelByModelId(modelId).orElse(null);
            String encryptedPrimary = !primaryKey.isBlank()
                    ? secretVault.encrypt(primaryKey)
                    : (existingModel != null ? existingModel.apiKeyEncrypted() : "");
            String displayName = (spec.displayName() != null && !spec.displayName().isBlank())
                    ? spec.displayName().trim()
                    : (existingModel != null ? existingModel.displayName() : modelId);
            long inRate = spec.inputCostPerMtokMicros() != null
                    ? Math.max(0L, spec.inputCostPerMtokMicros())
                    : (existingModel != null ? existingModel.inputCostPerMtokMicros() : 1_000_000L);
            long outRate = spec.outputCostPerMtokMicros() != null
                    ? Math.max(0L, spec.outputCostPerMtokMicros())
                    : (existingModel != null ? existingModel.outputCostPerMtokMicros() : 4_000_000L);
            int ctx = spec.contextWindow() != null && spec.contextWindow() > 0
                    ? spec.contextWindow()
                    : (existingModel != null ? existingModel.contextWindow() : 128_000);
            boolean thinking = spec.supportsThinking() != null
                    ? spec.supportsThinking()
                    : (existingModel != null && existingModel.supportsThinking());
            boolean vision = spec.supportsVision() != null
                    ? spec.supportsVision()
                    : (existingModel == null || existingModel.supportsVision());
            boolean enabled = spec.enabled() == null || spec.enabled();
            int sortOrder = spec.sortOrder() != null
                    ? spec.sortOrder()
                    : (existingModel != null ? existingModel.sortOrder() : sortBase++);

            ManagedCloudModel savedModel = billingRepo.saveManagedModel(new ManagedCloudModel(
                    existingModel != null
                            ? existingModel.id()
                            : "mcm_" + UUID.randomUUID().toString().replace("-", "").substring(0, 14),
                    modelId,
                    displayName,
                    defaultVendor,
                    protocol,
                    normalizedBase,
                    encryptedPrimary,
                    inRate,
                    outRate,
                    ctx,
                    thinking,
                    vision,
                    enabled,
                    sortOrder,
                    existingModel != null ? existingModel.createdAt() : now,
                    now
            ));
            importedViews.add(toView(savedModel));

            boolean needsAliasChannel = !upstreamModelId.equals(modelId);
            if (shouldCreateChannels && (!cleanedKeys.isEmpty() || needsAliasChannel)) {
                List<String> keysForChannels = cleanedKeys.isEmpty() ? List.of("") : cleanedKeys;
                List<ModelUpstreamChannel> existingChannels = channelRepo.findByModelId(modelId);
                for (int idx = 0; idx < keysForChannels.size(); idx++) {
                    String rawKey = keysForChannels.get(idx);
                    String channelName = keysForChannels.size() == 1
                            ? prefix
                            : prefix + " · Key #" + (idx + 1);
                    ModelUpstreamChannel existingCh = existingChannels.stream()
                            .filter(c -> c.channelName().equalsIgnoreCase(channelName))
                            .findFirst()
                            .orElse(null);
                    String encryptedChKey = !rawKey.isBlank()
                            ? secretVault.encrypt(rawKey)
                            : (existingCh != null ? existingCh.apiKeyEncrypted() : "");
                    ModelUpstreamChannel entity = new ModelUpstreamChannel(
                            existingCh != null
                                    ? existingCh.id()
                                    : "ch_" + UUID.randomUUID().toString().replace("-", "").substring(0, 14),
                            modelId,
                            channelName,
                            defaultVendor,
                            protocol,
                            normalizedBase,
                            upstreamModelId,
                            encryptedChKey,
                            weight,
                            basePriority + idx,
                            region,
                            rpmLimit,
                            true,
                            existingCh != null ? existingCh.healthStatus() : "healthy",
                            existingCh != null ? existingCh.consecutiveFailures() : 0,
                            existingCh != null ? existingCh.cooldownUntil() : 0L,
                            existingCh != null ? existingCh.lastError() : null,
                            existingCh != null ? existingCh.lastUsedAt() : null,
                            existingCh != null ? existingCh.createdAt() : now,
                            now
                    );
                    channelRepo.save(entity);
                    if (existingCh != null) {
                        updatedChannels++;
                    } else {
                        createdChannels++;
                    }
                }
            }
        }

        publishModelsUpdated(null, "provider_batch_imported", defaultVendor);
        return new BatchImportProviderResult(
                importedViews.size(),
                createdChannels,
                updatedChannels,
                normalizedBase,
                importedViews
        );
    }

    public List<UpstreamChannelView> listChannels(String modelId) {
        if (channelRepo == null) {
            return List.of();
        }
        List<ModelUpstreamChannel> list = (modelId == null || modelId.isBlank())
                ? channelRepo.findAll()
                : channelRepo.findByModelId(modelId.trim());
        return list.stream()
                .sorted(Comparator.comparing(ModelUpstreamChannel::modelId)
                        .thenComparingInt(ModelUpstreamChannel::priority)
                        .thenComparing(ModelUpstreamChannel::id))
                .map(this::toChannelView)
                .toList();
    }

    public UpstreamChannelView upsertChannel(UpsertChannelCommand cmd) {
        if (channelRepo == null) {
            throw new DomainException(ErrorCode.INTERNAL_ERROR, "error.internal", "Channel repository not configured");
        }
        if (cmd == null || cmd.modelId() == null || cmd.modelId().isBlank()
                || cmd.channelName() == null || cmd.channelName().isBlank()
                || cmd.upstreamBaseUrl() == null || cmd.upstreamBaseUrl().isBlank()) {
            throw new DomainException(
                    ErrorCode.BAD_REQUEST,
                    "error.billing.channel_fields_required",
                    "modelId, channelName, and upstreamBaseUrl are required"
            );
        }
        ModelUpstreamChannel existing = (cmd.id() != null && !cmd.id().isBlank())
                ? channelRepo.findById(cmd.id().trim()).orElse(null)
                : null;
        long now = Instant.now().toEpochMilli();
        String id = existing != null
                ? existing.id()
                : "ch_" + UUID.randomUUID().toString().replace("-", "").substring(0, 14);
        String modelId = cmd.modelId().trim();
        String encrypted = (cmd.apiKey() != null && !cmd.apiKey().isBlank())
                ? secretVault.encrypt(cmd.apiKey().trim())
                : (existing != null ? existing.apiKeyEncrypted() : "");
        String normalizedBaseUrl = normalizeUpstreamBaseUrl(cmd.upstreamBaseUrl());
        if (normalizedBaseUrl.isBlank()) {
            throw new DomainException(
                    ErrorCode.BAD_REQUEST,
                    "error.billing.channel_fields_required",
                    "modelId, channelName, and upstreamBaseUrl are required"
            );
        }
        String vendor = (cmd.vendor() != null && !cmd.vendor().isBlank())
                ? cmd.vendor().trim().toLowerCase(Locale.ROOT)
                : (existing != null ? existing.vendor() : inferVendor(modelId, normalizedBaseUrl));
        String proto = (cmd.protocolType() != null && !cmd.protocolType().isBlank())
                ? cmd.protocolType().trim()
                : (existing != null ? existing.protocolType() : "openai-chat");
        String upstreamModel = (cmd.upstreamModelId() != null && !cmd.upstreamModelId().isBlank())
                ? cmd.upstreamModelId().trim()
                : (existing != null ? existing.upstreamModelId() : null);
        int weight = cmd.weight() != null ? Math.max(1, cmd.weight()) : (existing != null ? existing.weight() : 100);
        int priority = cmd.priority() != null ? cmd.priority() : (existing != null ? existing.priority() : 10);
        String region = (cmd.region() != null && !cmd.region().isBlank())
                ? cmd.region().trim().toLowerCase()
                : (existing != null ? existing.region() : "global");
        int rpmLimit = cmd.rpmLimit() != null ? Math.max(0, cmd.rpmLimit()) : (existing != null ? existing.rpmLimit() : 0);
        boolean enabled = cmd.enabled() != null ? cmd.enabled() : (existing == null || existing.enabled());

        ModelUpstreamChannel entity = new ModelUpstreamChannel(
                id,
                modelId,
                cmd.channelName().trim(),
                vendor,
                proto,
                normalizedBaseUrl,
                upstreamModel,
                encrypted,
                weight,
                priority,
                region,
                rpmLimit,
                enabled,
                existing != null ? existing.healthStatus() : "healthy",
                existing != null ? existing.consecutiveFailures() : 0,
                existing != null ? existing.cooldownUntil() : 0L,
                existing != null ? existing.lastError() : null,
                existing != null ? existing.lastUsedAt() : null,
                existing != null ? existing.createdAt() : now,
                now
        );
        ModelUpstreamChannel saved = channelRepo.save(entity);
        publishModelsUpdated(null, "channel_upserted", saved.id());
        return toChannelView(saved);
    }

    public void deleteChannel(String id) {
        if (channelRepo == null) {
            return;
        }
        channelRepo.deleteById(id);
        publishModelsUpdated(null, "channel_deleted", id);
    }

    public UpstreamChannelView resetChannelHealth(String id) {
        if (channelRepo == null) {
            throw new DomainException(ErrorCode.NOT_FOUND, "error.billing.channel_not_found", "Upstream channel not found");
        }
        ModelUpstreamChannel existing = channelRepo.findById(id)
                .orElseThrow(() -> new DomainException(
                        ErrorCode.NOT_FOUND,
                        "error.billing.channel_not_found",
                        "Upstream channel not found"
                ));
        ModelUpstreamChannel reset = channelRepo.save(existing.withResetHealth(Instant.now().toEpochMilli()));
        publishModelsUpdated(null, "channel_health_reset", reset.id());
        return toChannelView(reset);
    }

    public List<ModelDistributionPolicy> listDistributionPolicies(String tenantId) {
        if (policyRepo == null) {
            return List.of();
        }
        if (tenantId == null || tenantId.isBlank()) {
            return policyRepo.findAll();
        }
        return policyRepo.findByTenantId(tenantId.trim());
    }

    public ModelDistributionPolicy upsertDistributionPolicy(UpsertDistributionPolicyCommand cmd) {
        if (policyRepo == null) {
            throw new DomainException(ErrorCode.INTERNAL_ERROR, "error.internal", "Policy repository not configured");
        }
        if (cmd == null || cmd.modelId() == null || cmd.modelId().isBlank()) {
            throw new DomainException(
                    ErrorCode.BAD_REQUEST,
                    "error.billing.policy_fields_required",
                    "modelId is required for distribution policy"
            );
        }
        String tenantId = (cmd.tenantId() == null || cmd.tenantId().isBlank()) ? "*" : cmd.tenantId().trim();
        String planTier = (cmd.planTier() == null || cmd.planTier().isBlank()) ? "*" : cmd.planTier().trim().toLowerCase();
        String modelId = cmd.modelId().trim();

        ModelDistributionPolicy existing = null;
        if (cmd.id() != null && !cmd.id().isBlank()) {
            existing = policyRepo.findById(cmd.id().trim()).orElse(null);
        }
        if (existing == null) {
            existing = policyRepo.findByScope(tenantId, planTier, modelId).orElse(null);
        }

        long now = Instant.now().toEpochMilli();
        String id = existing != null
                ? existing.id()
                : "mdp_" + UUID.randomUUID().toString().replace("-", "").substring(0, 14);
        boolean allowed = cmd.allowed() != null ? cmd.allowed() : (existing == null || existing.allowed());
        int rpmLimit = cmd.rpmLimit() != null ? Math.max(0, cmd.rpmLimit()) : (existing != null ? existing.rpmLimit() : 60);
        long dailyTokenLimit = cmd.dailyTokenLimit() != null
                ? Math.max(0L, cmd.dailyTokenLimit())
                : (existing != null ? existing.dailyTokenLimit() : 0L);
        int priceMultiplierBps = cmd.priceMultiplierBps() != null
                ? Math.max(0, cmd.priceMultiplierBps())
                : (existing != null ? existing.priceMultiplierBps() : 10_000);
        String fallbackModelId = (cmd.fallbackModelId() != null)
                ? (cmd.fallbackModelId().isBlank() ? null : cmd.fallbackModelId().trim())
                : (existing != null ? existing.fallbackModelId() : null);
        String routingStrategy = (cmd.routingStrategy() != null && !cmd.routingStrategy().isBlank())
                ? cmd.routingStrategy().trim().toLowerCase()
                : (existing != null ? existing.routingStrategy() : "priority_weighted");
        int nextVersion = existing != null ? existing.version() + 1 : 1;

        ModelDistributionPolicy saved = policyRepo.save(new ModelDistributionPolicy(
                id, tenantId, planTier, modelId, allowed, rpmLimit, dailyTokenLimit,
                priceMultiplierBps, fallbackModelId, routingStrategy, nextVersion, now
        ));
        publishModelsUpdated("*".equals(tenantId) ? null : tenantId, "distribution_policy_updated", saved.id());
        return saved;
    }

    public void deleteDistributionPolicy(String id) {
        if (policyRepo == null) {
            return;
        }
        String tenant = policyRepo.findById(id).map(ModelDistributionPolicy::tenantId).orElse(null);
        policyRepo.deleteById(id);
        publishModelsUpdated("*".equals(tenant) ? null : tenant, "distribution_policy_deleted", id);
    }

    public void requireSufficientBalance(String accountId) {
        AccountWallet wallet = getOrCreateWallet(accountId);
        if (wallet.balanceUsdMicros() <= 0L) {
            throw new DomainException(
                    ErrorCode.FORBIDDEN,
                    "INSUFFICIENT_CREDITS",
                    "Insufficient MateOne AI Cloud credits. Please recharge or switch to a local model / CLI."
            );
        }
    }

    public ResolvedManagedUpstream resolveManagedModelForInvocation(String requestedModelId) {
        List<ManagedCloudModel> enabledModels = billingRepo.findAllManagedModels().stream()
                .filter(ManagedCloudModel::enabled)
                .sorted(Comparator.comparingInt(ManagedCloudModel::sortOrder)
                        .thenComparing(ManagedCloudModel::modelId))
                .toList();
        if (enabledModels.isEmpty()) {
            throw new DomainException(
                    ErrorCode.NOT_FOUND,
                    "error.billing.no_cloud_models",
                    "No managed cloud models are currently enabled on Boot"
            );
        }
        long now = Instant.now().toEpochMilli();
        ManagedCloudModel chosen = null;
        if (requestedModelId != null && !requestedModelId.isBlank()) {
            String target = requestedModelId.trim();
            chosen = enabledModels.stream()
                    .filter(m -> m.modelId().equalsIgnoreCase(target))
                    .findFirst()
                    .orElse(null);
        }
        if (chosen == null) {
            chosen = enabledModels.stream()
                    .filter(m -> resolvePreferredConfiguredChannel(m.modelId(), now) != null
                            || (m.apiKeyEncrypted() != null && !m.apiKeyEncrypted().isBlank())
                            || isKeylessLocalEndpoint(m.upstreamBaseUrl()))
                    .findFirst()
                    .orElse(enabledModels.get(0));
        }

        ModelUpstreamChannel channel = resolvePreferredConfiguredChannel(chosen.modelId(), now);
        if (channel != null) {
            String chKey = decryptSafe(channel.apiKeyEncrypted());
            String chUpstreamModel = (channel.upstreamModelId() != null && !channel.upstreamModelId().isBlank())
                    ? channel.upstreamModelId().trim()
                    : chosen.modelId();
            return new ResolvedManagedUpstream(
                    chosen.modelId(),
                    chUpstreamModel,
                    channel.protocolType(),
                    channel.upstreamBaseUrl(),
                    chKey,
                    true,
                    chosen.inputCostPerMtokMicros(),
                    chosen.outputCostPerMtokMicros()
            );
        }

        String decryptedKey = decryptSafe(chosen.apiKeyEncrypted());
        boolean configured = !decryptedKey.isBlank() || isKeylessLocalEndpoint(chosen.upstreamBaseUrl());
        return new ResolvedManagedUpstream(
                chosen.modelId(),
                chosen.modelId(),
                chosen.protocolType(),
                chosen.upstreamBaseUrl(),
                decryptedKey,
                configured,
                chosen.inputCostPerMtokMicros(),
                chosen.outputCostPerMtokMicros()
        );
    }

    private ModelUpstreamChannel resolvePreferredConfiguredChannel(String modelId, long now) {
        if (channelRepo == null || modelId == null || modelId.isBlank()) {
            return null;
        }
        List<ModelUpstreamChannel> configuredChannels = channelRepo.findByModelId(modelId.trim()).stream()
                .filter(ModelUpstreamChannel::enabled)
                .filter(ch -> (ch.apiKeyEncrypted() != null && !ch.apiKeyEncrypted().isBlank())
                        || isKeylessLocalEndpoint(ch.upstreamBaseUrl()))
                .toList();
        if (configuredChannels.isEmpty()) {
            return null;
        }
        return configuredChannels.stream()
                .filter(ch -> ch.cooldownUntil() <= now)
                .min(Comparator.comparingInt(ModelUpstreamChannel::priority)
                        .thenComparing(Comparator.comparingInt(ModelUpstreamChannel::weight).reversed()))
                .orElseGet(() -> configuredChannels.stream()
                        .min(Comparator.comparingInt(ModelUpstreamChannel::priority)
                                .thenComparing(Comparator.comparingInt(ModelUpstreamChannel::weight).reversed()))
                        .orElse(null));
    }

    public DebitOutcome recordCloudUsageAndDebit(
            String accountId,
            String modelId,
            String harnessKind,
            long inputTokens,
            long outputTokens,
            long inputCostPerMtokMicros,
            long outputCostPerMtokMicros
    ) {
        return settleCloudUsageAndDebit(
                accountId, modelId, harnessKind, inputTokens, outputTokens,
                inputCostPerMtokMicros, outputCostPerMtokMicros, 10_000, 0L
        );
    }

    public DebitOutcome settleCloudUsageAndDebit(
            String accountId,
            String modelId,
            String harnessKind,
            long inputTokens,
            long outputTokens,
            long inputCostPerMtokMicros,
            long outputCostPerMtokMicros,
            int priceMultiplierBps,
            long reservedMicros
    ) {
        getOrCreateWallet(accountId);
        long baseCost = ModelPricingCalculator.computeCostUsdMicros(
                inputTokens, outputTokens, inputCostPerMtokMicros, outputCostPerMtokMicros
        );
        long cost = (baseCost * Math.max(0L, priceMultiplierBps) + 5_000L) / 10_000L;
        long now = Instant.now().toEpochMilli();
        long nextBalance = billingRepo.atomicSettleDebit(accountId, Math.max(0L, reservedMicros), cost, now);

        billingRepo.saveLedgerEntry(new CreditLedgerEntry(
                "led_" + UUID.randomUUID().toString().replace("-", "").substring(0, 14),
                accountId,
                "usage_debit",
                -cost,
                nextBalance,
                CLOUD_PROVIDER_ID,
                modelId,
                Math.max(0L, inputTokens),
                Math.max(0L, outputTokens),
                "Cloud model usage: " + modelId,
                now
        ));

        String today = LocalDate.now(ZoneOffset.UTC).toString();
        String effectiveHarness = (harnessKind == null || harnessKind.isBlank()) ? "native" : harnessKind.trim();
        String effectiveModel = (modelId == null || modelId.isBlank()) ? "unknown" : modelId.trim();
        String bucketKey = accountId + "|" + today + "|" + CLOUD_PROVIDER_ID + "|" + effectiveModel + "|" + effectiveHarness;
        Object lock = stripeFor(usageBucketStripes, bucketKey);
        synchronized (lock) {
            DailyModelUsage existingUsage = usageRepo.findBucket(
                    accountId, today, CLOUD_PROVIDER_ID, effectiveModel, effectiveHarness
            ).orElse(null);

            DailyModelUsage nextUsage = existingUsage == null
                    ? new DailyModelUsage(
                    "use_" + UUID.randomUUID().toString().replace("-", "").substring(0, 14),
                    accountId,
                    today,
                    CLOUD_PROVIDER_ID,
                    effectiveModel,
                    effectiveHarness,
                    Math.max(0L, inputTokens),
                    Math.max(0L, outputTokens),
                    0L,
                    0L,
                    cost,
                    1L
            )
                    : new DailyModelUsage(
                    existingUsage.id(),
                    accountId,
                    today,
                    CLOUD_PROVIDER_ID,
                    effectiveModel,
                    effectiveHarness,
                    existingUsage.inputTokens() + Math.max(0L, inputTokens),
                    existingUsage.outputTokens() + Math.max(0L, outputTokens),
                    existingUsage.cacheReadTokens(),
                    existingUsage.cacheWriteTokens(),
                    existingUsage.costUsdMicros() + cost,
                    existingUsage.requestCount() + 1L
            );
            usageRepo.save(nextUsage);
        }

        return new DebitOutcome(cost, nextBalance);
    }

    private void publishModelsUpdated(String tenantId, String action, String entityId) {
        if (eventPublisher == null) {
            return;
        }
        String safeAction = action == null ? "updated" : action.replace("\"", "");
        String safeEntity = entityId == null ? "" : entityId.replace("\"", "");
        String payload = "{\"action\":\"" + safeAction + "\",\"entityId\":\"" + safeEntity + "\"}";
        eventPublisher.publishTenantEvent(tenantId, null, "enterprise.models.updated", payload);
    }

    private UpstreamChannelView toChannelView(ModelUpstreamChannel ch) {
        boolean configured = ch.apiKeyEncrypted() != null && !ch.apiKeyEncrypted().isBlank();
        String masked = "";
        if (configured) {
            String plain = secretVault.decrypt(ch.apiKeyEncrypted());
            configured = plain != null && !plain.isBlank();
            masked = configured ? secretVault.mask(plain) : "";
        }
        return new UpstreamChannelView(
                ch.id(),
                ch.modelId(),
                ch.channelName(),
                ch.vendor(),
                ch.protocolType(),
                ch.upstreamBaseUrl(),
                ch.upstreamModelId(),
                configured,
                masked,
                ch.weight(),
                ch.priority(),
                ch.region(),
                ch.rpmLimit(),
                ch.enabled(),
                ch.healthStatus(),
                ch.consecutiveFailures(),
                ch.cooldownUntil(),
                ch.lastError(),
                ch.lastUsedAt(),
                ch.createdAt(),
                ch.updatedAt()
        );
    }

    public static ManagedCloudModelView toView(ManagedCloudModel m) {
        boolean configured = (m.apiKeyEncrypted() != null && !m.apiKeyEncrypted().isBlank())
                || isKeylessLocalEndpoint(m.upstreamBaseUrl());
        return toView(m, configured, 10_000);
    }

    public static ManagedCloudModelView toView(ManagedCloudModel m, boolean effectivelyConfigured) {
        return toView(m, effectivelyConfigured, 10_000);
    }

    public static ManagedCloudModelView toView(ManagedCloudModel m, boolean effectivelyConfigured, int priceMultiplierBps) {
        return new ManagedCloudModelView(
                m.id(),
                m.modelId(),
                m.displayName(),
                m.vendor(),
                m.protocolType(),
                m.upstreamBaseUrl(),
                effectivelyConfigured,
                m.inputCostPerMtokMicros(),
                m.outputCostPerMtokMicros(),
                m.contextWindow(),
                m.supportsThinking(),
                m.supportsVision(),
                m.enabled(),
                m.sortOrder(),
                Math.max(0, priceMultiplierBps)
        );
    }

    public static boolean isKeylessLocalEndpoint(String rawBaseUrl) {
        if (rawBaseUrl == null || rawBaseUrl.isBlank()) {
            return false;
        }
        String low = rawBaseUrl.trim().toLowerCase(Locale.ROOT);
        return low.contains(":11434")
                || low.contains(":3425")
                || low.contains("://127.0.0.1")
                || low.contains("://localhost")
                || low.contains("://host.docker.internal");
    }

    private ManagedCloudModel findManagedModelByIdOrModelId(String idOrModelId) {
        ManagedCloudModel byId = billingRepo.findManagedModelById(idOrModelId).orElse(null);
        if (byId != null) {
            return byId;
        }
        return billingRepo.findManagedModelByModelId(idOrModelId).orElse(null);
    }

    private String decryptSafe(String encrypted) {
        if (encrypted == null || encrypted.isBlank()) {
            return "";
        }
        String plain = secretVault.decrypt(encrypted);
        return plain == null ? "" : plain;
    }

    private static List<String> cleanApiKeyList(List<String> rawKeys) {
        if (rawKeys == null || rawKeys.isEmpty()) {
            return List.of();
        }
        LinkedHashSet<String> deduped = new LinkedHashSet<>();
        for (String entry : rawKeys) {
            if (entry == null) continue;
            for (String part : entry.split("[\\r\\n,]+")) {
                String trimmed = part.trim();
                if (!trimmed.isEmpty()) {
                    deduped.add(trimmed);
                }
            }
        }
        return new ArrayList<>(deduped);
    }

    public static String normalizeUpstreamBaseUrl(String rawBaseUrl) {
        if (rawBaseUrl == null) {
            return "";
        }
        String clean = rawBaseUrl.trim().replaceAll("/+$", "");
        boolean changed = true;
        while (changed && !clean.isEmpty()) {
            changed = false;
            String lower = clean.toLowerCase(Locale.ROOT);
            for (String suffix : ENDPOINT_SUFFIXES) {
                if (lower.endsWith(suffix)) {
                    clean = clean.substring(0, clean.length() - suffix.length()).replaceAll("/+$", "");
                    changed = true;
                    break;
                }
            }
        }
        return clean;
    }

    private static String inferVendor(String modelId, String baseUrl) {
        String low = modelId == null ? "" : modelId.toLowerCase(Locale.ROOT);
        String url = baseUrl == null ? "" : baseUrl.toLowerCase(Locale.ROOT);
        if (url.contains("openrouter.ai")) return "openrouter";
        if (url.contains("siliconflow.")) return "siliconflow";
        if (url.contains(":11434")) return "ollama";
        if (url.contains("bigmodel.cn") || low.startsWith("glm")) return "zhipu";
        if (url.contains("moonshot.") || url.contains("kimi.com") || low.startsWith("kimi") || low.startsWith("moonshot")) return "moonshot";
        if (url.contains("dashscope") || low.startsWith("qwen") || low.startsWith("qwq")) return "alibaba";
        if (url.contains("volces.com") || low.startsWith("doubao")) return "volcengine";
        if (url.contains("minimax") || low.startsWith("minimax")) return "minimax";
        if (url.contains("stepfun") || low.startsWith("step-")) return "stepfun";
        if (low.startsWith("gpt") || low.startsWith("o1") || low.startsWith("o3") || low.startsWith("o4") || low.startsWith("codex")) {
            return "openai";
        }
        if (low.startsWith("claude")) {
            return "anthropic";
        }
        if (low.startsWith("deepseek")) {
            return "deepseek";
        }
        if (low.startsWith("gemini")) {
            return "google";
        }
        return "custom";
    }
}
