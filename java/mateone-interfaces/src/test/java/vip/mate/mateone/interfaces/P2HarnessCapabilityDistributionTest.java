package vip.mate.mateone.interfaces;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.MediaType;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import vip.mate.mateone.interfaces.web.EventBusService;

import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
class P2HarnessCapabilityDistributionTest {

    @Autowired
    private MockMvc mockMvc;

    @Autowired
    private ObjectMapper objectMapper;

    @Autowired
    private EventBusService eventBusService;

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

    @Test
    void harnessBundleDistributionRbacEtagSyncAckCommandsAndBootstrap() throws Exception {
        AuthSession owner = registerUser("p2_owner");
        AuthSession member = registerUser("p2_member");
        AuthSession viewer = registerUser("p2_viewer");
        AuthSession outsider = registerUser("p2_out");

        String suffix = UUID.randomUUID().toString().substring(0, 8);
        var tenantRes = mockMvc.perform(post("/api/v1/tenants")
                        .header("Authorization", "Bearer " + owner.accessToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"slug\":\"p2-" + suffix + "\",\"name\":\"P2 Harness Corp\",\"plan\":\"enterprise\"}"))
                .andExpect(status().isOk())
                .andReturn();
        String tenantId = objectMapper.readTree(tenantRes.getResponse().getContentAsString()).at("/data/id").asText();

        mockMvc.perform(post("/api/v1/tenants/" + tenantId + "/members")
                        .header("Authorization", "Bearer " + owner.accessToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"accountId\":\"" + member.accountId() + "\",\"role\":\"MEMBER\"}"))
                .andExpect(status().isOk());

        mockMvc.perform(post("/api/v1/tenants/" + tenantId + "/members")
                        .header("Authorization", "Bearer " + owner.accessToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"accountId\":\"" + viewer.accountId() + "\",\"role\":\"VIEWER\"}"))
                .andExpect(status().isOk());

        // Publish a skill to be hydrated into the bundle
        String skillSlug = "p2-sec-skill-" + suffix;
        mockMvc.perform(post("/api/v1/skills")
                        .header("Authorization", "Bearer " + owner.accessToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "slug": "%s",
                                  "name": "Security Baseline Skill",
                                  "summary": "Mandatory corporate security checklist",
                                  "contentMarkdown": "# Security Checklist\\n- Never bypass DLP"
                                }
                                """.formatted(skillSlug)))
                .andExpect(status().isOk());

        // VIEWER cannot upsert bundle (403); outsider cannot read capabilities (403)
        mockMvc.perform(put("/api/v1/harness/bundles")
                        .header("Authorization", "Bearer " + viewer.accessToken())
                        .header("X-Tenant-Id", tenantId)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"name\":\"Blocked\"}"))
                .andExpect(status().isForbidden());

        mockMvc.perform(get("/api/v1/harness/capabilities")
                        .header("Authorization", "Bearer " + outsider.accessToken())
                        .header("X-Tenant-Id", tenantId))
                .andExpect(status().isForbidden());

        // Capture initial bootstrap ETag before creating harness bundle
        var bootBefore = mockMvc.perform(get("/api/v1/client/bootstrap")
                        .header("Authorization", "Bearer " + member.accessToken())
                        .header("X-Tenant-Id", tenantId))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.harness").exists())
                .andReturn();
        String bootEtagBefore = bootBefore.getResponse().getHeader("ETag");

        // Owner creates default (*/*) bundle and specialized (MEMBER/claude-code) bundle
        mockMvc.perform(put("/api/v1/harness/bundles")
                        .header("Authorization", "Bearer " + owner.accessToken())
                        .header("X-Tenant-Id", tenantId)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "targetRole": "*",
                                  "targetHarness": "*",
                                  "name": "Org Default Baseline",
                                  "allowedHarnesses": ["claude-code", "codex", "opencode", "pi"],
                                  "blockedHarnesses": ["legacy-shell"],
                                  "defaultHarness": "codex",
                                  "approvalMode": "balanced",
                                  "maxStepsPerTurn": 25,
                                  "turnTimeoutSeconds": 120
                                }
                                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.bundleVersion").value(1));

        mockMvc.perform(put("/api/v1/harness/bundles")
                        .header("Authorization", "Bearer " + owner.accessToken())
                        .header("X-Tenant-Id", tenantId)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "targetRole": "MEMBER",
                                  "targetHarness": "claude-code",
                                  "name": "Member Claude Code Profile",
                                  "allowedHarnesses": ["claude-code"],
                                  "blockedHarnesses": ["aider"],
                                  "defaultHarness": "claude-code",
                                  "defaultModelByHarness": {"claude-code": "claude-sonnet-4-6"},
                                  "toolPolicy": {
                                    "workspaceAllowlist": ["/workspace"],
                                    "pathDenylist": [".ssh", ".env"],
                                    "commandDenylist": ["rm -rf /"],
                                    "egressDomainAllowlist": ["api.anthropic.com"],
                                    "requireApprovalTools": ["git_push"]
                                  },
                                  "systemRules": [
                                    {"id": "r1", "title": "No Secrets", "content": "Never print secrets", "mandatory": true, "appliesToHarnesses": ["claude-code"]}
                                  ],
                                  "mandatorySkillSlugs": ["%s"],
                                  "managedMcpServers": [
                                    {"id": "m1", "name": "Corp GitHub MCP", "transport": "stdio", "endpointOrCommand": "npx mcp-github", "required": true, "allowedHarnesses": ["claude-code"]}
                                  ],
                                  "maxStepsPerTurn": 18,
                                  "turnTimeoutSeconds": 90,
                                  "approvalMode": "strict"
                                }
                                """.formatted(skillSlug)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.bundleVersion").value(1));

        // MEMBER pulling capabilities for claude-code receives specialized bundle with hydrated skill & ETag
        var capRes = mockMvc.perform(get("/api/v1/harness/capabilities?harness=claude-code")
                        .header("Authorization", "Bearer " + member.accessToken())
                        .header("X-Tenant-Id", tenantId))
                .andExpect(status().isOk())
                .andExpect(header().exists("ETag"))
                .andExpect(jsonPath("$.data.bundleName").value("Member Claude Code Profile"))
                .andExpect(jsonPath("$.data.approvalMode").value("strict"))
                .andExpect(jsonPath("$.data.skills[0].slug").value(skillSlug))
                .andExpect(jsonPath("$.data.skills[0].mandatory").value(true))
                .andExpect(jsonPath("$.data.skills[0].contentMarkdown").value(org.hamcrest.Matchers.containsString("Never bypass DLP")))
                .andExpect(jsonPath("$.data.managedMcpServers[0].name").value("Corp GitHub MCP"))
                .andExpect(jsonPath("$.data.toolPolicy.requireApprovalTools[0]").value("git_push"))
                .andReturn();
        String capEtag = capRes.getResponse().getHeader("ETag");
        String capVersion = objectMapper.readTree(capRes.getResponse().getContentAsString())
                .at("/data/effectiveVersion").asText();

        // If-None-Match returns 304 Not Modified
        mockMvc.perform(get("/api/v1/harness/capabilities?harness=claude-code")
                        .header("Authorization", "Bearer " + member.accessToken())
                        .header("X-Tenant-Id", tenantId)
                        .header("If-None-Match", capEtag))
                .andExpect(status().isNotModified());

        // Bootstrap ETag changed after harness bundle creation
        var bootAfter = mockMvc.perform(get("/api/v1/client/bootstrap")
                        .header("Authorization", "Bearer " + member.accessToken())
                        .header("X-Tenant-Id", tenantId))
                .andExpect(status().isOk())
                .andReturn();
        assertThat(bootAfter.getResponse().getHeader("ETag")).isNotEqualTo(bootEtagBefore);

        // Scoped API Key with harness:read allowed; sessions:read denied
        var hKeyRes = mockMvc.perform(post("/api/v1/tenants/" + tenantId + "/api-keys")
                        .header("Authorization", "Bearer " + owner.accessToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"name\":\"Harness Key\",\"scopesJson\":\"[\\\"harness:read\\\"]\",\"expiresInDays\":7}"))
                .andExpect(status().isOk())
                .andReturn();
        String harnessKey = objectMapper.readTree(hKeyRes.getResponse().getContentAsString()).at("/data/plaintextToken").asText();

        var sKeyRes = mockMvc.perform(post("/api/v1/tenants/" + tenantId + "/api-keys")
                        .header("Authorization", "Bearer " + owner.accessToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"name\":\"Sessions Key\",\"scopesJson\":\"[\\\"sessions:read\\\"]\",\"expiresInDays\":7}"))
                .andExpect(status().isOk())
                .andReturn();
        String sessionsKey = objectMapper.readTree(sKeyRes.getResponse().getContentAsString()).at("/data/plaintextToken").asText();

        mockMvc.perform(get("/api/v1/harness/capabilities?harness=claude-code")
                        .header("X-API-Key", harnessKey))
                .andExpect(status().isOk());
        mockMvc.perform(get("/api/v1/harness/capabilities?harness=claude-code")
                        .header("X-API-Key", sessionsKey))
                .andExpect(status().isForbidden());

        // Member registers device, ACKs current bundle -> fleet compliance shows synced=1
        var devRes = mockMvc.perform(post("/api/v1/devices")
                        .header("Authorization", "Bearer " + member.accessToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"deviceName\":\"MemberMac\",\"platform\":\"macos\"}"))
                .andExpect(status().isOk())
                .andReturn();
        String deviceId = objectMapper.readTree(devRes.getResponse().getContentAsString()).at("/data/id").asText();

        mockMvc.perform(post("/api/v1/harness/devices/" + deviceId + "/sync-ack")
                        .header("Authorization", "Bearer " + member.accessToken())
                        .header("X-Tenant-Id", tenantId)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "appliedBundleVersion": "%s",
                                  "appliedBundleEtag": %s,
                                  "syncStatus": "synced",
                                  "installedHarnesses": ["claude-code", "codex"],
                                  "installedSkills": ["%s"],
                                  "installedMcpServers": ["m1"],
                                  "runtimeVersion": "0.3.1"
                                }
                                """.formatted(capVersion, capEtag, skillSlug)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.complianceStatus").value("synced"));

        mockMvc.perform(get("/api/v1/harness/fleet/compliance")
                        .header("Authorization", "Bearer " + owner.accessToken())
                        .header("X-Tenant-Id", tenantId))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.syncedDevices").value(1))
                .andExpect(jsonPath("$.data.driftedDevices").value(0));

        // Owner bumps default bundle to v2 -> device becomes drifted
        mockMvc.perform(put("/api/v1/harness/bundles")
                        .header("Authorization", "Bearer " + owner.accessToken())
                        .header("X-Tenant-Id", tenantId)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "targetRole": "*",
                                  "targetHarness": "*",
                                  "name": "Org Default Baseline v2",
                                  "allowedHarnesses": ["claude-code", "codex"],
                                  "approvalMode": "strict"
                                }
                                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.bundleVersion").value(2));

        mockMvc.perform(get("/api/v1/harness/fleet/compliance")
                        .header("Authorization", "Bearer " + owner.accessToken())
                        .header("X-Tenant-Id", tenantId))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.latestBundleVersion").value(2))
                .andExpect(jsonPath("$.data.driftedDevices").value(1));

        // Owner dispatches sync_bundle command to member's device
        mockMvc.perform(post("/api/v1/harness/devices/" + deviceId + "/commands")
                        .header("Authorization", "Bearer " + owner.accessToken())
                        .header("X-Tenant-Id", tenantId)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"commandType\":\"bogus_cmd\"}"))
                .andExpect(status().isBadRequest());

        var cmdRes = mockMvc.perform(post("/api/v1/harness/devices/" + deviceId + "/commands")
                        .header("Authorization", "Bearer " + owner.accessToken())
                        .header("X-Tenant-Id", tenantId)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"commandType\":\"sync_bundle\",\"payloadJson\":\"{\\\"reason\\\":\\\"drift\\\"}\",\"ttlSeconds\":300}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.status").value("pending"))
                .andReturn();
        String cmdId = objectMapper.readTree(cmdRes.getResponse().getContentAsString()).at("/data/id").asText();

        // Member polls pending commands, outsider cannot ACK
        mockMvc.perform(get("/api/v1/harness/devices/" + deviceId + "/commands/pending")
                        .header("Authorization", "Bearer " + member.accessToken()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data[0].id").value(cmdId));

        mockMvc.perform(post("/api/v1/harness/devices/" + deviceId + "/commands/" + cmdId + "/ack")
                        .header("Authorization", "Bearer " + outsider.accessToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"status\":\"completed\"}"))
                .andExpect(status().isNotFound());

        mockMvc.perform(post("/api/v1/harness/devices/" + deviceId + "/commands/" + cmdId + "/ack")
                        .header("Authorization", "Bearer " + member.accessToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"status\":\"completed\",\"resultJson\":\"{\\\"ok\\\":true}\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.status").value("completed"));

        mockMvc.perform(get("/api/v1/harness/devices/" + deviceId + "/commands/pending")
                        .header("Authorization", "Bearer " + member.accessToken()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.length()").value(0));
    }

    @Test
    void sseLastEventIdReplaysMissedEventsInOrder() throws Exception {
        AuthSession user = registerUser("p2_sse");
        var e1 = eventBusService.publish(user.accountId(), "t1", "{\"n\":1}");
        var e2 = eventBusService.publish(user.accountId(), "t2", "{\"n\":2}");
        var e3 = eventBusService.publish(user.accountId(), "t3", "{\"n\":3}");

        var missed = eventBusService.eventsAfter(user.accountId(), e1.id());
        assertThat(missed).extracting(EventBusService.RealtimeEvent::id)
                .containsExactly(e2.id(), e3.id());

        mockMvc.perform(get("/api/v1/events/stream")
                        .header("Authorization", "Bearer " + user.accessToken())
                        .header("Last-Event-ID", e1.id()))
                .andExpect(status().isOk());
    }
}
