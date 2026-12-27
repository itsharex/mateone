package vip.mate.mateone.infrastructure.ai;

import org.springframework.stereotype.Component;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.node.ObjectNode;
import vip.mate.mateone.application.port.CloudLlmProxyPort;
import vip.mate.mateone.infrastructure.config.MateOneProperties;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.function.Consumer;
import java.util.regex.Pattern;

/**
 * Full-passthrough HTTP proxy adapter for OpenAI Chat, OpenAI Responses, and Anthropic Messages.
 * Preserves tools, tool_choice, system prompts, thinking/reasoning parameters, and multimodal blocks.
 */
@Component
public class HttpCloudLlmProxyAdapter implements CloudLlmProxyPort {

    private static final Pattern VERSIONED_SUFFIX = Pattern.compile("(?i).*/v\\d+(?:beta/openai)?$");
    private static final String[] ENDPOINT_SUFFIXES = {
            "/chat/completions",
            "/responses",
            "/messages",
            "/models",
            "/api/tags",
            "/api/chat",
            "/api/generate"
    };

    private final HttpClient httpClient;
    private final ObjectMapper objectMapper;
    private final String bridgeBaseUrl;

    public HttpCloudLlmProxyAdapter(MateOneProperties properties, ObjectMapper objectMapper) {
        this.objectMapper = objectMapper;
        this.bridgeBaseUrl = properties.getRust().getBridgeUrl().replaceAll("/+$", "");
        this.httpClient = HttpClient.newBuilder()
                .connectTimeout(Duration.ofSeconds(5))
                .build();
    }

    @Override
    public ProxyResponse execute(ProxyRequest request) {
        String incoming = normalizeProtocol(request.incomingProtocol());
        String upstream = normalizeProtocol(request.upstreamProtocol());
        String path = protocolPath(incoming);
        String payload = rewriteModelField(request.rawRequestBodyJson(), request.targetModelId());
        payload = optimizeLocalOllamaPayload(request.upstreamBaseUrl(), payload);

        if (!incoming.equals(upstream)) {
            ProxyResponse bridged = sendNonStream(
                    bridgeBaseUrl + path,
                    upstream,
                    request.upstreamBaseUrl(),
                    request.upstreamApiKey(),
                    payload,
                    true
            );
            if (bridged.success() || (!bridged.retryable() && bridged.httpStatus() > 0)) {
                return bridged;
            }
        }
        String directUrl = resolveDirectUpstreamUrl(request.upstreamBaseUrl(), protocolPath(upstream));
        return sendNonStream(directUrl, upstream, null, request.upstreamApiKey(), payload, false);
    }

    @Override
    public ProxyResponse executeStream(ProxyRequest request, Consumer<byte[]> onChunk) {
        String incoming = normalizeProtocol(request.incomingProtocol());
        String upstream = normalizeProtocol(request.upstreamProtocol());
        String path = protocolPath(incoming);
        String payload = rewriteModelField(request.rawRequestBodyJson(), request.targetModelId());
        payload = optimizeLocalOllamaPayload(request.upstreamBaseUrl(), payload);

        if (!incoming.equals(upstream)) {
            ProxyResponse bridged = sendStream(
                    bridgeBaseUrl + path,
                    upstream,
                    request.upstreamBaseUrl(),
                    request.upstreamApiKey(),
                    payload,
                    true,
                    onChunk
            );
            if (bridged.success() || (!bridged.retryable() && bridged.httpStatus() > 0)) {
                return bridged;
            }
        }
        String directUrl = resolveDirectUpstreamUrl(request.upstreamBaseUrl(), protocolPath(upstream));
        return sendStream(directUrl, upstream, null, request.upstreamApiKey(), payload, false, onChunk);
    }

    @Override
    public DiscoverModelsResult discoverModels(DiscoverModelsRequest request) {
        String protocol = normalizeProtocol(request.protocolType());
        String normalizedBase = normalizeUpstreamBaseUrl(request.upstreamBaseUrl());
        if (normalizedBase.isBlank()) {
            return new DiscoverModelsResult(false, 0, "", "", List.of(), "Upstream base URL is required");
        }
        String endpoint = resolveDirectUpstreamUrl(normalizedBase, "/v1/models");
        DiscoverModelsResult primary = fetchModelsFromUrl(endpoint, protocol, normalizedBase, request.upstreamApiKey());
        if (primary.success() && !primary.models().isEmpty()) {
            return primary;
        }
        if (normalizedBase.contains(":11434")) {
            String tagsEndpoint = extractOrigin(normalizedBase) + "/api/tags";
            DiscoverModelsResult ollamaTags = fetchModelsFromUrl(tagsEndpoint, "openai-chat", normalizedBase, request.upstreamApiKey());
            if (ollamaTags.success() && !ollamaTags.models().isEmpty()) {
                return ollamaTags;
            }
        }
        return primary;
    }

