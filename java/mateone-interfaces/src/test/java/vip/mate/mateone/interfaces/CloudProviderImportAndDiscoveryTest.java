package vip.mate.mateone.interfaces;

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.MediaType;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import vip.mate.mateone.application.modelaccess.SaasBillingApplicationService;
import vip.mate.mateone.domain.identity.AccountRepository;
import vip.mate.mateone.domain.modelaccess.ModelUpstreamChannel;
import vip.mate.mateone.domain.modelaccess.ModelUpstreamChannelRepository;
import vip.mate.mateone.infrastructure.ai.HttpCloudLlmProxyAdapter;

import java.io.IOException;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
class CloudProviderImportAndDiscoveryTest {

    private static HttpServer mockUpstream;
    private static int upstreamPort;

    @Autowired
    private MockMvc mockMvc;

    @Autowired
    private ObjectMapper objectMapper;

    @Autowired
    private AccountRepository accountRepository;

    @Autowired
    private ModelUpstreamChannelRepository channelRepo;

    @Autowired
    private SaasBillingApplicationService billingService;

    @BeforeAll
    static void startMockUpstream() throws IOException {
        mockUpstream = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        upstreamPort = mockUpstream.getAddress().getPort();

        mockUpstream.createContext("/openai/v1/models", ex -> {
            String auth = ex.getRequestHeaders().getFirst("Authorization");
            if (auth == null || !auth.startsWith("Bearer ")) {
                writeResponse(ex, 401, "application/json", "{\"error\":\"missing bearer\"}");
                return;
            }
            writeResponse(ex, 200, "application/json", """
                    {
                      "data": [
                        { "id": "gpt-5.4", "owned_by": "openai", "context_length": 272000 },
                        { "id": "gpt-4.1-mini", "owned_by": "openai" },
                        { "id": "gpt-5.4", "owned_by": "openai" }
                      ]
                    }
                    """);
        });

        mockUpstream.createContext("/openai/v1/chat/completions", ex -> {
            String auth = ex.getRequestHeaders().getFirst("Authorization");
            if (auth == null || !auth.equals("Bearer test-key-alpha-1")) {
                writeResponse(ex, 401, "application/json", "{\"error\":\"bad key\"}");
                return;
            }
            writeResponse(ex, 200, "application/json", """
                    {
                      "id": "cmpl_probe",
                      "model": "gpt-5.4",
                      "choices": [{ "index": 0, "message": { "role": "assistant", "content": "OK" } }]
                    }
                    """);
        });

        mockUpstream.createContext("/anthropic/v1/models", ex -> {
            String apiKey = ex.getRequestHeaders().getFirst("x-api-key");
            String ver = ex.getRequestHeaders().getFirst("anthropic-version");
            if (apiKey == null || apiKey.isBlank() || !"2023-06-01".equals(ver)) {
                writeResponse(ex, 401, "application/json", "{\"error\":\"missing anthropic headers\"}");
                return;
            }
            writeResponse(ex, 200, "application/json", """
                    {
                      "data": [
                        { "id": "claude-sonnet-4-6", "display_name": "Claude Sonnet 4.6" }
                      ]
                    }
                    """);
        });

        mockUpstream.createContext("/anthropic/v1/messages", ex -> {
            String apiKey = ex.getRequestHeaders().getFirst("x-api-key");
            if (apiKey == null || apiKey.isBlank()) {
                writeResponse(ex, 401, "application/json", "{\"error\":\"missing x-api-key\"}");
                return;
            }
            writeResponse(ex, 200, "application/json", """
                    {
                      "id": "msg_probe",
                      "model": "claude-sonnet-4-6",
                      "content": [{ "type": "text", "text": "OK" }]
                    }
                    """);
        });

        mockUpstream.createContext("/glm/api/paas/v4/models", ex -> {
            writeResponse(ex, 200, "application/json", """
                    {
                      "data": [
                        { "id": "glm-4.7" },
                        { "id": "glm-4.5-flash" }
                      ]
                    }
                    """);
        });

        mockUpstream.start();
    }

    @AfterAll
    static void stopMockUpstream() {
        if (mockUpstream != null) {
            mockUpstream.stop(0);
        }
    }

    private static void writeResponse(HttpExchange ex, int status, String contentType, String body) throws IOException {
        byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
        ex.getResponseHeaders().set("Content-Type", contentType);
        ex.sendResponseHeaders(status, bytes.length);
        try (OutputStream os = ex.getResponseBody()) {
            os.write(bytes);
        }
    }

