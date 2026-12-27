import { describe, expect, it } from 'vitest';
import {
  CLOUD_PROVIDER_PRESETS,
  buildBatchImportPayload,
  normalizeUpstreamBaseUrl,
  parseApiKeyPool,
} from '../features/admin/cloudProviderPresets';

describe('cloudProviderPresets & batch import helpers', () => {
  it('normalizes pasted full endpoint URLs cleanly', () => {
    expect(normalizeUpstreamBaseUrl('https://api.openai.com/v1/chat/completions/')).toBe(
      'https://api.openai.com/v1',
    );
    expect(normalizeUpstreamBaseUrl('https://open.bigmodel.cn/api/paas/v4/chat/completions')).toBe(
      'https://open.bigmodel.cn/api/paas/v4',
    );
    expect(normalizeUpstreamBaseUrl('https://ark.cn-beijing.volces.com/api/coding/v3/chat/completions')).toBe(
      'https://ark.cn-beijing.volces.com/api/coding/v3',
    );
    expect(normalizeUpstreamBaseUrl('https://api.openai.com/v1/responses')).toBe(
      'https://api.openai.com/v1',
    );
    expect(normalizeUpstreamBaseUrl('https://api.anthropic.com/v1/messages')).toBe(
      'https://api.anthropic.com/v1',
    );
    expect(normalizeUpstreamBaseUrl('http://host.docker.internal:11434/api/tags')).toBe(
      'http://host.docker.internal:11434',
    );
  });

  it('parses and deduplicates multi-key pool inputs', () => {
    expect(parseApiKeyPool('  key-one \n\n key-two, key-one \r\n key-three  ')).toEqual([
      'key-one',
      'key-two',
      'key-three',
    ]);
    expect(parseApiKeyPool('   \n , ')).toEqual([]);
  });

  it('contains valid curated presets with unique IDs and supported wire protocols', () => {
    const ids = new Set<string>();
    const validProtocols = new Set(['openai-responses', 'openai-chat', 'anthropic']);
    for (const preset of CLOUD_PROVIDER_PRESETS) {
      expect(ids.has(preset.id)).toBe(false);
      ids.add(preset.id);
      expect(validProtocols.has(preset.defaultProtocol)).toBe(true);
      if (preset.regions) {
        for (const r of preset.regions) {
          expect(validProtocols.has(r.protocolType)).toBe(true);
          expect(r.baseUrl.length).toBeGreaterThan(0);
        }
      }
    }
    expect(ids.has('zhipu')).toBe(true);
    expect(ids.has('moonshot')).toBe(true);
    expect(ids.has('volcengine')).toBe(true);
    expect(ids.has('ollama')).toBe(true);
  });

  it('builds batch import payload with alias prefix and micro-USD pricing', () => {
    const payload = buildBatchImportPayload({
      providerName: 'Zhipu GLM',
      vendor: 'ZHIPU',
      protocolType: 'openai-chat',
      upstreamBaseUrl: 'https://open.bigmodel.cn/api/coding/paas/v4/chat/completions',
      apiKeysRaw: 'alpha-key\nbeta-key\nalpha-key',
      channelPrefix: 'GLM Coding',
      priority: 10,
      weight: 100,
      region: 'CN',
      rpmLimit: 60,
      createChannels: true,
      aliasPrefix: 'glm/',
      rows: [
        {
          modelId: 'glm-4.7',
          upstreamModelId: 'glm-4.7',
          displayName: 'GLM 4.7',
          inputPerMtok: 0.8,
          outputPerMtok: 2.4,
          contextWindow: 128000,
          supportsThinking: true,
          supportsVision: true,
          selected: true,
          source: 'preset',
        },
        {
          modelId: 'skip-me',
          upstreamModelId: 'skip-me',
          displayName: 'Skip',
          inputPerMtok: 1,
          outputPerMtok: 2,
          contextWindow: 128000,
          supportsThinking: false,
          supportsVision: false,
          selected: false,
          source: 'preset',
        },
      ],
    });

    expect(payload.vendor).toBe('zhipu');
    expect(payload.region).toBe('cn');
    expect(payload.upstreamBaseUrl).toBe('https://open.bigmodel.cn/api/coding/paas/v4');
    expect(payload.apiKeys).toEqual(['alpha-key', 'beta-key']);
    expect(payload.models).toHaveLength(1);
    expect(payload.models[0]).toMatchObject({
      modelId: 'glm/glm-4.7',
      upstreamModelId: 'glm-4.7',
      inputCostPerMtokMicros: 800000,
      outputCostPerMtokMicros: 2400000,
      contextWindow: 128000,
      supportsThinking: true,
      supportsVision: true,
    });
  });
});