    @Override
    public ProbeModelResult probeModel(ProbeModelRequest request) {
        String protocol = normalizeProtocol(request.protocolType());
        String normalizedBase = normalizeUpstreamBaseUrl(request.upstreamBaseUrl());
        String targetModel = request.targetModelId() == null ? "" : request.targetModelId().trim();
        if (normalizedBase.isBlank() || targetModel.isBlank()) {
            return new ProbeModelResult(false, 0, 0L, normalizedBase, targetModel, null,
                    "Upstream base URL and model ID are required");
        }
        String targetUrl = resolveDirectUpstreamUrl(normalizedBase, protocolPath(protocol));
        String payload = buildProbePayload(protocol, targetModel, normalizedBase);
        long startNanos = System.nanoTime();
        try {
            HttpRequest.Builder builder = HttpRequest.newBuilder()
                    .uri(URI.create(targetUrl))
                    .timeout(Duration.ofSeconds(25))
                    .header("Content-Type", "application/json");
            applyAuthHeaders(builder, protocol, request.upstreamApiKey());
            HttpRequest req = builder.POST(HttpRequest.BodyPublishers.ofString(payload, StandardCharsets.UTF_8)).build();
            HttpResponse<String> resp = httpClient.send(req, HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
            long latencyMs = Math.max(0L, (System.nanoTime() - startNanos) / 1_000_000L);
            int status = resp.statusCode();
            String body = resp.body() == null ? "" : resp.body();
            if (status >= 200 && status < 300) {
                String resolvedModel = extractResolvedModel(body, targetModel);
                String preview = extractReplyPreview(protocol, body);
                return new ProbeModelResult(true, status, latencyMs, normalizedBase, resolvedModel, preview, null);
            }
            return new ProbeModelResult(false, status, latencyMs, normalizedBase, targetModel, null,
                    "Upstream HTTP " + status + ": " + truncate(body, 240));
        } catch (IOException ex) {
            long latencyMs = Math.max(0L, (System.nanoTime() - startNanos) / 1_000_000L);
            return new ProbeModelResult(false, 0, latencyMs, normalizedBase, targetModel, null,
                    truncate(ex.getMessage(), 240));
        } catch (InterruptedException ex) {
            Thread.currentThread().interrupt();
            long latencyMs = Math.max(0L, (System.nanoTime() - startNanos) / 1_000_000L);
            return new ProbeModelResult(false, 0, latencyMs, normalizedBase, targetModel, null, "Interrupted");
        } catch (Exception ex) {
            long latencyMs = Math.max(0L, (System.nanoTime() - startNanos) / 1_000_000L);
            return new ProbeModelResult(false, 0, latencyMs, normalizedBase, targetModel, null,
                    truncate(ex.getMessage(), 240));
        }
    }

    private DiscoverModelsResult fetchModelsFromUrl(
            String endpointUrl,
            String protocol,
            String normalizedBase,
            String apiKey
    ) {
        try {
            HttpRequest.Builder builder = HttpRequest.newBuilder()
                    .uri(URI.create(endpointUrl))
                    .timeout(Duration.ofSeconds(10))
                    .header("Accept", "application/json");
            applyAuthHeaders(builder, protocol, apiKey);
            HttpRequest req = builder.GET().build();
            HttpResponse<String> resp = httpClient.send(req, HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
            int status = resp.statusCode();
            String body = resp.body() == null ? "" : resp.body();
            if (status < 200 || status >= 300) {
                return new DiscoverModelsResult(false, status, normalizedBase, endpointUrl, List.of(),
                        "Upstream HTTP " + status + ": " + truncate(body, 240));
            }
            List<DiscoveredUpstreamModel> models = parseDiscoveredModels(body, protocol, normalizedBase);
            return new DiscoverModelsResult(true, status, normalizedBase, endpointUrl, models, null);
        } catch (IOException ex) {
            return new DiscoverModelsResult(false, 0, normalizedBase, endpointUrl, List.of(),
                    truncate(ex.getMessage(), 240));
        } catch (InterruptedException ex) {
            Thread.currentThread().interrupt();
            return new DiscoverModelsResult(false, 0, normalizedBase, endpointUrl, List.of(), "Interrupted");
        } catch (Exception ex) {
            return new DiscoverModelsResult(false, 0, normalizedBase, endpointUrl, List.of(),
                    truncate(ex.getMessage(), 240));
        }
    }

    private List<DiscoveredUpstreamModel> parseDiscoveredModels(String body, String protocol, String normalizedBase) {
        Map<String, DiscoveredUpstreamModel> deduped = new LinkedHashMap<>();
        if (body == null || body.isBlank()) {
            return List.of();
        }
        try {
            JsonNode root = objectMapper.readTree(body);
            JsonNode listNode = null;
            if (root.isArray()) {
                listNode = root;
            } else if (root.has("data") && root.get("data").isArray()) {
                listNode = root.get("data");
            } else if (root.has("models") && root.get("models").isArray()) {
                listNode = root.get("models");
            }
            if (listNode == null) {
                return List.of();
            }
            for (JsonNode item : listNode) {
                String modelId = firstNonBlank(
                        item.path("id").asText(""),
                        item.path("name").asText("")
                );
                if (modelId.isBlank() || deduped.containsKey(modelId)) {
                    continue;
                }
                String displayName = firstNonBlank(
                        item.path("display_name").asText(""),
                        item.path("displayName").asText(""),
                        modelId
                );
                String ownedBy = item.path("owned_by").asText("");
                String vendor = inferVendor(modelId, ownedBy, normalizedBase);
                int ctx = firstPositiveInt(
                        item.path("context_length").asInt(0),
                        item.path("context_window").asInt(0),
                        item.path("max_context_length").asInt(0),
                        item.path("input_token_limit").asInt(0),
                        inferContextWindow(modelId)
                );
                boolean thinking = inferThinking(modelId, item);
                boolean vision = inferVision(modelId, item);
                long[] pricing = inferSuggestedPricing(modelId, normalizedBase, item);
                deduped.put(modelId, new DiscoveredUpstreamModel(
                        modelId,
                        displayName,
                        vendor,
                        protocol,
                        ctx,
                        thinking,
                        vision,
                        pricing[0],
                        pricing[1]
                ));
            }
        } catch (Exception ignored) {
            return List.of();
        }
        return new ArrayList<>(deduped.values());
    }

    private String buildProbePayload(String protocol, String targetModel, String normalizedBase) {
        try {
            ObjectNode root = objectMapper.createObjectNode();
            root.put("model", targetModel);
            if ("anthropic".equals(protocol)) {
                root.put("max_tokens", 16);
                ObjectNode msg = objectMapper.createObjectNode();
                msg.put("role", "user");
                msg.put("content", "Reply with OK");
                root.putArray("messages").add(msg);
                return objectMapper.writeValueAsString(root);
            }
            if ("openai-responses".equals(protocol)) {
                root.put("input", "Reply with OK");
                root.put("max_output_tokens", 16);
                return objectMapper.writeValueAsString(root);
            }
            root.put("max_tokens", 16);
            root.put("stream", false);
            ObjectNode msg = objectMapper.createObjectNode();
            msg.put("role", "user");
            msg.put("content", "Reply with OK");
            root.putArray("messages").add(msg);
            return optimizeLocalOllamaPayload(normalizedBase, objectMapper.writeValueAsString(root));
        } catch (Exception ex) {
            return "{}";
        }
    }

    private String extractResolvedModel(String body, String fallback) {
        try {
            JsonNode root = objectMapper.readTree(body);
            String m = root.path("model").asText("");
            return m.isBlank() ? fallback : m;
        } catch (Exception ignored) {
            return fallback;
        }
    }

    private String extractReplyPreview(String protocol, String body) {
        try {
            JsonNode root = objectMapper.readTree(body);
            if ("anthropic".equals(protocol)) {
                JsonNode content = root.path("content");
                if (content.isArray() && !content.isEmpty()) {
                    for (JsonNode block : content) {
                        String text = block.path("text").asText("");
                        if (!text.isBlank()) return truncate(text.trim(), 120);
                    }
                }
            } else if ("openai-responses".equals(protocol)) {
                String outText = root.path("output_text").asText("");
                if (!outText.isBlank()) return truncate(outText.trim(), 120);
                JsonNode output = root.path("output");
                if (output.isArray()) {
                    for (JsonNode item : output) {
                        JsonNode content = item.path("content");
                        if (content.isArray()) {
                            for (JsonNode block : content) {
                                String text = block.path("text").asText("");
                                if (!text.isBlank()) return truncate(text.trim(), 120);
                            }
                        }
                    }
                }
            } else {
                JsonNode msg = root.path("choices").path(0).path("message");
                String content = msg.path("content").asText("");
                if (!content.isBlank()) return truncate(content.trim(), 120);
                String reasoning = msg.path("reasoning_content").asText("");
                if (!reasoning.isBlank()) return truncate(reasoning.trim(), 120);
            }
        } catch (Exception ignored) {
            // ignore preview parse error
        }
        return "OK";
    }

    private void applyAuthHeaders(HttpRequest.Builder builder, String upstreamProtocol, String apiKey) {
        if (apiKey != null && !apiKey.isBlank()) {
            String key = apiKey.trim();
            if ("anthropic".equals(upstreamProtocol)) {
                builder.header("x-api-key", key);
                builder.header("anthropic-version", "2023-06-01");
            } else {
                builder.header("Authorization", "Bearer " + key);
            }
        } else if ("anthropic".equals(upstreamProtocol)) {
            builder.header("anthropic-version", "2023-06-01");
        }
    }

    private ProxyResponse sendNonStream(
            String targetUrl,
            String upstreamProtocol,
            String rawUpstreamBaseForBridge,
            String apiKey,
            String payloadJson,
            boolean viaBridge
    ) {
        try {
            HttpRequest req = buildRequest(targetUrl, upstreamProtocol, rawUpstreamBaseForBridge, apiKey, payloadJson, viaBridge);
            HttpResponse<String> resp = httpClient.send(req, HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
            int status = resp.statusCode();
            String body = resp.body() == null ? "" : resp.body();
            String ct = resp.headers().firstValue("Content-Type").orElse("application/json");
            if (status >= 200 && status < 300) {
                long[] usage = extractUsage(upstreamProtocol, body);
                return new ProxyResponse(true, status, ct, body, usage[0], usage[1], false, false, null);
            }
            boolean authErr = status == 401 || status == 403;
            boolean retryable = authErr || status == 429 || status >= 500;
            return new ProxyResponse(false, status, ct, body, 0L, 0L, retryable, authErr,
                    "Upstream HTTP " + status + ": " + truncate(body, 240));
        } catch (IOException ex) {
            return new ProxyResponse(false, 0, "application/json", "", 0L, 0L, true, false, ex.getMessage());
        } catch (InterruptedException ex) {
            Thread.currentThread().interrupt();
            return new ProxyResponse(false, 0, "application/json", "", 0L, 0L, true, false, "Interrupted");
        } catch (Exception ex) {
            return new ProxyResponse(false, 0, "application/json", "", 0L, 0L, true, false, ex.getMessage());
        }
    }

    private ProxyResponse sendStream(
            String targetUrl,
            String upstreamProtocol,
            String rawUpstreamBaseForBridge,
            String apiKey,
            String payloadJson,
            boolean viaBridge,
            Consumer<byte[]> onChunk
    ) {
        try {
            HttpRequest req = buildRequest(targetUrl, upstreamProtocol, rawUpstreamBaseForBridge, apiKey, payloadJson, viaBridge);
            HttpResponse<InputStream> resp = httpClient.send(req, HttpResponse.BodyHandlers.ofInputStream());
            int status = resp.statusCode();
            String ct = resp.headers().firstValue("Content-Type").orElse("text/event-stream");
            if (status < 200 || status >= 300) {
                String errBody = new String(resp.body().readAllBytes(), StandardCharsets.UTF_8);
                boolean authErr = status == 401 || status == 403;
                boolean retryable = authErr || status == 429 || status >= 500;
                return new ProxyResponse(false, status, ct, errBody, 0L, 0L, retryable, authErr,
                        "Upstream HTTP " + status + ": " + truncate(errBody, 240));
            }
            ByteArrayOutputStream collected = new ByteArrayOutputStream();
            byte[] buf = new byte[4096];
            try (InputStream in = resp.body()) {
                int n;
                while ((n = in.read(buf)) != -1) {
                    if (n == 0) continue;
                    byte[] chunk = java.util.Arrays.copyOf(buf, n);
                    collected.write(chunk);
                    if (onChunk != null) {
                        onChunk.accept(chunk);
                    }
                }
            }
            String fullSse = collected.toString(StandardCharsets.UTF_8);
            long[] usage = extractSseUsage(upstreamProtocol, fullSse);
            return new ProxyResponse(true, status, ct, fullSse, usage[0], usage[1], false, false, null);
        } catch (IOException ex) {
            return new ProxyResponse(false, 0, "text/event-stream", "", 0L, 0L, true, false, ex.getMessage());
        } catch (InterruptedException ex) {
            Thread.currentThread().interrupt();
            return new ProxyResponse(false, 0, "text/event-stream", "", 0L, 0L, true, false, "Interrupted");
        } catch (Exception ex) {
            return new ProxyResponse(false, 0, "text/event-stream", "", 0L, 0L, true, false, ex.getMessage());
        }
    }

    private HttpRequest buildRequest(
            String targetUrl,
            String upstreamProtocol,
            String rawUpstreamBaseForBridge,
            String apiKey,
            String payloadJson,
            boolean viaBridge
    ) {
        HttpRequest.Builder builder = HttpRequest.newBuilder()
                .uri(URI.create(targetUrl))
                .timeout(Duration.ofSeconds(120))
                .header("Content-Type", "application/json");
        if (viaBridge && rawUpstreamBaseForBridge != null && !rawUpstreamBaseForBridge.isBlank()) {
            builder.header("x-mateone-upstream-url", normalizeBridgeUpstreamBase(rawUpstreamBaseForBridge));
            builder.header("x-mateone-target-protocol", upstreamProtocol);
        }
        applyAuthHeaders(builder, upstreamProtocol, apiKey);
        return builder.POST(HttpRequest.BodyPublishers.ofString(payloadJson, StandardCharsets.UTF_8)).build();
    }

    private String rewriteModelField(String rawJson, String targetModelId) {
        if (rawJson == null || rawJson.isBlank() || targetModelId == null || targetModelId.isBlank()) {
            return rawJson == null ? "{}" : rawJson;
        }
        try {
            JsonNode node = objectMapper.readTree(rawJson);
            if (node instanceof ObjectNode obj) {
                obj.put("model", targetModelId.trim());
                return objectMapper.writeValueAsString(obj);
            }
        } catch (Exception ignored) {
            // pass raw body as-is if not parseable object
        }
        return rawJson;
    }

    private String optimizeLocalOllamaPayload(String upstreamBaseUrl, String payloadJson) {
        if (upstreamBaseUrl == null || !upstreamBaseUrl.contains(":11434")) {
            return payloadJson;
        }
        if (payloadJson == null || payloadJson.isBlank()) {
            return payloadJson;
        }
        try {
            JsonNode node = objectMapper.readTree(payloadJson);
            if (!(node instanceof ObjectNode obj)) {
                return payloadJson;
            }
            String modelLower = obj.path("model").asText("").toLowerCase(Locale.ROOT);
            boolean isReasoningModel = modelLower.contains("r1")
                    || modelLower.contains("thinking")
                    || modelLower.contains("qwq")
                    || modelLower.contains("reason");
            if (!isReasoningModel) {
                boolean changed = false;
                if (!obj.has("think")) {
                    obj.put("think", false);
                    changed = true;
                }
                if (!obj.has("reasoning_effort")) {
                    obj.put("reasoning_effort", "none");
                    changed = true;
                }
                if (changed) {
                    return objectMapper.writeValueAsString(obj);
                }
            }
        } catch (Exception ignored) {
            // leave payload untouched
        }
        return payloadJson;
    }

    private long[] extractUsage(String protocol, String body) {
        try {
            JsonNode root = objectMapper.readTree(body);
            JsonNode usage = root.path("usage");
            if ("anthropic".equals(protocol) || "openai-responses".equals(protocol)) {
                return new long[]{
                        usage.path("input_tokens").asLong(0L),
                        usage.path("output_tokens").asLong(0L)
                };
            }
            return new long[]{
                    usage.path("prompt_tokens").asLong(0L),
                    usage.path("completion_tokens").asLong(0L)
            };
        } catch (Exception ignored) {
            return new long[]{0L, 0L};
        }
    }

    private long[] extractSseUsage(String protocol, String fullSse) {
        long inTok = 0L;
        long outTok = 0L;
        for (String line : fullSse.split("\\R")) {
            if (!line.startsWith("data:")) continue;
            String data = line.substring(5).trim();
            if (data.isEmpty() || "[DONE]".equals(data)) continue;
            try {
                JsonNode root = objectMapper.readTree(data);
                if ("anthropic".equals(protocol)) {
                    String type = root.path("type").asText("");
                    if ("message_start".equals(type)) {
                        inTok = Math.max(inTok, root.path("message").path("usage").path("input_tokens").asLong(0L));
                    } else if ("message_delta".equals(type)) {
                        outTok = Math.max(outTok, root.path("usage").path("output_tokens").asLong(0L));
                    }
                } else if ("openai-responses".equals(protocol)) {
                    if ("response.completed".equals(root.path("type").asText(""))) {
                        JsonNode u = root.path("response").path("usage");
                        inTok = Math.max(inTok, u.path("input_tokens").asLong(0L));
                        outTok = Math.max(outTok, u.path("output_tokens").asLong(0L));
                    }
                } else if (root.has("usage") && !root.get("usage").isNull()) {
                    JsonNode u = root.path("usage");
                    inTok = Math.max(inTok, u.path("prompt_tokens").asLong(0L));
                    outTok = Math.max(outTok, u.path("completion_tokens").asLong(0L));
                }
            } catch (Exception ignored) {
                // skip non-JSON frame
            }
        }
        return new long[]{inTok, outTok};
    }

    private static String normalizeProtocol(String raw) {
        if (raw == null || raw.isBlank()) return "openai-chat";
        String low = raw.trim().toLowerCase(Locale.ROOT);
        if ("anthropic".equals(low) || "openai-responses".equals(low) || "openai-chat".equals(low)) {
            return low;
        }
        return "openai-chat";
    }

    private static String protocolPath(String protocol) {
        return switch (protocol) {
            case "anthropic" -> "/v1/messages";
            case "openai-responses" -> "/v1/responses";
            default -> "/v1/chat/completions";
        };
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

    static String resolveDirectUpstreamUrl(String rawBaseUrl, String path) {
        String clean = normalizeUpstreamBaseUrl(rawBaseUrl);
        if (path.startsWith("/v1/")) {
            if (VERSIONED_SUFFIX.matcher(clean).matches()) {
                return clean + path.substring(3);
            }
        }
        return clean + path;
    }

    private static String extractOrigin(String url) {
        try {
            URI uri = URI.create(url);
            int port = uri.getPort();
            return uri.getScheme() + "://" + uri.getHost() + (port > 0 ? ":" + port : "");
        } catch (Exception ignored) {
            return url;
        }
    }

    private static String inferVendor(String modelId, String ownedBy, String baseUrl) {
        String m = modelId == null ? "" : modelId.toLowerCase(Locale.ROOT);
        String o = ownedBy == null ? "" : ownedBy.toLowerCase(Locale.ROOT);
        String u = baseUrl == null ? "" : baseUrl.toLowerCase(Locale.ROOT);
        if (u.contains("openrouter.ai")) return "openrouter";
        if (u.contains("siliconflow.")) return "siliconflow";
        if (u.contains(":11434")) return "ollama";
        if (u.contains("bigmodel.cn") || m.startsWith("glm") || o.contains("zhipu")) return "zhipu";
        if (u.contains("moonshot.") || u.contains("kimi.com") || m.startsWith("kimi") || m.startsWith("moonshot")) return "moonshot";
        if (u.contains("dashscope") || m.startsWith("qwen") || m.startsWith("qwq")) return "alibaba";
        if (u.contains("volces.com") || m.startsWith("doubao")) return "volcengine";
        if (u.contains("minimax") || m.startsWith("minimax")) return "minimax";
        if (u.contains("stepfun") || m.startsWith("step-")) return "stepfun";
        if (m.startsWith("gpt") || m.startsWith("o1") || m.startsWith("o3") || m.startsWith("o4") || m.startsWith("codex") || o.contains("openai")) return "openai";
        if (m.startsWith("claude") || o.contains("anthropic")) return "anthropic";
        if (m.startsWith("deepseek") || o.contains("deepseek")) return "deepseek";
        if (m.startsWith("gemini") || o.contains("google")) return "google";
        return !o.isBlank() && !"system".equals(o) && !"organization".equals(o) ? o : "custom";
    }

    private static int inferContextWindow(String modelId) {
        String m = modelId.toLowerCase(Locale.ROOT);
        if (m.contains("gemini-2.5") || m.contains("gemini-2.0")) return 1_000_000;
        if (m.contains("gpt-5")) return 272_000;
        if (m.contains("gpt-4.1")) return 1_047_576;
        if (m.contains("claude")) return 200_000;
        if (m.contains("glm-4") || m.contains("kimi-k2") || m.contains("deepseek") || m.contains("qwen3")) return 128_000;
        return 128_000;
    }

    private static boolean inferThinking(String modelId, JsonNode item) {
        if (item.has("supports_thinking")) return item.path("supports_thinking").asBoolean(false);
        String m = modelId.toLowerCase(Locale.ROOT);
        return m.contains("reason") || m.contains("think") || m.contains("r1")
                || m.contains("qwq") || m.startsWith("o1") || m.startsWith("o3") || m.startsWith("o4")
                || m.contains("gpt-5") || m.contains("claude-opus-4") || m.contains("claude-sonnet-4")
                || m.contains("gemini-2.5") || m.contains("glm-4.7") || m.contains("kimi-k2-thinking");
    }

    private static boolean inferVision(String modelId, JsonNode item) {
        if (item.has("supports_vision")) return item.path("supports_vision").asBoolean(false);
        String m = modelId.toLowerCase(Locale.ROOT);
        if (m.contains("deepseek-chat") || m.contains("deepseek-reasoner") || m.contains("deepseek-r1") || m.contains("deepseek-v3")) {
            return false;
        }
        return m.contains("gpt-4o") || m.contains("gpt-4.1") || m.contains("gpt-5")
                || m.contains("claude") || m.contains("gemini") || m.contains("vision")
                || m.contains("-vl") || m.contains("kimi-k2.5") || m.contains("doubao-seed");
    }

    private static long[] inferSuggestedPricing(String modelId, String baseUrl, JsonNode item) {
        if (baseUrl != null && baseUrl.contains(":11434")) {
            return new long[]{0L, 0L};
        }
        JsonNode pricing = item.path("pricing");
        if (pricing.isObject()) {
            double promptPerTok = parseDoubleSafe(pricing.path("prompt").asText(""));
            double compPerTok = parseDoubleSafe(pricing.path("completion").asText(""));
            if (promptPerTok >= 0 && compPerTok >= 0 && (promptPerTok > 0 || compPerTok > 0)) {
                return new long[]{
                        Math.round(promptPerTok * 1_000_000D * 1_000_000D),
                        Math.round(compPerTok * 1_000_000D * 1_000_000D)
                };
            }
        }
        String m = modelId.toLowerCase(Locale.ROOT);
        if (m.contains("flash") || m.contains("haiku") || m.contains("mini")) return new long[]{300_000L, 1_500_000L};
        if (m.contains("opus")) return new long[]{15_000_000L, 75_000_000L};
        if (m.contains("sonnet")) return new long[]{3_000_000L, 15_000_000L};
        if (m.contains("gpt-5")) return new long[]{2_500_000L, 15_000_000L};
        if (m.contains("deepseek-reasoner") || m.contains("deepseek-r1")) return new long[]{550_000L, 2_190_000L};
        if (m.contains("deepseek")) return new long[]{270_000L, 1_100_000L};
        if (m.contains("gemini-2.5-pro")) return new long[]{1_250_000L, 10_000_000L};
        return new long[]{1_000_000L, 4_000_000L};
    }

    private static double parseDoubleSafe(String raw) {
        if (raw == null || raw.isBlank()) return -1D;
        try {
            return Double.parseDouble(raw.trim());
        } catch (NumberFormatException ignored) {
            return -1D;
        }
    }

    private static String firstNonBlank(String... values) {
        for (String v : values) {
            if (v != null && !v.isBlank()) return v.trim();
        }
        return "";
    }

    private static int firstPositiveInt(int... values) {
        for (int v : values) {
            if (v > 0) return v;
        }
        return 128_000;
    }

    private static String normalizeBridgeUpstreamBase(String rawBaseUrl) {
        String clean = normalizeUpstreamBaseUrl(rawBaseUrl);
        if (clean.endsWith("/v1")) {
            return clean.substring(0, clean.length() - 3);
        }
        return clean;
    }

    private static String truncate(String s, int max) {
        if (s == null) return "";
        return s.length() <= max ? s : s.substring(0, max) + "...";
    }
}