    private String getOrRegisterAdminToken() throws Exception {
        if (accountRepository.existsByUsername("platform_admin")) {
            var res = mockMvc.perform(post("/api/v1/auth/login")
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("{\"username\":\"platform_admin\",\"password\":\"AdminPassword!123\"}"))
                    .andExpect(status().isOk())
                    .andReturn();
            return objectMapper.readTree(res.getResponse().getContentAsString()).at("/data/accessToken").asText();
        }
        var res = mockMvc.perform(post("/api/v1/auth/register")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                { "username": "platform_admin", "email": "admin@mate.vip", "password": "AdminPassword!123", "displayName": "Admin" }
                                """))
                .andExpect(status().isOk())
                .andReturn();
        return objectMapper.readTree(res.getResponse().getContentAsString()).at("/data/accessToken").asText();
    }

    private String registerRegularUserToken() throws Exception {
        String u = "user_" + UUID.randomUUID().toString().substring(0, 8);
        var res = mockMvc.perform(post("/api/v1/auth/register")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                { "username": "%s", "email": "%s@mate.vip", "password": "Password!123", "displayName": "%s" }
                                """.formatted(u, u, u)))
                .andExpect(status().isOk())
                .andReturn();
        return objectMapper.readTree(res.getResponse().getContentAsString()).at("/data/accessToken").asText();
    }

    @Test
    void urlNormalizationStripsAccidentalEndpointSuffixes() {
        assertThat(HttpCloudLlmProxyAdapter.normalizeUpstreamBaseUrl("https://api.openai.com/v1/chat/completions/"))
                .isEqualTo("https://api.openai.com/v1");
        assertThat(HttpCloudLlmProxyAdapter.normalizeUpstreamBaseUrl("https://open.bigmodel.cn/api/paas/v4/chat/completions"))
                .isEqualTo("https://open.bigmodel.cn/api/paas/v4");
        assertThat(HttpCloudLlmProxyAdapter.normalizeUpstreamBaseUrl("https://api.openai.com/v1/responses"))
                .isEqualTo("https://api.openai.com/v1");
        assertThat(HttpCloudLlmProxyAdapter.normalizeUpstreamBaseUrl("https://api.anthropic.com/v1/messages"))
                .isEqualTo("https://api.anthropic.com/v1");
        assertThat(SaasBillingApplicationService.normalizeUpstreamBaseUrl("https://ark.cn-beijing.volces.com/api/coding/v3/chat/completions"))
                .isEqualTo("https://ark.cn-beijing.volces.com/api/coding/v3");
    }

    @Test
    void discoverModelsSupportsOpenAiAnthropicAndGlmVersionedPaths() throws Exception {
        String adminToken = getOrRegisterAdminToken();
        String base = "http://127.0.0.1:" + upstreamPort;

        // OpenAI with accidental /chat/completions suffix + duplicate model dedup
        mockMvc.perform(post("/api/v1/billing/managed-models/discover")
                        .header("Authorization", "Bearer " + adminToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "protocolType": "openai-chat",
                                  "upstreamBaseUrl": "%s/openai/v1/chat/completions",
                                  "apiKey": "test-key-alpha-1"
                                }
                                """.formatted(base)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.success").value(true))
                .andExpect(jsonPath("$.data.normalizedBaseUrl").value(base + "/openai/v1"))
                .andExpect(jsonPath("$.data.models.length()").value(2))
                .andExpect(jsonPath("$.data.models[0].modelId").value("gpt-5.4"))
                .andExpect(jsonPath("$.data.models[0].vendor").value("openai"))
                .andExpect(jsonPath("$.data.models[0].supportsThinking").value(true))
                .andExpect(jsonPath("$.data.models[0].supportsVision").value(true));

        // Anthropic headers + display_name
        mockMvc.perform(post("/api/v1/billing/managed-models/discover")
                        .header("Authorization", "Bearer " + adminToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "protocolType": "anthropic",
                                  "upstreamBaseUrl": "%s/anthropic/v1/messages",
                                  "apiKey": "test-anthropic-key"
                                }
                                """.formatted(base)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.success").value(true))
                .andExpect(jsonPath("$.data.models.length()").value(1))
                .andExpect(jsonPath("$.data.models[0].modelId").value("claude-sonnet-4-6"))
                .andExpect(jsonPath("$.data.models[0].displayName").value("Claude Sonnet 4.6"))
                .andExpect(jsonPath("$.data.models[0].vendor").value("anthropic"));

        // GLM /api/paas/v4 versioned base URL without extra /v1
        mockMvc.perform(post("/api/v1/billing/managed-models/discover")
                        .header("Authorization", "Bearer " + adminToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "protocolType": "openai-chat",
                                  "upstreamBaseUrl": "%s/glm/api/paas/v4/chat/completions",
                                  "apiKey": "test-glm-key"
                                }
                                """.formatted(base)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.success").value(true))
                .andExpect(jsonPath("$.data.normalizedBaseUrl").value(base + "/glm/api/paas/v4"))
                .andExpect(jsonPath("$.data.models.length()").value(2))
                .andExpect(jsonPath("$.data.models[0].vendor").value("zhipu"));
    }

    @Test
    void testManagedModelWorksForUnsavedAndSavedCredentials() throws Exception {
        String adminToken = getOrRegisterAdminToken();
        String base = "http://127.0.0.1:" + upstreamPort;

        // 1. Test unsaved credentials directly
        mockMvc.perform(post("/api/v1/billing/managed-models/test")
                        .header("Authorization", "Bearer " + adminToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "protocolType": "openai-chat",
                                  "upstreamBaseUrl": "%s/openai/v1/chat/completions",
                                  "apiKey": "test-key-alpha-1",
                                  "upstreamModelId": "gpt-5.4"
                                }
                                """.formatted(base)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.ok").value(true))
                .andExpect(jsonPath("$.data.httpStatus").value(200))
                .andExpect(jsonPath("$.data.resolvedModel").value("gpt-5.4"))
                .andExpect(jsonPath("$.data.replyPreview").value("OK"));

        // 2. Save a managed model with encrypted key, then test by modelId only
        String alias = "probe-saved-" + UUID.randomUUID().toString().substring(0, 6);
        mockMvc.perform(post("/api/v1/billing/managed-models")
                        .header("Authorization", "Bearer " + adminToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "modelId": "%s",
                                  "displayName": "Probe Saved",
                                  "vendor": "openai",
                                  "protocolType": "openai-chat",
                                  "upstreamBaseUrl": "%s/openai/v1",
                                  "apiKey": "test-key-alpha-1",
                                  "inputCostPerMtokMicros": 1000000,
                                  "outputCostPerMtokMicros": 2000000,
                                  "contextWindow": 128000,
                                  "supportsThinking": false,
                                  "supportsVision": true,
                                  "enabled": true,
                                  "sortOrder": 100
                                }
                                """.formatted(alias, base)))
                .andExpect(status().isOk());

        mockMvc.perform(post("/api/v1/billing/managed-models/test")
                        .header("Authorization", "Bearer " + adminToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                { "modelId": "%s" }
                                """.formatted(alias)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.ok").value(true))
                .andExpect(jsonPath("$.data.httpStatus").value(200));

        // 3. Test Anthropic protocol
        mockMvc.perform(post("/api/v1/billing/managed-models/test")
                        .header("Authorization", "Bearer " + adminToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "protocolType": "anthropic",
                                  "upstreamBaseUrl": "%s/anthropic",
                                  "apiKey": "test-anthropic-key",
                                  "upstreamModelId": "claude-sonnet-4-6"
                                }
                                """.formatted(base)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.ok").value(true))
                .andExpect(jsonPath("$.data.resolvedModel").value("claude-sonnet-4-6"));
    }

    @Test
    void batchImportCreatesMultiKeyFailoverChannelsAndIsIdempotent() throws Exception {
        String adminToken = getOrRegisterAdminToken();
        String base = "http://127.0.0.1:" + upstreamPort;
        String suffix = UUID.randomUUID().toString().substring(0, 6);
        String aliasFast = "glm-fast-" + suffix;
        String aliasPro = "glm-pro-" + suffix;

        String payload = """
                {
                  "providerName": "Zhipu GLM",
                  "vendor": "zhipu",
                  "protocolType": "openai-chat",
                  "upstreamBaseUrl": "%s/glm/api/paas/v4/chat/completions",
                  "apiKeys": ["test-key-alpha-1", "test-key-beta-2", "test-key-alpha-1"],
                  "channelPrefix": "GLM-Pool-%s",
                  "priority": 10,
                  "weight": 100,
                  "region": "cn",
                  "rpmLimit": 60,
                  "createChannels": true,
                  "models": [
                    {
                      "modelId": "%s",
                      "upstreamModelId": "glm-4.5-flash",
                      "displayName": "GLM Fast",
                      "inputCostPerMtokMicros": 100000,
                      "outputCostPerMtokMicros": 400000,
                      "contextWindow": 128000,
                      "supportsThinking": false,
                      "supportsVision": false,
                      "enabled": true
                    },
                    {
                      "modelId": "%s",
                      "upstreamModelId": "glm-4.7",
                      "displayName": "GLM Pro",
                      "inputCostPerMtokMicros": 800000,
                      "outputCostPerMtokMicros": 2400000,
                      "contextWindow": 128000,
                      "supportsThinking": true,
                      "supportsVision": true,
                      "enabled": true
                    }
                  ]
                }
                """.formatted(base, suffix, aliasFast, aliasPro);

        // First import: 2 models * 2 deduplicated keys = 4 new channels
        mockMvc.perform(post("/api/v1/billing/managed-models/batch-import")
                        .header("Authorization", "Bearer " + adminToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(payload))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.importedModels").value(2))
                .andExpect(jsonPath("$.data.createdChannels").value(4))
                .andExpect(jsonPath("$.data.updatedChannels").value(0))
                .andExpect(jsonPath("$.data.normalizedBaseUrl").value(base + "/glm/api/paas/v4"));

        List<ModelUpstreamChannel> fastChannels = channelRepo.findByModelId(aliasFast);
        assertThat(fastChannels).hasSize(2);
        assertThat(fastChannels).allMatch(c -> "glm-4.5-flash".equals(c.upstreamModelId()));

        // Re-import: updates existing 4 channels instead of duplicating
        mockMvc.perform(post("/api/v1/billing/managed-models/batch-import")
                        .header("Authorization", "Bearer " + adminToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(payload))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.importedModels").value(2))
                .andExpect(jsonPath("$.data.createdChannels").value(0))
                .andExpect(jsonPath("$.data.updatedChannels").value(4));

        assertThat(channelRepo.findByModelId(aliasFast)).hasSize(2);
    }

    @Test
    void newCloudEndpointsRequirePlatformAdmin() throws Exception {
        getOrRegisterAdminToken();
        String userToken = registerRegularUserToken();
        String base = "http://127.0.0.1:" + upstreamPort;

        mockMvc.perform(post("/api/v1/billing/managed-models/discover")
                        .header("Authorization", "Bearer " + userToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"protocolType":"openai-chat","upstreamBaseUrl":"%s/openai/v1"}
                                """.formatted(base)))
                .andExpect(status().isForbidden());

        mockMvc.perform(post("/api/v1/billing/managed-models/test")
                        .header("Authorization", "Bearer " + userToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"protocolType":"openai-chat","upstreamBaseUrl":"%s/openai/v1","upstreamModelId":"gpt-5.4"}
                                """.formatted(base)))
                .andExpect(status().isForbidden());

        mockMvc.perform(post("/api/v1/billing/managed-models/batch-import")
                        .header("Authorization", "Bearer " + userToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"upstreamBaseUrl":"%s/openai/v1","models":[{"modelId":"gpt-5.4"}]}
                                """.formatted(base)))
                .andExpect(status().isForbidden());
    }

    @Test
    void listManagedModelsOnlyConfiguredFiltersUnconfiguredAndIncludesChannelBacked() throws Exception {
        String adminToken = getOrRegisterAdminToken();
        String suffix = UUID.randomUUID().toString().substring(0, 6);
        String directId = "cfg-direct-" + suffix;
        String channelOnlyId = "cfg-chan-" + suffix;
        String localId = "cfg-local-" + suffix;
        String unconfiguredId = "cfg-empty-" + suffix;

        // 1. Direct API key
        mockMvc.perform(post("/api/v1/billing/managed-models")
                        .header("Authorization", "Bearer " + adminToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "modelId": "%s",
                                  "displayName": "Direct Model",
                                  "vendor": "deepseek",
                                  "protocolType": "openai-chat",
                                  "upstreamBaseUrl": "https://api.deepseek.com/v1",
                                  "apiKey": "test-direct-key",
                                  "enabled": true,
                                  "sortOrder": 100
                                }
                                """.formatted(directId)))
                .andExpect(status().isOk());

        // 2. Empty direct key, configured via enabled upstream channel
        mockMvc.perform(post("/api/v1/billing/managed-models")
                        .header("Authorization", "Bearer " + adminToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "modelId": "%s",
                                  "displayName": "Channel Backed",
                                  "vendor": "zhipu",
                                  "protocolType": "openai-chat",
                                  "upstreamBaseUrl": "https://open.bigmodel.cn/api/paas/v4",
                                  "enabled": true,
                                  "sortOrder": 100
                                }
                                """.formatted(channelOnlyId)))
                .andExpect(status().isOk());
        mockMvc.perform(post("/api/v1/billing/channels")
                        .header("Authorization", "Bearer " + adminToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "modelId": "%s",
                                  "channelName": "Primary Channel",
                                  "vendor": "zhipu",
                                  "protocolType": "openai-chat",
                                  "upstreamBaseUrl": "https://open.bigmodel.cn/api/paas/v4",
                                  "apiKey": "test-channel-key",
                                  "enabled": true
                                }
                                """.formatted(channelOnlyId)))
                .andExpect(status().isOk());

        // 3. Keyless local Magpie/Ollama endpoint
        mockMvc.perform(post("/api/v1/billing/managed-models")
                        .header("Authorization", "Bearer " + adminToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "modelId": "%s",
                                  "displayName": "Local Magpie",
                                  "vendor": "magpie",
                                  "protocolType": "openai-chat",
                                  "upstreamBaseUrl": "http://host.docker.internal:3425/v1",
                                  "enabled": true,
                                  "sortOrder": 100
                                }
                                """.formatted(localId)))
                .andExpect(status().isOk());

        // 4. Completely unconfigured remote model
        mockMvc.perform(post("/api/v1/billing/managed-models")
                        .header("Authorization", "Bearer " + adminToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "modelId": "%s",
                                  "displayName": "Unconfigured Remote",
                                  "vendor": "openai",
                                  "protocolType": "openai-responses",
                                  "upstreamBaseUrl": "https://api.openai.com/v1",
                                  "enabled": true,
                                  "sortOrder": 1
                                }
                                """.formatted(unconfiguredId)))
                .andExpect(status().isOk());

        String filteredBody = mockMvc.perform(get("/api/v1/billing/managed-models?onlyConfigured=true")
                        .header("Authorization", "Bearer " + adminToken))
                .andExpect(status().isOk())
                .andReturn()
                .getResponse()
                .getContentAsString();

        assertThat(filteredBody).contains(directId);
        assertThat(filteredBody).contains(channelOnlyId);
        assertThat(filteredBody).contains(localId);
        assertThat(filteredBody).doesNotContain(unconfiguredId);

        JsonNode data = objectMapper.readTree(filteredBody).path("data");
        boolean foundChannelConfigured = false;
        for (JsonNode item : data) {
            assertThat(item.path("configured").asBoolean()).isTrue();
            if (channelOnlyId.equals(item.path("modelId").asText())) {
                foundChannelConfigured = true;
            }
        }
        assertThat(foundChannelConfigured).isTrue();
    }

    @Test
    void resolveManagedModelForInvocationHonorsUpstreamChannelsAliasesAndKeylessLocal() throws Exception {
        String adminToken = getOrRegisterAdminToken();
        String suffix = UUID.randomUUID().toString().substring(0, 6);
        String aliasId = "alias-glm-" + suffix;
        String localId = "local-magpie-" + suffix;

        // 1. Model with blank direct key backed by enabled channel with alias upstreamModelId
        mockMvc.perform(post("/api/v1/billing/managed-models")
                        .header("Authorization", "Bearer " + adminToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "modelId": "%s",
                                  "displayName": "Alias GLM",
                                  "vendor": "zhipu",
                                  "protocolType": "openai-chat",
                                  "upstreamBaseUrl": "https://open.bigmodel.cn/api/paas/v4",
                                  "enabled": true,
                                  "sortOrder": 100
                                }
                                """.formatted(aliasId)))
                .andExpect(status().isOk());
        mockMvc.perform(post("/api/v1/billing/channels")
                        .header("Authorization", "Bearer " + adminToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "modelId": "%s",
                                  "channelName": "GLM Coding Primary",
                                  "vendor": "zhipu",
                                  "protocolType": "openai-chat",
                                  "upstreamBaseUrl": "https://open.bigmodel.cn/api/coding/paas/v4",
                                  "upstreamModelId": "glm-4.7",
                                  "apiKey": "test-channel-alias-key",
                                  "priority": 10,
                                  "weight": 100,
                                  "enabled": true
                                }
                                """.formatted(aliasId)))
                .andExpect(status().isOk());

        var resolvedAlias = billingService.resolveManagedModelForInvocation(aliasId);
        assertThat(resolvedAlias.configured()).isTrue();
        assertThat(resolvedAlias.modelId()).isEqualTo(aliasId);
        assertThat(resolvedAlias.upstreamModelId()).isEqualTo("glm-4.7");
        assertThat(resolvedAlias.baseUrl()).isEqualTo("https://open.bigmodel.cn/api/coding/paas/v4");
        assertThat(resolvedAlias.apiKey()).isEqualTo("test-channel-alias-key");

        // 2. Keyless local Magpie endpoint resolves configured=true
        mockMvc.perform(post("/api/v1/billing/managed-models")
                        .header("Authorization", "Bearer " + adminToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "modelId": "%s",
                                  "displayName": "Local Magpie",
                                  "vendor": "magpie",
                                  "protocolType": "openai-chat",
                                  "upstreamBaseUrl": "http://host.docker.internal:3425/v1",
                                  "enabled": true,
                                  "sortOrder": 100
                                }
                                """.formatted(localId)))
                .andExpect(status().isOk());
        var resolvedLocal = billingService.resolveManagedModelForInvocation(localId);
        assertThat(resolvedLocal.configured()).isTrue();
        assertThat(resolvedLocal.upstreamModelId()).isEqualTo(localId);
    }

    @Test
    void listManagedModelsForAccountAppliesPolicyDiscountAndAllowedFilter() throws Exception {
        String adminToken = getOrRegisterAdminToken();
        String suffix = UUID.randomUUID().toString().substring(0, 6);
        String discountedId = "pol-disc-" + suffix;
        String blockedId = "pol-block-" + suffix;

        for (String id : List.of(discountedId, blockedId)) {
            mockMvc.perform(post("/api/v1/billing/managed-models")
                            .header("Authorization", "Bearer " + adminToken)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("""
                                    {
                                      "modelId": "%s",
                                      "displayName": "%s",
                                      "vendor": "deepseek",
                                      "protocolType": "openai-chat",
                                      "upstreamBaseUrl": "https://api.deepseek.com/v1",
                                      "apiKey": "test-policy-key",
                                      "enabled": true,
                                      "sortOrder": 100
                                    }
                                    """.formatted(id, id)))
                    .andExpect(status().isOk());
        }

        // 25% discount policy for discountedId
        mockMvc.perform(post("/api/v1/billing/distribution-policies")
                        .header("Authorization", "Bearer " + adminToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "tenantId": "*",
                                  "planTier": "*",
                                  "modelId": "%s",
                                  "allowed": true,
                                  "priceMultiplierBps": 7500
                                }
                                """.formatted(discountedId)))
                .andExpect(status().isOk());

        // Block policy for blockedId
        mockMvc.perform(post("/api/v1/billing/distribution-policies")
                        .header("Authorization", "Bearer " + adminToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "tenantId": "*",
                                  "planTier": "*",
                                  "modelId": "%s",
                                  "allowed": false
                                }
                                """.formatted(blockedId)))
                .andExpect(status().isOk());

        String body = mockMvc.perform(get("/api/v1/billing/managed-models?onlyConfigured=true")
                        .header("Authorization", "Bearer " + adminToken))
                .andExpect(status().isOk())
                .andReturn()
                .getResponse()
                .getContentAsString();

        assertThat(body).contains(discountedId);
        assertThat(body).doesNotContain(blockedId);

        JsonNode data = objectMapper.readTree(body).path("data");
        boolean verifiedDiscount = false;
        for (JsonNode item : data) {
            if (discountedId.equals(item.path("modelId").asText())) {
                assertThat(item.path("priceMultiplierBps").asInt()).isEqualTo(7500);
                verifiedDiscount = true;
            }
        }
        assertThat(verifiedDiscount).isTrue();
    }
}
