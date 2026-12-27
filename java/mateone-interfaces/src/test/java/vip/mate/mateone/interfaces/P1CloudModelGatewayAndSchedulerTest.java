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
import vip.mate.mateone.domain.modelaccess.ModelUpstreamChannelRepository;

import java.io.IOException;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.atomic.AtomicInteger;

import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
class P1CloudModelGatewayAndSchedulerTest {

    private static HttpServer mockUpstream;
    private static int upstreamPort;
    private static final AtomicInteger primaryHits = new AtomicInteger();
    private static final AtomicInteger backupHits = new AtomicInteger();
    private static final AtomicInteger fallbackModelHits = new AtomicInteger();
    private static final AtomicInteger anthropicHits = new AtomicInteger();
    private static final AtomicInteger responsesHits = new AtomicInteger();
    private static final CopyOnWriteArrayList<String> capturedBodies = new CopyOnWriteArrayList<>();

    @Autowired
    private MockMvc mockMvc;

    @Autowired
    private ObjectMapper objectMapper;

    @Autowired
    private AccountRepository accountRepository;

    @Autowired
    private SaasBillingApplicationService billingService;

    @Autowired
    private ModelUpstreamChannelRepository channelRepo;

    @BeforeAll
    static void startMockUpstream() throws IOException {
        mockUpstream = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        upstreamPort = mockUpstream.getAddress().getPort();

        mockUpstream.createContext("/primary/v1/chat/completions", ex -> {
            primaryHits.incrementAndGet();
            writeResponse(ex, 429, "application/json", "{\"error\":{\"message\":\"rate limited\"}}");
        });

        mockUpstream.createContext("/always-fail/v1/chat/completions", ex -> {
            writeResponse(ex, 503, "application/json", "{\"error\":{\"message\":\"down\"}}");
        });

        mockUpstream.createContext("/backup/v1/chat/completions", ex -> {
            backupHits.incrementAndGet();
            String body = new String(ex.getRequestBody().readAllBytes(), StandardCharsets.UTF_8);
            capturedBodies.add(body);
            if (body.contains("\"stream\":true") || body.contains("\"stream\": true")) {
                String sse = ""
                        + "data: {\"id\":\"cmpl_1\",\"choices\":[{\"delta\":{\"content\":\"Hello \"}}]}\n\n"
                        + "data: {\"id\":\"cmpl_1\",\"choices\":[{\"delta\":{\"content\":\"Gateway\"}}],\"usage\":{\"prompt_tokens\":1000,\"completion_tokens\":500}}\n\n"
                        + "data: [DONE]\n\n";
                writeResponse(ex, 200, "text/event-stream", sse);
                return;
            }
            String resp = "{\"id\":\"cmpl_ok\",\"object\":\"chat.completion\",\"choices\":[{\"index\":0,\"message\":{\"role\":\"assistant\",\"content\":\"backup-ok\"},\"finish_reason\":\"stop\"}],\"usage\":{\"prompt_tokens\":100000,\"completion_tokens\":50000}}";
            writeResponse(ex, 200, "application/json", resp);
        });

        mockUpstream.createContext("/fallback-model/v1/chat/completions", ex -> {
            fallbackModelHits.incrementAndGet();
            String resp = "{\"id\":\"cmpl_fb\",\"object\":\"chat.completion\",\"choices\":[{\"index\":0,\"message\":{\"role\":\"assistant\",\"content\":\"fallback-model-ok\"},\"finish_reason\":\"stop\"}],\"usage\":{\"prompt_tokens\":1000,\"completion_tokens\":1000}}";
            writeResponse(ex, 200, "application/json", resp);
        });

        mockUpstream.createContext("/responses/v1/responses", ex -> {
            responsesHits.incrementAndGet();
            String resp = "{\"id\":\"resp_1\",\"output_text\":\"responses-ok\",\"usage\":{\"input_tokens\":500,\"output_tokens\":200}}";
            writeResponse(ex, 200, "application/json", resp);
        });

        mockUpstream.createContext("/anthropic/v1/messages", ex -> {
            anthropicHits.incrementAndGet();
            String resp = "{\"id\":\"msg_1\",\"content\":[{\"type\":\"text\",\"text\":\"anthropic-ok\"}],\"usage\":{\"input_tokens\":400,\"output_tokens\":300}}";
            writeResponse(ex, 200, "application/json", resp);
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

    private record AuthSession(String accountId, String accessToken) {
    }

    private AuthSession registerUser(String prefix) throws Exception {
        String u = prefix + "_" + UUID.randomUUID().toString().substring(0, 8);
        var res = mockMvc.perform(post("/api/v1/auth/register")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                { "username": "%s", "email": "%s@mate.vip", "password": "Password!123", "displayName": "%s" }
                                """.formatted(u, u, u)))
                .andExpect(status().isOk())
                .andReturn();
        JsonNode json = objectMapper.readTree(res.getResponse().getContentAsString());
        return new AuthSession(json.at("/data/profile/id").asText(), json.at("/data/accessToken").asText());
    }

    private AuthSession getOrRegisterAdmin() throws Exception {
        if (accountRepository.existsByUsername("platform_admin")) {
            var res = mockMvc.perform(post("/api/v1/auth/login")
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("{\"username\":\"platform_admin\",\"password\":\"AdminPassword!123\"}"))
                    .andExpect(status().isOk())
                    .andReturn();
            JsonNode json = objectMapper.readTree(res.getResponse().getContentAsString());
            return new AuthSession(json.at("/data/profile/id").asText(), json.at("/data/accessToken").asText());
        }
        var res = mockMvc.perform(post("/api/v1/auth/register")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"username\":\"platform_admin\",\"email\":\"platform_admin@mate.vip\",\"password\":\"AdminPassword!123\",\"displayName\":\"Admin\"}"))
                .andExpect(status().isOk())
                .andReturn();
        JsonNode json = objectMapper.readTree(res.getResponse().getContentAsString());
        return new AuthSession(json.at("/data/profile/id").asText(), json.at("/data/accessToken").asText());
    }

    @Test
    void gatewayFailoverCooldownStreamResponsesAnthropicAndToolPassthrough() throws Exception {
        AuthSession admin = getOrRegisterAdmin();
        AuthSession user = registerUser("p1_gw");

        // Regular user is forbidden from managing channels / distribution policies
        mockMvc.perform(post("/api/v1/billing/channels")
                        .header("Authorization", "Bearer " + user.accessToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"modelId\":\"m\",\"channelName\":\"c\",\"upstreamBaseUrl\":\"http://127.0.0.1\"}"))
                .andExpect(status().isForbidden());

        String suffix = UUID.randomUUID().toString().substring(0, 6);
        String chatModel = "p1-chat-" + suffix;
        String respModel = "p1-resp-" + suffix;
        String antModel = "p1-ant-" + suffix;
        String base = "http://127.0.0.1:" + upstreamPort;

        // Seed 3 managed models (input=1_000_000, output=2_000_000 micros/Mtok)
        for (String[] spec : List.of(
                new String[]{chatModel, "openai-chat", base + "/backup/v1"},
                new String[]{respModel, "openai-responses", base + "/responses/v1"},
                new String[]{antModel, "anthropic", base + "/anthropic"}
        )) {
            mockMvc.perform(post("/api/v1/billing/managed-models")
                            .header("Authorization", "Bearer " + admin.accessToken())
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("""
                                    {
                                      "modelId": "%s",
                                      "displayName": "%s",
                                      "vendor": "openai",
                                      "protocolType": "%s",
                                      "upstreamBaseUrl": "%s",
                                      "apiKey": "dummy-upstream-key",
                                      "inputCostPerMtokMicros": 1000000,
                                      "outputCostPerMtokMicros": 2000000,
                                      "contextWindow": 128000,
                                      "supportsThinking": true,
                                      "supportsVision": true,
                                      "enabled": true,
                                      "sortOrder": 50
                                    }
                                    """.formatted(spec[0], spec[0], spec[1], spec[2])))
                    .andExpect(status().isOk());
        }

        // Primary channel (priority 10 -> 429), Backup channel (priority 20 -> 200)
        var ch1Res = mockMvc.perform(post("/api/v1/billing/channels")
                        .header("Authorization", "Bearer " + admin.accessToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "modelId": "%s",
                                  "channelName": "Primary-429",
                                  "protocolType": "openai-chat",
                                  "upstreamBaseUrl": "%s/primary/v1",
                                  "apiKey": "pk-test-primary",
                                  "priority": 10,
                                  "weight": 100
                                }
                                """.formatted(chatModel, base)))
                .andExpect(status().isOk())
                .andReturn();
        String ch1Id = objectMapper.readTree(ch1Res.getResponse().getContentAsString()).at("/data/id").asText();

        mockMvc.perform(post("/api/v1/billing/channels")
                        .header("Authorization", "Bearer " + admin.accessToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "modelId": "%s",
                                  "channelName": "Backup-OK",
                                  "protocolType": "openai-chat",
                                  "upstreamBaseUrl": "%s/backup/v1",
                                  "apiKey": "pk-test-backup",
                                  "priority": 20,
                                  "weight": 100
                                }
                                """.formatted(chatModel, base)))
                .andExpect(status().isOk());

        // Issue tenant API key with models:* scope and verify /v1/models & /v1/chat/completions
        var tenantRes = mockMvc.perform(post("/api/v1/tenants")
                        .header("Authorization", "Bearer " + user.accessToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"slug\":\"gw-" + suffix + "\",\"name\":\"GW Tenant\",\"plan\":\"team\"}"))
                .andExpect(status().isOk())
                .andReturn();
        String tenantId = objectMapper.readTree(tenantRes.getResponse().getContentAsString()).at("/data/id").asText();

        var modelsKeyRes = mockMvc.perform(post("/api/v1/tenants/" + tenantId + "/api-keys")
                        .header("Authorization", "Bearer " + user.accessToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"name\":\"GW Key\",\"scopesJson\":\"[\\\"models:*\\\"]\",\"expiresInDays\":7}"))
                .andExpect(status().isOk())
                .andReturn();
        String modelsKey = objectMapper.readTree(modelsKeyRes.getResponse().getContentAsString())
                .at("/data/plaintextToken").asText();

        var readOnlyKeyRes = mockMvc.perform(post("/api/v1/tenants/" + tenantId + "/api-keys")
                        .header("Authorization", "Bearer " + user.accessToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"name\":\"Sessions Key\",\"scopesJson\":\"[\\\"sessions:read\\\"]\",\"expiresInDays\":7}"))
                .andExpect(status().isOk())
                .andReturn();
        String wrongScopeKey = objectMapper.readTree(readOnlyKeyRes.getResponse().getContentAsString())
                .at("/data/plaintextToken").asText();

        mockMvc.perform(get("/v1/models").header("Authorization", "Bearer " + modelsKey))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.object").value("list"))
                .andExpect(jsonPath("$.data[?(@.id=='" + chatModel + "')]").exists());

        mockMvc.perform(post("/v1/chat/completions")
                        .header("Authorization", "Bearer " + wrongScopeKey)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"model\":\"" + chatModel + "\",\"messages\":[{\"role\":\"user\",\"content\":\"hi\"}]}"))
                .andExpect(status().isForbidden());

        primaryHits.set(0);
        backupHits.set(0);
        capturedBodies.clear();

        // First call tries Primary (429), fails over to Backup (200), passes tools/system unchanged
        String reqWithTools = """
                {
                  "model": "%s",
                  "messages": [{"role":"system","content":"be brief"},{"role":"user","content":"ping"}],
                  "tools": [{"type":"function","function":{"name":"get_weather","parameters":{"type":"object"}}}]
                }
                """.formatted(chatModel);
        mockMvc.perform(post("/v1/chat/completions")
                        .header("Authorization", "Bearer " + modelsKey)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(reqWithTools))
                .andExpect(status().isOk())
                .andExpect(header().string("X-MateOne-Channel", "Backup-OK"))
                .andExpect(header().string("X-MateOne-Cost-Usd-Micros", "200000"))
                .andExpect(jsonPath("$.choices[0].message.content").value("backup-ok"));

        assertEquals(1, primaryHits.get());
        assertEquals(1, backupHits.get());
        assertThat(capturedBodies.get(0)).contains("\"get_weather\"").contains("\"be brief\"");
        assertThat(channelRepo.findById(ch1Id).orElseThrow().cooldownUntil()).isGreaterThan(System.currentTimeMillis());

        // Second call skips cooling-down Primary directly
        mockMvc.perform(post("/v1/chat/completions")
                        .header("Authorization", "Bearer " + modelsKey)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"model\":\"" + chatModel + "\",\"messages\":[{\"role\":\"user\",\"content\":\"ping2\"}]}"))
                .andExpect(status().isOk())
                .andExpect(header().string("X-MateOne-Channel", "Backup-OK"));
        assertEquals(1, primaryHits.get());
        assertEquals(2, backupHits.get());

        // Streaming SSE passthrough
        var streamRes = mockMvc.perform(post("/v1/chat/completions")
                        .header("Authorization", "Bearer " + modelsKey)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"model\":\"" + chatModel + "\",\"stream\":true,\"messages\":[{\"role\":\"user\",\"content\":\"stream\"}]}"))
                .andExpect(status().isOk())
                .andReturn();
        assertThat(streamRes.getResponse().getContentAsString()).contains("Hello ").contains("Gateway").contains("[DONE]");

        // OpenAI Responses & Anthropic Messages native passthrough
        responsesHits.set(0);
        mockMvc.perform(post("/v1/responses")
                        .header("Authorization", "Bearer " + modelsKey)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"model\":\"" + respModel + "\",\"input\":\"hello\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.output_text").value("responses-ok"));
        assertEquals(1, responsesHits.get());

        anthropicHits.set(0);
        mockMvc.perform(post("/v1/messages")
                        .header("Authorization", "Bearer " + modelsKey)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"model\":\"" + antModel + "\",\"max_tokens\":100,\"messages\":[{\"role\":\"user\",\"content\":\"hello\"}]}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.content[0].text").value("anthropic-ok"));
        assertEquals(1, anthropicHits.get());
    }

    @Test
    void distributionPolicyCrossModelFallbackDlpAndBootstrapEtag() throws Exception {
        AuthSession admin = getOrRegisterAdmin();
        AuthSession owner = registerUser("p1_pol");
        String suffix = UUID.randomUUID().toString().substring(0, 6);
        String base = "http://127.0.0.1:" + upstreamPort;

        var tenantRes = mockMvc.perform(post("/api/v1/tenants")
                        .header("Authorization", "Bearer " + owner.accessToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"slug\":\"pol-" + suffix + "\",\"name\":\"Policy Corp\",\"plan\":\"enterprise\"}"))
                .andExpect(status().isOk())
                .andReturn();
        String tenantId = objectMapper.readTree(tenantRes.getResponse().getContentAsString()).at("/data/id").asText();

        String modelA = "p1-model-a-" + suffix;
        String modelB = "p1-model-b-" + suffix;
        String blockedModel = "p1-blocked-" + suffix;
        for (String[] spec : List.of(
                new String[]{modelA, base + "/always-fail/v1"},
                new String[]{modelB, base + "/fallback-model/v1"},
                new String[]{blockedModel, base + "/backup/v1"}
        )) {
            mockMvc.perform(post("/api/v1/billing/managed-models")
                            .header("Authorization", "Bearer " + admin.accessToken())
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("""
                                    {
                                      "modelId": "%s",
                                      "displayName": "%s",
                                      "vendor": "openai",
                                      "protocolType": "openai-chat",
                                      "upstreamBaseUrl": "%s",
                                      "apiKey": "dummy-key",
                                      "inputCostPerMtokMicros": 1000000,
                                      "outputCostPerMtokMicros": 1000000,
                                      "contextWindow": 128000,
                                      "supportsThinking": false,
                                      "supportsVision": false,
                                      "enabled": true,
                                      "sortOrder": 60
                                    }
                                    """.formatted(spec[0], spec[0], spec[1])))
                    .andExpect(status().isOk());
        }

        // Tenant policy: block blockedModel; give modelA fallbackModelId=modelB, rpmLimit=2, 1.5x multiplier on modelB
        mockMvc.perform(post("/api/v1/billing/distribution-policies")
                        .header("Authorization", "Bearer " + admin.accessToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "tenantId": "%s",
                                  "planTier": "*",
                                  "modelId": "%s",
                                  "allowed": false
                                }
                                """.formatted(tenantId, blockedModel)))
                .andExpect(status().isOk());

        mockMvc.perform(post("/api/v1/billing/distribution-policies")
                        .header("Authorization", "Bearer " + admin.accessToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "tenantId": "%s",
                                  "planTier": "*",
                                  "modelId": "%s",
                                  "allowed": true,
                                  "rpmLimit": 2,
                                  "fallbackModelId": "%s"
                                }
                                """.formatted(tenantId, modelA, modelB)))
                .andExpect(status().isOk());

        mockMvc.perform(post("/api/v1/billing/distribution-policies")
                        .header("Authorization", "Bearer " + admin.accessToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "tenantId": "%s",
                                  "planTier": "*",
                                  "modelId": "%s",
                                  "allowed": true,
                                  "priceMultiplierBps": 15000
                                }
                                """.formatted(tenantId, modelB)))
                .andExpect(status().isOk());

        // Bootstrap returns ETag, If-None-Match returns 304
        var bootRes = mockMvc.perform(get("/api/v1/client/bootstrap")
                        .header("Authorization", "Bearer " + owner.accessToken())
                        .header("X-Tenant-Id", tenantId))
                .andExpect(status().isOk())
                .andExpect(header().exists("ETag"))
                .andReturn();
        String etag1 = bootRes.getResponse().getHeader("ETag");

        mockMvc.perform(get("/api/v1/client/bootstrap")
                        .header("Authorization", "Bearer " + owner.accessToken())
                        .header("X-Tenant-Id", tenantId)
                        .header("If-None-Match", etag1))
                .andExpect(status().isNotModified());

        // Blocked model hidden from /v1/models and returns 403 on call
        mockMvc.perform(get("/v1/models")
                        .header("Authorization", "Bearer " + owner.accessToken())
                        .header("X-Tenant-Id", tenantId))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data[?(@.id=='" + blockedModel + "')]").doesNotExist());

        mockMvc.perform(post("/v1/chat/completions")
                        .header("Authorization", "Bearer " + owner.accessToken())
                        .header("X-Tenant-Id", tenantId)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"model\":\"" + blockedModel + "\",\"messages\":[{\"role\":\"user\",\"content\":\"hi\"}]}"))
                .andExpect(status().isForbidden());

