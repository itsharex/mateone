package vip.mate.mateone.application.port;

import java.util.List;
import java.util.Map;
import java.util.function.Consumer;

public interface CloudLlmProxyPort {

    record ProxyRequest(
            String incomingProtocol,
            String upstreamProtocol,
            String upstreamBaseUrl,
            String upstreamApiKey,
            String targetModelId,
            String rawRequestBodyJson,
            boolean stream,
            Map<String, String> extraHeaders
    ) {
    }

    record ProxyResponse(
            boolean success,
            int httpStatus,
            String contentType,
            String body,
            long inputTokens,
            long outputTokens,
            boolean retryable,
            boolean authError,
            String errorMessage
    ) {
    }

    record DiscoverModelsRequest(
            String protocolType,
            String upstreamBaseUrl,
            String upstreamApiKey
    ) {
    }

    record DiscoveredUpstreamModel(
            String modelId,
            String displayName,
            String vendor,
            String protocolType,
            int contextWindow,
            boolean supportsThinking,
            boolean supportsVision,
            long suggestedInputCostPerMtokMicros,
            long suggestedOutputCostPerMtokMicros
    ) {
    }

    record DiscoverModelsResult(
            boolean success,
            int httpStatus,
            String normalizedBaseUrl,
            String endpointTried,
            List<DiscoveredUpstreamModel> models,
            String errorMessage
    ) {
    }

    record ProbeModelRequest(
            String protocolType,
            String upstreamBaseUrl,
            String upstreamApiKey,
            String targetModelId
    ) {
    }

    record ProbeModelResult(
            boolean ok,
            int httpStatus,
            long latencyMs,
            String normalizedBaseUrl,
            String resolvedModel,
            String replyPreview,
            String errorMessage
    ) {
    }

    ProxyResponse execute(ProxyRequest request);

    ProxyResponse executeStream(ProxyRequest request, Consumer<byte[]> onChunk);

    default DiscoverModelsResult discoverModels(DiscoverModelsRequest request) {
        String normalized = request != null && request.upstreamBaseUrl() != null
                ? request.upstreamBaseUrl().trim()
                : "";
        return new DiscoverModelsResult(
                false,
                0,
                normalized,
                "",
                List.of(),
                "Model discovery is not supported by this proxy adapter"
        );
    }

    default ProbeModelResult probeModel(ProbeModelRequest request) {
        String normalized = request != null && request.upstreamBaseUrl() != null
                ? request.upstreamBaseUrl().trim()
                : "";
        return new ProbeModelResult(
                false,
                0,
                0L,
                normalized,
                request != null ? request.targetModelId() : null,
                null,
                "Model probing is not supported by this proxy adapter"
        );
    }
}
