package vip.mate.mateone.interfaces.rest;

import jakarta.servlet.http.HttpServletResponse;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import vip.mate.mateone.application.modelaccess.CloudModelGatewayApplicationService;
import vip.mate.mateone.domain.shared.DomainException;
import vip.mate.mateone.domain.shared.I18nCatalog;
import vip.mate.mateone.interfaces.web.AuthContext;
import vip.mate.mateone.interfaces.web.LocaleContext;

import java.io.IOException;
import java.io.OutputStream;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * OpenAI/Anthropic-compatible unified cloud LLM gateway (/v1/*).
 * Accepts JWT Bearer tokens and scoped mo_live_* API keys.
 */
@RestController
@RequestMapping("/v1")
public class CloudLlmGatewayController {

    private final CloudModelGatewayApplicationService gatewayService;
    private final ObjectMapper objectMapper;

    public CloudLlmGatewayController(
            CloudModelGatewayApplicationService gatewayService,
            ObjectMapper objectMapper
    ) {
        this.gatewayService = gatewayService;
        this.objectMapper = objectMapper;
    }

    @GetMapping(value = "/models", produces = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<Map<String, Object>> listModels(
            @RequestHeader(value = "X-Tenant-Id", required = false) String tenantHeader
    ) {
        AuthContext.Principal principal = AuthContext.require();
        String tenantId = resolveTenantId(principal, tenantHeader);
        long nowSec = Instant.now().getEpochSecond();
        List<Map<String, Object>> data = gatewayService.listAccessibleModels(principal.accountId(), tenantId).stream()
                .map(m -> {
                    Map<String, Object> item = new LinkedHashMap<>();
                    item.put("id", m.modelId());
                    item.put("object", "model");
                    item.put("created", nowSec);
                    item.put("owned_by", m.vendor());
                    item.put("display_name", m.displayName());
                    item.put("protocol", m.protocolType());
                    item.put("context_window", m.contextWindow());
                    item.put("supports_thinking", m.supportsThinking());
                    item.put("supports_vision", m.supportsVision());
                    item.put("input_cost_per_mtok_micros", m.inputCostPerMtokMicros());
                    item.put("output_cost_per_mtok_micros", m.outputCostPerMtokMicros());
                    item.put("rpm_limit", m.rpmLimit());
                    item.put("daily_token_limit", m.dailyTokenLimit());
                    item.put("healthy_channels", m.healthyChannels());
                    item.put("total_channels", m.totalChannels());
                    return item;
                })
                .toList();
        return ResponseEntity.ok(Map.of("object", "list", "data", data));
    }

    @PostMapping(value = "/chat/completions", consumes = MediaType.APPLICATION_JSON_VALUE)
    public void chatCompletions(
            @RequestBody String rawBody,
            @RequestHeader(value = "X-Tenant-Id", required = false) String tenantHeader,
            HttpServletResponse response
    ) throws IOException {
        handleProxy("openai-chat", rawBody, tenantHeader, response);
    }

    @PostMapping(value = "/responses", consumes = MediaType.APPLICATION_JSON_VALUE)
    public void responses(
            @RequestBody String rawBody,
            @RequestHeader(value = "X-Tenant-Id", required = false) String tenantHeader,
            HttpServletResponse response
    ) throws IOException {
        handleProxy("openai-responses", rawBody, tenantHeader, response);
    }

    @PostMapping(value = "/messages", consumes = MediaType.APPLICATION_JSON_VALUE)
    public void messages(
            @RequestBody String rawBody,
            @RequestHeader(value = "X-Tenant-Id", required = false) String tenantHeader,
            HttpServletResponse response
    ) throws IOException {
        handleProxy("anthropic", rawBody, tenantHeader, response);
    }

    private void handleProxy(
            String incomingProtocol,
            String rawBody,
            String tenantHeader,
            HttpServletResponse response
    ) throws IOException {
        AuthContext.Principal principal = AuthContext.require();
        String tenantId = resolveTenantId(principal, tenantHeader);
        String modelId = null;
        boolean stream = false;
        try {
            JsonNode root = objectMapper.readTree(rawBody);
            if (root != null && root.isObject()) {
                if (root.hasNonNull("model")) {
                    modelId = root.get("model").asText();
                }
                stream = root.path("stream").asBoolean(false);
            }
        } catch (Exception ignored) {
            // Let gateway service return structured error if model is missing
        }

        var cmd = new CloudModelGatewayApplicationService.GatewayDispatchCommand(
                principal.accountId(),
                tenantId,
                incomingProtocol,
                modelId,
                rawBody,
                stream,
                Map.of()
        );

        if (!stream) {
            var result = gatewayService.dispatch(cmd, null);
            response.setStatus(result.httpStatus());
            response.setContentType(result.contentType() != null && !result.contentType().isBlank()
                    ? result.contentType()
                    : MediaType.APPLICATION_JSON_VALUE);
            response.setCharacterEncoding("UTF-8");
            setGatewayHeaders(response, result);
            response.getWriter().write(result.body() == null ? "" : result.body());
            response.getWriter().flush();
            return;
        }

        AtomicBoolean headersStarted = new AtomicBoolean(false);
        OutputStream out = response.getOutputStream();
        var result = gatewayService.dispatch(cmd, chunk -> {
            if (chunk == null || chunk.length == 0) {
                return;
            }
            try {
                if (headersStarted.compareAndSet(false, true)) {
                    response.setStatus(HttpServletResponse.SC_OK);
                    response.setContentType(MediaType.TEXT_EVENT_STREAM_VALUE);
                    response.setCharacterEncoding("UTF-8");
                    response.setHeader(HttpHeaders.CACHE_CONTROL, "no-cache");
                    response.setHeader("X-Accel-Buffering", "no");
                }
                out.write(chunk);
                out.flush();
            } catch (IOException ex) {
                throw new IllegalStateException("Failed to write SSE chunk to client", ex);
            }
        });

        if (!headersStarted.get()) {
            response.setStatus(result.httpStatus());
            response.setContentType(result.contentType() != null && !result.contentType().isBlank()
                    ? result.contentType()
                    : MediaType.APPLICATION_JSON_VALUE);
            response.setCharacterEncoding("UTF-8");
            setGatewayHeaders(response, result);
            if (result.body() != null && !result.body().isEmpty()) {
                out.write(result.body().getBytes(java.nio.charset.StandardCharsets.UTF_8));
                out.flush();
            }
        } else {
            setGatewayHeaders(response, result);
        }
    }

    private static void setGatewayHeaders(
            HttpServletResponse response,
            CloudModelGatewayApplicationService.GatewayDispatchResult result
    ) {
        if (response.isCommitted()) {
            return;
        }
        response.setHeader("X-MateOne-Model", result.resolvedModelId() == null ? "" : result.resolvedModelId());
        response.setHeader("X-MateOne-Channel", result.channelName() == null ? "" : result.channelName());
        response.setHeader("X-MateOne-Fallback-Used", Boolean.toString(result.fallbackUsed()));
        response.setHeader("X-MateOne-Cost-Usd-Micros", Long.toString(result.costUsdMicros()));
        response.setHeader("X-MateOne-Dlp-Hits", Integer.toString(result.dlpHits()));
    }

    private static String resolveTenantId(AuthContext.Principal principal, String tenantHeader) {
        if (principal.apiKeyTenantId() != null && !principal.apiKeyTenantId().isBlank()) {
            return principal.apiKeyTenantId().trim();
        }
        if (tenantHeader != null && !tenantHeader.isBlank()) {
            return tenantHeader.trim();
        }
        return "org-default";
    }

    @ExceptionHandler(DomainException.class)
    public ResponseEntity<Map<String, Object>> handleGatewayDomainError(DomainException ex) {
        String localized = I18nCatalog.translate(LocaleContext.get(), ex.i18nKey(), ex.params());
        String msg = localized.equals(ex.i18nKey()) ? ex.getMessage() : localized;
        Map<String, Object> err = new LinkedHashMap<>();
        err.put("message", msg);
        err.put("type", "gateway_error");
        err.put("code", ex.errorCode().code());
        return ResponseEntity.status(ex.errorCode().httpStatus()).body(Map.of("error", err));
    }
}
