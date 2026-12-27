package vip.mate.mateone.interfaces;

import jakarta.servlet.FilterChain;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.MediaType;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import vip.mate.mateone.domain.identity.Account;
import vip.mate.mateone.domain.identity.AccountRepository;
import vip.mate.mateone.domain.shared.DomainException;
import vip.mate.mateone.domain.shared.ErrorCode;
import vip.mate.mateone.infrastructure.ai.RustWorkspaceFileAdapter;
import vip.mate.mateone.infrastructure.config.MateOneProperties;
import vip.mate.mateone.interfaces.rest.WorkspaceController;
import vip.mate.mateone.interfaces.web.AuthContext;
import vip.mate.mateone.interfaces.web.RateLimitFilter;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
class P0AuthAndSecurityHardeningTest {

    @Autowired
    private MockMvc mockMvc;

    @Autowired
    private ObjectMapper objectMapper;

    @Autowired
    private AccountRepository accountRepository;

    @TempDir
    Path tempDir;

    private record AuthSession(String accountId, String username, String email, String accessToken, String refreshToken) {
    }

    private AuthSession registerUser(String usernamePrefix) throws Exception {
        String suffix = UUID.randomUUID().toString().substring(0, 8);
        String username = usernamePrefix + "_" + suffix;
        String email = username + "@mate.vip";
        var res = mockMvc.perform(post("/api/v1/auth/register")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "username": "%s",
                                  "email": "%s",
                                  "password": "Password!123",
                                  "displayName": "%s"
                                }
                                """.formatted(username, email, username)))
                .andExpect(status().isOk())
                .andReturn();
        JsonNode json = objectMapper.readTree(res.getResponse().getContentAsString());
        return new AuthSession(
                json.at("/data/profile/id").asText(),
                username,
                email,
                json.at("/data/accessToken").asText(),
                json.at("/data/refreshToken").asText()
        );
    }

    private AuthSession registerBootstrapAdminIfAbsent() throws Exception {
        if (accountRepository.existsByUsername("platform_admin")) {
            var loginRes = mockMvc.perform(post("/api/v1/auth/login")
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("""
                                    { "username": "platform_admin", "password": "AdminPassword!123" }
                                    """))
                    .andExpect(status().isOk())
                    .andReturn();
            JsonNode json = objectMapper.readTree(loginRes.getResponse().getContentAsString());
            return new AuthSession(
                    json.at("/data/profile/id").asText(),
                    "platform_admin",
                    json.at("/data/profile/email").asText(),
                    json.at("/data/accessToken").asText(),
                    json.at("/data/refreshToken").asText()
            );
        }
        var regRes = mockMvc.perform(post("/api/v1/auth/register")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "username": "platform_admin",
                                  "email": "platform_admin@mate.vip",
                                  "password": "AdminPassword!123",
                                  "displayName": "Platform Admin"
                                }
                                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.profile.role").value("admin"))
                .andReturn();
        JsonNode json = objectMapper.readTree(regRes.getResponse().getContentAsString());
        return new AuthSession(
                json.at("/data/profile/id").asText(),
                "platform_admin",
                "platform_admin@mate.vip",
                json.at("/data/accessToken").asText(),
                json.at("/data/refreshToken").asText()
        );
    }

    @Test
    void emailLoginDisabledAccountAndProfileUpdateWork() throws Exception {
        AuthSession user = registerUser("p0_email");
        AuthSession other = registerUser("p0_other");

        // Login with email (case-insensitive)
        mockMvc.perform(post("/api/v1/auth/login")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                { "email": "%s", "password": "Password!123" }
                                """.formatted(user.email().toUpperCase())))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.profile.id").value(user.accountId()));

        // Update profile succeeds and rejects duplicate email
        mockMvc.perform(patch("/api/v1/auth/me")
                        .header("Authorization", "Bearer " + user.accessToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                { "displayName": "Updated Name", "region": "cn" }
                                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.displayName").value("Updated Name"))
                .andExpect(jsonPath("$.data.region").value("cn"));

        mockMvc.perform(patch("/api/v1/auth/me")
                        .header("Authorization", "Bearer " + user.accessToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                { "email": "%s" }
                                """.formatted(other.email())))
                .andExpect(status().isConflict());

        // Disabling account blocks both existing JWT and login with 403
        Account acc = accountRepository.findById(user.accountId()).orElseThrow();
        accountRepository.save(acc.withStatus("disabled", System.currentTimeMillis()));

        mockMvc.perform(get("/api/v1/auth/me")
                        .header("Authorization", "Bearer " + user.accessToken()))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("FORBIDDEN"));

        mockMvc.perform(post("/api/v1/auth/login")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                { "username": "%s", "password": "Password!123" }
                                """.formatted(user.username())))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("FORBIDDEN"));
    }

    @Test
    void refreshRotationReplayDetectionAndLogoutLifecycle() throws Exception {
        AuthSession user = registerUser("p0_rot");

        // Rotate refresh token once
        var rotRes = mockMvc.perform(post("/api/v1/auth/refresh")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                { "refreshToken": "%s" }
                                """.formatted(user.refreshToken())))
                .andExpect(status().isOk())
                .andReturn();
        String newRefresh = objectMapper.readTree(rotRes.getResponse().getContentAsString())
                .at("/data/refreshToken").asText();
        assertThat(newRefresh).isNotBlank().isNotEqualTo(user.refreshToken());

        // Replaying old refresh token fails AND revokes the new token in the same family
        mockMvc.perform(post("/api/v1/auth/refresh")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                { "refreshToken": "%s" }
                                """.formatted(user.refreshToken())))
                .andExpect(status().isUnauthorized());

        mockMvc.perform(post("/api/v1/auth/refresh")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                { "refreshToken": "%s" }
                                """.formatted(newRefresh)))
                .andExpect(status().isUnauthorized());

        // Login again, logout-all invalidates active access token immediately via tokenVersion bump
        var loginRes = mockMvc.perform(post("/api/v1/auth/login")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                { "username": "%s", "password": "Password!123" }
                                """.formatted(user.username())))
                .andExpect(status().isOk())
                .andReturn();
        JsonNode loginJson = objectMapper.readTree(loginRes.getResponse().getContentAsString());
        String access2 = loginJson.at("/data/accessToken").asText();
        String refresh2 = loginJson.at("/data/refreshToken").asText();

        mockMvc.perform(post("/api/v1/auth/logout-all")
                        .header("Authorization", "Bearer " + access2))
                .andExpect(status().isOk());

        mockMvc.perform(get("/api/v1/auth/me")
                        .header("Authorization", "Bearer " + access2))
                .andExpect(status().isUnauthorized());

        mockMvc.perform(post("/api/v1/auth/refresh")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                { "refreshToken": "%s" }
                                """.formatted(refresh2)))
                .andExpect(status().isUnauthorized());
    }

    @Test
    void changePasswordAndPasswordResetFlowWork() throws Exception {
        AuthSession user = registerUser("p0_pwd");

        // Reject wrong current password & same password
        mockMvc.perform(post("/api/v1/auth/change-password")
                        .header("Authorization", "Bearer " + user.accessToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                { "currentPassword": "WrongPassword", "newPassword": "NewPassword!456" }
                                """))
                .andExpect(status().isUnauthorized());

        mockMvc.perform(post("/api/v1/auth/change-password")
                        .header("Authorization", "Bearer " + user.accessToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                { "currentPassword": "Password!123", "newPassword": "Password!123" }
                                """))
                .andExpect(status().isBadRequest());

        // Successful password change invalidates old access token and returns working new token
        var cpRes = mockMvc.perform(post("/api/v1/auth/change-password")
                        .header("Authorization", "Bearer " + user.accessToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                { "currentPassword": "Password!123", "newPassword": "NewPassword!456" }
                                """))
                .andExpect(status().isOk())
                .andReturn();
        String newAccess = objectMapper.readTree(cpRes.getResponse().getContentAsString())
                .at("/data/accessToken").asText();

        mockMvc.perform(get("/api/v1/auth/me")
                        .header("Authorization", "Bearer " + user.accessToken()))
                .andExpect(status().isUnauthorized());

        mockMvc.perform(get("/api/v1/auth/me")
                        .header("Authorization", "Bearer " + newAccess))
                .andExpect(status().isOk());

        // Password reset flow
        var reqRes = mockMvc.perform(post("/api/v1/auth/password-reset/request")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                { "email": "%s" }
                                """.formatted(user.email())))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.accepted").value(true))
                .andReturn();
        String resetToken = objectMapper.readTree(reqRes.getResponse().getContentAsString())
                .at("/data/devResetToken").asText();
        assertThat(resetToken).startsWith("rst_");

        mockMvc.perform(post("/api/v1/auth/password-reset/confirm")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                { "resetToken": "%s", "newPassword": "ResetPassword!789" }
                                """.formatted(resetToken)))
                .andExpect(status().isOk());

        // Reset token is single-use
        mockMvc.perform(post("/api/v1/auth/password-reset/confirm")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                { "resetToken": "%s", "newPassword": "AnotherPassword!000" }
                                """.formatted(resetToken)))
                .andExpect(status().isBadRequest());

        // Old access token invalidated; new password works
        mockMvc.perform(get("/api/v1/auth/me")
                        .header("Authorization", "Bearer " + newAccess))
                .andExpect(status().isUnauthorized());

        mockMvc.perform(post("/api/v1/auth/login")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                { "email": "%s", "password": "ResetPassword!789" }
                                """.formatted(user.email())))
                .andExpect(status().isOk());
    }

    @Test
    void bruteForceLoginTriggersAccountLockout() throws Exception {
        AuthSession user = registerUser("p0_lock");
        for (int i = 0; i < 5; i++) {
            mockMvc.perform(post("/api/v1/auth/login")
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("""
                                    { "username": "%s", "password": "WrongPassword!" }
                                    """.formatted(user.username())))
                    .andExpect(status().isUnauthorized());
        }
        // 6th attempt returns 429 even with correct password
        mockMvc.perform(post("/api/v1/auth/login")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                { "username": "%s", "password": "Password!123" }
                                """.formatted(user.username())))
                .andExpect(status().isTooManyRequests())
                .andExpect(jsonPath("$.code").value("RATE_LIMITED"));
    }

    @Test
    void scopedApiKeyAuthenticationTenantIsolationAndViewerRevokeFix() throws Exception {
        AuthSession owner = registerUser("p0_key_owner");
        AuthSession viewer = registerUser("p0_key_viewer");

        String slug = "p0-tenant-" + UUID.randomUUID().toString().substring(0, 8);
        var tenantRes = mockMvc.perform(post("/api/v1/tenants")
                        .header("Authorization", "Bearer " + owner.accessToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                { "slug": "%s", "name": "P0 Tenant", "plan": "team" }
                                """.formatted(slug)))
                .andExpect(status().isOk())
                .andReturn();
        String tenantId = objectMapper.readTree(tenantRes.getResponse().getContentAsString())
                .at("/data/id").asText();

        mockMvc.perform(post("/api/v1/tenants/" + tenantId + "/members")
                        .header("Authorization", "Bearer " + owner.accessToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                { "accountId": "%s", "role": "VIEWER" }
                                """.formatted(viewer.accountId())))
                .andExpect(status().isOk());

        var keyRes = mockMvc.perform(post("/api/v1/tenants/" + tenantId + "/api-keys")
                        .header("Authorization", "Bearer " + owner.accessToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                { "name": "Sessions Read Key", "scopesJson": "[\\"sessions:read\\"]", "expiresInDays": 7 }
                                """))
                .andExpect(status().isOk())
                .andReturn();
        JsonNode keyJson = objectMapper.readTree(keyRes.getResponse().getContentAsString());
        String keyId = keyJson.at("/data/key/id").asText();
        String rawKey = keyJson.at("/data/plaintextToken").asText();

        // Matching scope via Bearer & X-API-Key succeeds
        mockMvc.perform(get("/api/v1/sessions/inbox")
                        .header("Authorization", "Bearer " + rawKey))
                .andExpect(status().isOk());
        mockMvc.perform(get("/api/v1/sessions/inbox")
                        .header("X-API-Key", rawKey))
                .andExpect(status().isOk());

        // Write scope denied with 403
        mockMvc.perform(post("/api/v1/sessions")
                        .header("X-API-Key", rawKey)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                { "title": "Denied Session", "harnessKind": "pi" }
                                """))
                .andExpect(status().isForbidden());

        // Wrong tenant header denied with 403
        mockMvc.perform(get("/api/v1/sessions/inbox")
                        .header("X-API-Key", rawKey)
                        .header("X-Tenant-Id", "other-tenant-id"))
                .andExpect(status().isForbidden());

        // VIEWER cannot revoke OWNER's API key (403)
        mockMvc.perform(delete("/api/v1/tenants/" + tenantId + "/api-keys/" + keyId)
                        .header("Authorization", "Bearer " + viewer.accessToken()))
                .andExpect(status().isForbidden());

        // OWNER revokes API key -> subsequent API key call returns 401
        mockMvc.perform(delete("/api/v1/tenants/" + tenantId + "/api-keys/" + keyId)
                        .header("Authorization", "Bearer " + owner.accessToken()))
                .andExpect(status().isOk());

        mockMvc.perform(get("/api/v1/sessions/inbox")
                        .header("X-API-Key", rawKey))
                .andExpect(status().isUnauthorized());
    }

    @Test
    void billingAndMarketplacePrivilegeEscalationsAreBlocked() throws Exception {
        AuthSession regular = registerUser("p0_reg");
        AuthSession other = registerUser("p0_reg2");
        AuthSession admin = registerBootstrapAdminIfAbsent();

        // Regular registered user CANNOT modify global managed models or self-recharge
        mockMvc.perform(post("/api/v1/billing/managed-models")
                        .header("Authorization", "Bearer " + regular.accessToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "modelId": "hacked-model",
                                  "upstreamBaseUrl": "https://evil.example/v1",
                                  "inputCostPerMtokMicros": 0,
                                  "outputCostPerMtokMicros": 0,
                                  "contextWindow": 128000,
                                  "supportsThinking": false,
                                  "supportsVision": false,
                                  "enabled": true,
                                  "sortOrder": 99
                                }
                                """))
                .andExpect(status().isForbidden());

        mockMvc.perform(post("/api/v1/billing/recharge")
                        .header("Authorization", "Bearer " + regular.accessToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                { "amountUsdMicros": 5000000 }
                                """))
                .andExpect(status().isForbidden());

        // Bootstrap admin CAN manage models and recharge another user
        var modelRes = mockMvc.perform(post("/api/v1/billing/managed-models")
                        .header("Authorization", "Bearer " + admin.accessToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "modelId": "p0-admin-model-%s",
                                  "upstreamBaseUrl": "https://api.openai.com/v1",
                                  "inputCostPerMtokMicros": 1000000,
                                  "outputCostPerMtokMicros": 2000000,
                                  "contextWindow": 128000,
                                  "supportsThinking": true,
                                  "supportsVision": true,
                                  "enabled": true,
                                  "sortOrder": 99
                                }
                                """.formatted(UUID.randomUUID().toString().substring(0, 6))))
                .andExpect(status().isOk())
                .andReturn();
        String modelId = objectMapper.readTree(modelRes.getResponse().getContentAsString())
                .at("/data/id").asText();

        mockMvc.perform(delete("/api/v1/billing/managed-models/" + modelId)
                        .header("Authorization", "Bearer " + admin.accessToken()))
                .andExpect(status().isOk());

        mockMvc.perform(post("/api/v1/billing/recharge")
                        .header("Authorization", "Bearer " + admin.accessToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                { "amountUsdMicros": 1000000, "targetAccountId": "%s", "note": "Admin grant" }
                                """.formatted(regular.accountId())))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.balanceUsdMicros").value(6000000));

        // Marketplace ownership checks: other user cannot delete A's skill or toggle/delete A's plugin
        String skillSlug = "p0-skill-" + UUID.randomUUID().toString().substring(0, 8);
        var skillRes = mockMvc.perform(post("/api/v1/skills")
                        .header("Authorization", "Bearer " + regular.accessToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "slug": "%s",
                                  "name": "Owned Skill",
                                  "summary": "Owned by regular",
                                  "contentMarkdown": "# Skill"
                                }
                                """.formatted(skillSlug)))
                .andExpect(status().isOk())
                .andReturn();
        String skillId = objectMapper.readTree(skillRes.getResponse().getContentAsString())
                .at("/data/id").asText();

        mockMvc.perform(delete("/api/v1/skills/" + skillId)
                        .header("Authorization", "Bearer " + other.accessToken()))
                .andExpect(status().isForbidden());

        mockMvc.perform(delete("/api/v1/skills/" + skillId)
                        .header("Authorization", "Bearer " + regular.accessToken()))
                .andExpect(status().isOk());

        String pluginId = "p0-plug-" + UUID.randomUUID().toString().substring(0, 6);
        var pluginRes = mockMvc.perform(post("/api/v1/plugins")
                        .header("Authorization", "Bearer " + regular.accessToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "pluginId": "%s",
                                  "name": "Owned Plugin",
                                  "version": "1.0.0",
                                  "schemaVersion": 3,
                                  "manifestJson": "{\\"id\\":\\"%s\\",\\"schemaVersion\\":3}"
                                }
                                """.formatted(pluginId, pluginId)))
                .andExpect(status().isOk())
                .andReturn();
        String pluginRowId = objectMapper.readTree(pluginRes.getResponse().getContentAsString())
                .at("/data/id").asText();

        mockMvc.perform(patch("/api/v1/plugins/" + pluginRowId)
                        .header("Authorization", "Bearer " + other.accessToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                { "enabled": false }
                                """))
                .andExpect(status().isForbidden());

        mockMvc.perform(delete("/api/v1/plugins/" + pluginRowId)
                        .header("Authorization", "Bearer " + other.accessToken()))
                .andExpect(status().isForbidden());

        mockMvc.perform(delete("/api/v1/plugins/" + pluginRowId)
                        .header("Authorization", "Bearer " + regular.accessToken()))
                .andExpect(status().isOk());
    }

    @Test
    void backendModeDisablesLocalWorkspaceHostAccessAndExec() throws Exception {
        Files.writeString(tempDir.resolve("secret.txt"), "top-secret");

        MateOneProperties props = new MateOneProperties();
        props.getDeployment().setMode("backend");
        props.getRust().setRuntimeUrl("http://127.0.0.1:1"); // unreachable runtime daemon

        RustWorkspaceFileAdapter adapter = new RustWorkspaceFileAdapter(props, objectMapper, null);
        DomainException readEx = assertThrows(
                DomainException.class,
                () -> adapter.readFile(tempDir.toString(), "secret.txt", 1024)
        );
        assertEquals(ErrorCode.FORBIDDEN, readEx.errorCode());

        DomainException execEx = assertThrows(
                DomainException.class,
                () -> adapter.execCommand(tempDir.toString(), "echo pwned", 5)
        );
        assertEquals(ErrorCode.FORBIDDEN, execEx.errorCode());

        WorkspaceController controller = new WorkspaceController(adapter, props, null);
        AuthContext.set(new AuthContext.Principal("acc_test", "u", "user", false));
        try {
            DomainException ctrlEx = assertThrows(
                    DomainException.class,
                    () -> controller.execCommand(new WorkspaceController.ExecRequest(tempDir.toString(), "echo pwned", 5))
            );
            assertEquals(ErrorCode.FORBIDDEN, ctrlEx.errorCode());
        } finally {
            AuthContext.clear();
        }
    }

    @Test
    void authRateLimiterEnforcesLowBurstThreshold() throws Exception {
        MateOneProperties props = new MateOneProperties();
        props.getSecurity().setAuthRateLimitCapacity(2.0);
        props.getSecurity().setAuthRateLimitRefillPerSecond(0.1);
        RateLimitFilter filter = new RateLimitFilter(props);
        FilterChain noop = (req, res) -> {};

        int lastStatus = 0;
        for (int i = 0; i < 3; i++) {
            MockHttpServletRequest req = new MockHttpServletRequest("POST", "/api/v1/auth/login");
            req.setRemoteAddr("198.51.100.10");
            MockHttpServletResponse res = new MockHttpServletResponse();
            filter.doFilter(req, res, noop);
            lastStatus = res.getStatus();
        }
        assertEquals(429, lastStatus);
    }
}
