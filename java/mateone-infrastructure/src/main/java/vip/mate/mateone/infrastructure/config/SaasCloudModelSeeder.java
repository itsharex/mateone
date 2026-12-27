package vip.mate.mateone.infrastructure.config;

import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.stereotype.Component;
import vip.mate.mateone.application.modelaccess.SaasBillingApplicationService;
import vip.mate.mateone.domain.modelaccess.BillingRepository;
import vip.mate.mateone.domain.modelaccess.ModelUpstreamChannelRepository;

import java.util.List;

/**
 * Seeds curated SaaS cloud models hosted/proxied by Boot so demo and SaaS tenants immediately see
 * pricing, context windows, and configured upstream availability.
 */
@Component
public class SaasCloudModelSeeder implements ApplicationRunner {

    private record SeedSpec(
            String modelId,
            String displayName,
            String vendor,
            String protocolType,
            String baseUrl,
            String apiKey,
            long inputCostPerMtokMicros,
            long outputCostPerMtokMicros,
            int contextWindow,
            boolean supportsThinking,
            boolean supportsVision,
            int sortOrder
    ) {
    }

    private final BillingRepository billingRepository;
    private final SaasBillingApplicationService billingService;
    private final MateOneProperties properties;
    private final ModelUpstreamChannelRepository channelRepository;

    public SaasCloudModelSeeder(
            BillingRepository billingRepository,
            SaasBillingApplicationService billingService,
            MateOneProperties properties
    ) {
        this(billingRepository, billingService, properties, null);
    }

    @Autowired
    public SaasCloudModelSeeder(
            BillingRepository billingRepository,
            SaasBillingApplicationService billingService,
            MateOneProperties properties,
            ModelUpstreamChannelRepository channelRepository
    ) {
        this.billingRepository = billingRepository;
        this.billingService = billingService;
        this.properties = properties;
        this.channelRepository = channelRepository;
    }

    @Override
    public void run(ApplicationArguments args) {
        MateOneProperties.SaasCloud cloud = properties.getSaasCloud();
        List<SeedSpec> specs = List.of(
                new SeedSpec("gpt-5.4", "GPT-5.4", "openai", "openai-responses",
                        cloud.getOpenaiBaseUrl(), cloud.getOpenaiApiKey(),
                        2_500_000L, 15_000_000L, 272_000, true, true, 10),
                new SeedSpec("gpt-5.4-mini", "GPT-5.4 mini", "openai", "openai-responses",
                        cloud.getOpenaiBaseUrl(), cloud.getOpenaiApiKey(),
                        400_000L, 1_600_000L, 272_000, true, true, 20),
                new SeedSpec("claude-sonnet-4-6", "Claude Sonnet 4.6", "anthropic", "anthropic",
                        cloud.getAnthropicBaseUrl(), cloud.getAnthropicApiKey(),
                        3_000_000L, 15_000_000L, 200_000, true, true, 30),
                new SeedSpec("claude-opus-4-6", "Claude Opus 4.6", "anthropic", "anthropic",
                        cloud.getAnthropicBaseUrl(), cloud.getAnthropicApiKey(),
                        15_000_000L, 75_000_000L, 200_000, true, true, 40),
                new SeedSpec("deepseek-chat", "DeepSeek V3 Chat", "deepseek", "openai-chat",
                        cloud.getDeepseekBaseUrl(), cloud.getDeepseekApiKey(),
                        270_000L, 1_100_000L, 128_000, false, false, 50),
                new SeedSpec("deepseek-reasoner", "DeepSeek R1", "deepseek", "openai-chat",
                        cloud.getDeepseekBaseUrl(), cloud.getDeepseekApiKey(),
                        550_000L, 2_190_000L, 128_000, true, false, 60),
                new SeedSpec("gemini-2.5-pro", "Gemini 2.5 Pro", "google", "openai-chat",
                        cloud.getGeminiBaseUrl(), cloud.getGeminiApiKey(),
                        1_250_000L, 10_000_000L, 1_000_000, true, true, 70)
        );

        for (SeedSpec spec : specs) {
            var existing = billingRepository.findManagedModelByModelId(spec.modelId());
            boolean hasEnvKey = spec.apiKey() != null && !spec.apiKey().isBlank();
            if (properties.isBackendMode() && !hasEnvKey) {
                continue;
            }
            if (existing.isEmpty() || hasEnvKey) {
                billingService.upsertManagedModel(new SaasBillingApplicationService.UpsertManagedModelCommand(
                        existing.map(m -> m.id()).orElse(null),
                        spec.modelId(),
                        spec.displayName(),
                        spec.vendor(),
                        spec.protocolType(),
                        spec.baseUrl(),
                        hasEnvKey ? spec.apiKey() : null,
                        spec.inputCostPerMtokMicros(),
                        spec.outputCostPerMtokMicros(),
                        spec.contextWindow(),
                        spec.supportsThinking(),
                        spec.supportsVision(),
                        true,
                        spec.sortOrder()
                ));
            }
            if (hasEnvKey && channelRepository != null && channelRepository.findByModelId(spec.modelId()).isEmpty()) {
                billingService.upsertChannel(new SaasBillingApplicationService.UpsertChannelCommand(
                        null,
                        spec.modelId(),
                        spec.displayName() + " Primary",
                        spec.vendor(),
                        spec.protocolType(),
                        spec.baseUrl(),
                        spec.modelId(),
                        spec.apiKey(),
                        100,
                        10,
                        "global",
                        0,
                        true
                ));
            }
        }
    }
}