        // Cross-model fallback A -> B with 1.5x pricing (2000 tokens @ $1/M * 1.5 = 3000 micros)
        fallbackModelHits.set(0);
        mockMvc.perform(post("/v1/chat/completions")
                        .header("Authorization", "Bearer " + owner.accessToken())
                        .header("X-Tenant-Id", tenantId)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"model\":\"" + modelA + "\",\"messages\":[{\"role\":\"user\",\"content\":\"hi1\"}]}"))
                .andExpect(status().isOk())
                .andExpect(header().string("X-MateOne-Model", modelB))
                .andExpect(header().string("X-MateOne-Fallback-Used", "true"))
                .andExpect(header().string("X-MateOne-Cost-Usd-Micros", "3000"));
        assertEquals(1, fallbackModelHits.get());

        // 2nd call succeeds, 3rd call hits rpmLimit=2 -> 429
        mockMvc.perform(post("/v1/chat/completions")
                        .header("Authorization", "Bearer " + owner.accessToken())
                        .header("X-Tenant-Id", tenantId)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"model\":\"" + modelA + "\",\"messages\":[{\"role\":\"user\",\"content\":\"hi2\"}]}"))
                .andExpect(status().isOk());

        mockMvc.perform(post("/v1/chat/completions")
                        .header("Authorization", "Bearer " + owner.accessToken())
                        .header("X-Tenant-Id", tenantId)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"model\":\"" + modelA + "\",\"messages\":[{\"role\":\"user\",\"content\":\"hi3\"}]}"))
                .andExpect(status().isTooManyRequests());

        // Server-side DLP redact & block
        String fakeSecret = "sk" + "-" + "1234567890abcdefghijklmnop";
        capturedBodies.clear();
        mockMvc.perform(post("/v1/chat/completions")
                        .header("Authorization", "Bearer " + owner.accessToken())
                        .header("X-Tenant-Id", tenantId)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"model\":\"" + modelB + "\",\"messages\":[{\"role\":\"user\",\"content\":\"key " + fakeSecret + "\"}]}"))
                .andExpect(status().isOk())
                .andExpect(header().string("X-MateOne-Model", modelB));

        // Enable DLP block policy and verify request is rejected before hitting upstream
        mockMvc.perform(put("/api/v1/enterprise/governance-policy")
                        .header("Authorization", "Bearer " + owner.accessToken())
                        .header("X-Tenant-Id", tenantId)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "organizationName": "Policy Corp",
                                  "autopilot": { "enabled": true, "mode": "balanced", "monthlyBudgetUsd": 100, "budgetWarningPct": 80, "budgetHardAction": "warn_only", "preferLocalForSimple": true, "privacyPinLocal": true, "semanticCacheEnabled": true, "baselineModel": "gpt-5.4" },
                                  "dlp": { "enabled": true, "action": "block", "reversibleRedaction": false, "strictLocalOnly": false, "exemptLocalUpstreams": true, "detectApiKeys": true, "detectPrivateKeys": true, "detectCredentialsAndJwts": true, "detectPrivateIps": true, "detectPii": true, "customTerms": ["TOPSECRET-CORP"] }
                                }
                                """))
                .andExpect(status().isOk());

        // Governance update changes bootstrap ETag
        var bootAfter = mockMvc.perform(get("/api/v1/client/bootstrap")
                        .header("Authorization", "Bearer " + owner.accessToken())
                        .header("X-Tenant-Id", tenantId))
                .andExpect(status().isOk())
                .andReturn();
        assertThat(bootAfter.getResponse().getHeader("ETag")).isNotEqualTo(etag1);

        int beforeBlockedHits = fallbackModelHits.get();
        mockMvc.perform(post("/v1/chat/completions")
                        .header("Authorization", "Bearer " + owner.accessToken())
                        .header("X-Tenant-Id", tenantId)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"model\":\"" + modelB + "\",\"messages\":[{\"role\":\"user\",\"content\":\"contains TOPSECRET-CORP\"}]}"))
                .andExpect(status().isForbidden());
        assertEquals(beforeBlockedHits, fallbackModelHits.get());
    }

    @Test
    void concurrentAtomicBillingConservesWalletBalanceExactly() throws Exception {
        String accountId = "acc_atomic_" + UUID.randomUUID().toString().substring(0, 8);
        var initial = billingService.getOrCreateWallet(accountId);
        long startBalance = initial.balanceUsdMicros();

        ExecutorService pool = Executors.newFixedThreadPool(10);
        try {
            List<Future<?>> futures = new ArrayList<>();
            for (int i = 0; i < 10; i++) {
                futures.add(pool.submit(() -> {
                    long reserve = 1_000L;
                    billingService.tryReserveCredits(accountId, reserve);
                    billingService.settleCloudUsageAndDebit(
                            accountId, "gpt-5.4", "gateway", 10_000L, 10_000L,
                            1_000_000L, 2_000_000L, 10_000, reserve
                    );
                }));
            }
            for (Future<?> f : futures) {
                f.get();
            }
        } finally {
            pool.shutdown();
        }

        var after = billingService.getOrCreateWallet(accountId);
        assertEquals(300_000L, after.totalSpentUsdMicros());
        assertEquals(startBalance - 300_000L, after.balanceUsdMicros());
    }

    @Test
    void concurrentFirstTimeWalletProvisioningNeverThrowsDuplicateKey() throws Exception {
        String freshAccountId = "acc_race_" + UUID.randomUUID().toString().substring(0, 8);
        ExecutorService pool = Executors.newFixedThreadPool(6);
        try {
            List<Future<?>> futures = new ArrayList<>();
            for (int i = 0; i < 6; i++) {
                futures.add(pool.submit(() -> {
                    var wallet = billingService.getOrCreateWallet(freshAccountId);
                    assertThat(wallet.accountId()).isEqualTo(freshAccountId);
                    billingService.tryReserveCredits(freshAccountId, 1_000L);
                    billingService.releaseReservation(freshAccountId, 1_000L);
                    return wallet.balanceUsdMicros();
                }));
            }
            for (Future<?> f : futures) {
                f.get();
            }
        } finally {
            pool.shutdown();
        }
        var finalWallet = billingService.getOrCreateWallet(freshAccountId);
        assertThat(finalWallet.balanceUsdMicros()).isGreaterThanOrEqualTo(0L);
    }

    @Test
    void malformedJsonReturns400AndUnsupportedMethodReturns405() throws Exception {
        AuthSession admin = getOrRegisterAdmin();
        mockMvc.perform(post("/api/v1/billing/channels")
                        .header("Authorization", "Bearer " + admin.accessToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("not-json"))
                .andExpect(status().isBadRequest());

        mockMvc.perform(post("/api/v1/billing/channels")
                        .header("Authorization", "Bearer " + admin.accessToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(""))
                .andExpect(status().isBadRequest());

        mockMvc.perform(get("/api/v1/sessions")
                        .header("Authorization", "Bearer " + admin.accessToken()))
                .andExpect(status().isMethodNotAllowed());
    }

    @Test
    void expandedDlpScannerAndPartialGovernancePutWorkCleanly() throws Exception {
        String urlCred = "https://" + "alice" + ":" + "SuperPass99" + "@db.internal.example/api";
        String bearer = "Bearer " + "opaqueTokenValue_1234567890_ABCDEF";
        String sample = "Connect via " + urlCred + " with " + bearer + " codename=proj_delta_9";
        var cfg = new vip.mate.mateone.domain.security.CloudDlpScanner.DlpConfig(
                true, "redact", true, true, true, false, false, List.of("PROJ_DELTA_9")
        );
        var scan = vip.mate.mateone.domain.security.CloudDlpScanner.scan(sample, cfg);
        assertThat(scan.hitCount()).isGreaterThanOrEqualTo(3);
        assertThat(scan.matchedCategories()).contains("url_credentials", "bearer_token", "custom_term");
        assertThat(scan.sanitizedPayload())
                .doesNotContain("SuperPass99")
                .doesNotContain("opaqueTokenValue_1234567890_ABCDEF")
                .doesNotContain("proj_delta_9");

        // Partial PUT omitting optional primitive booleans like preferLocalForSimple must succeed (200)
        AuthSession admin = getOrRegisterAdmin();
        String tenantId = "t-partial-" + UUID.randomUUID().toString().substring(0, 6);
        mockMvc.perform(post("/api/v1/tenants")
                        .header("Authorization", "Bearer " + admin.accessToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"slug\":\"" + tenantId + "\",\"name\":\"Partial Corp\",\"plan\":\"enterprise\"}"))
                .andExpect(status().isOk())
                .andDo(res -> {
                    String tid = objectMapper.readTree(res.getResponse().getContentAsString()).at("/data/id").asText();
                    mockMvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders
                                    .put("/api/v1/enterprise/governance-policy")
                                    .header("Authorization", "Bearer " + admin.accessToken())
                                    .header("X-Tenant-Id", tid)
                                    .contentType(MediaType.APPLICATION_JSON)
                                    .content("""
                                            {
                                              "organizationName": "Partial Corp",
                                              "autopilot": { "enabled": true, "mode": "balanced", "monthlyBudgetUsd": 250, "budgetWarningPct": 80, "budgetHardAction": "warn_only" },
                                              "dlp": { "enabled": true, "action": "redact", "detectApiKeys": true, "detectPrivateKeys": true, "detectCredentialsAndJwts": true }
                                            }
                                            """))
                            .andExpect(status().isOk());
                });
    }
}
