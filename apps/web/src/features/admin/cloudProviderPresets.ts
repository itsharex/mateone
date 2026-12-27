export type ProviderCategory = 'official' | 'domestic_plan' | 'relay' | 'local';
export type CloudWireProtocol = 'openai-responses' | 'openai-chat' | 'anthropic';

export interface PresetModelSeed {
  modelId: string;
  displayName: string;
  inputPerMtok: number;
  outputPerMtok: number;
  contextWindow: number;
  supportsThinking: boolean;
  supportsVision: boolean;
}

export interface ProviderRegionPreset {
  id: string;
  labelKey: string;
  fallbackLabel: string;
  baseUrl: string;
  protocolType: CloudWireProtocol;
  regionTag: string;
  noteKey?: string;
  recommendedModels?: PresetModelSeed[];
}

export interface CloudProviderPreset {
  id: string;
  name: string;
  vendor: string;
  category: ProviderCategory;
  noKey?: boolean;
  defaultProtocol: CloudWireProtocol;
  defaultBaseUrl: string;
  defaultRegionTag: string;
  regions?: ProviderRegionPreset[];
  models: PresetModelSeed[];
}

export const CLOUD_PROVIDER_PRESETS: CloudProviderPreset[] = [
  {
    id: 'openai',
    name: 'OpenAI',
    vendor: 'openai',
    category: 'official',
    defaultProtocol: 'openai-responses',
    defaultBaseUrl: 'https://api.openai.com/v1',
    defaultRegionTag: 'global',
    models: [
      { modelId: 'gpt-5.4', displayName: 'GPT-5.4', inputPerMtok: 2.5, outputPerMtok: 15, contextWindow: 272000, supportsThinking: true, supportsVision: true },
      { modelId: 'gpt-5.3-codex', displayName: 'GPT-5.3 Codex', inputPerMtok: 1.75, outputPerMtok: 14, contextWindow: 272000, supportsThinking: true, supportsVision: true },
      { modelId: 'gpt-4.1', displayName: 'GPT-4.1', inputPerMtok: 2, outputPerMtok: 8, contextWindow: 1047576, supportsThinking: false, supportsVision: true },
      { modelId: 'o4-mini', displayName: 'o4-mini', inputPerMtok: 1.1, outputPerMtok: 4.4, contextWindow: 200000, supportsThinking: true, supportsVision: true },
    ],
  },
  {
    id: 'anthropic',
    name: 'Anthropic',
    vendor: 'anthropic',
    category: 'official',
    defaultProtocol: 'anthropic',
    defaultBaseUrl: 'https://api.anthropic.com',
    defaultRegionTag: 'global',
    models: [
      { modelId: 'claude-opus-4-6', displayName: 'Claude Opus 4.6', inputPerMtok: 15, outputPerMtok: 75, contextWindow: 200000, supportsThinking: true, supportsVision: true },
      { modelId: 'claude-sonnet-4-6', displayName: 'Claude Sonnet 4.6', inputPerMtok: 3, outputPerMtok: 15, contextWindow: 200000, supportsThinking: true, supportsVision: true },
      { modelId: 'claude-haiku-4-5', displayName: 'Claude Haiku 4.5', inputPerMtok: 0.8, outputPerMtok: 4, contextWindow: 200000, supportsThinking: false, supportsVision: true },
    ],
  },
  {
    id: 'deepseek',
    name: 'DeepSeek',
    vendor: 'deepseek',
    category: 'official',
    defaultProtocol: 'openai-chat',
    defaultBaseUrl: 'https://api.deepseek.com/v1',
    defaultRegionTag: 'cn',
    models: [
      { modelId: 'deepseek-chat', displayName: 'DeepSeek V3 Chat', inputPerMtok: 0.27, outputPerMtok: 1.1, contextWindow: 128000, supportsThinking: false, supportsVision: false },
      { modelId: 'deepseek-reasoner', displayName: 'DeepSeek R1 Reasoner', inputPerMtok: 0.55, outputPerMtok: 2.19, contextWindow: 128000, supportsThinking: true, supportsVision: false },
    ],
  },
  {
    id: 'google',
    name: 'Google Gemini',
    vendor: 'google',
    category: 'official',
    defaultProtocol: 'openai-chat',
    defaultBaseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    defaultRegionTag: 'global',
    models: [
      { modelId: 'gemini-2.5-pro', displayName: 'Gemini 2.5 Pro', inputPerMtok: 1.25, outputPerMtok: 10, contextWindow: 1048576, supportsThinking: true, supportsVision: true },
      { modelId: 'gemini-2.5-flash', displayName: 'Gemini 2.5 Flash', inputPerMtok: 0.3, outputPerMtok: 2.5, contextWindow: 1048576, supportsThinking: true, supportsVision: true },
    ],
  },
  {
    id: 'zhipu',
    name: 'Zhipu GLM',
    vendor: 'zhipu',
    category: 'domestic_plan',
    defaultProtocol: 'openai-chat',
    defaultBaseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    defaultRegionTag: 'cn',
    regions: [
      { id: 'payg', labelKey: 'admin.cloudImportRegionPayg', fallbackLabel: 'Pay-as-you-go', baseUrl: 'https://open.bigmodel.cn/api/paas/v4', protocolType: 'openai-chat', regionTag: 'cn' },
      { id: 'coding', labelKey: 'admin.cloudImportRegionCoding', fallbackLabel: 'Coding Plan', baseUrl: 'https://open.bigmodel.cn/api/coding/paas/v4', protocolType: 'openai-chat', regionTag: 'cn' },
      { id: 'anthropic', labelKey: 'admin.cloudImportRegionAnthropic', fallbackLabel: 'Anthropic Compat', baseUrl: 'https://open.bigmodel.cn/api/anthropic', protocolType: 'anthropic', regionTag: 'cn' },
    ],
    models: [
      { modelId: 'glm-4.7', displayName: 'GLM-4.7', inputPerMtok: 0.8, outputPerMtok: 2.4, contextWindow: 128000, supportsThinking: true, supportsVision: true },
      { modelId: 'glm-4.5-air', displayName: 'GLM-4.5 Air', inputPerMtok: 0.25, outputPerMtok: 0.9, contextWindow: 128000, supportsThinking: false, supportsVision: false },
      { modelId: 'glm-4.5-flash', displayName: 'GLM-4.5 Flash', inputPerMtok: 0, outputPerMtok: 0, contextWindow: 128000, supportsThinking: false, supportsVision: false },
    ],
  },
  {
    id: 'moonshot',
    name: 'Kimi / Moonshot',
    vendor: 'moonshot',
    category: 'domestic_plan',
    defaultProtocol: 'openai-chat',
    defaultBaseUrl: 'https://api.moonshot.cn/v1',
    defaultRegionTag: 'cn',
    regions: [
      { id: 'cn', labelKey: 'admin.cloudImportRegionCn', fallbackLabel: 'China', baseUrl: 'https://api.moonshot.cn/v1', protocolType: 'openai-chat', regionTag: 'cn' },
      { id: 'global', labelKey: 'admin.cloudImportRegionGlobal', fallbackLabel: 'Global', baseUrl: 'https://api.moonshot.ai/v1', protocolType: 'openai-chat', regionTag: 'global' },
      { id: 'kimi_code', labelKey: 'admin.cloudImportRegionCoding', fallbackLabel: 'Kimi Code', baseUrl: 'https://api.kimi.com/coding', protocolType: 'anthropic', regionTag: 'cn' },
    ],
    models: [
      { modelId: 'kimi-k2.5', displayName: 'Kimi K2.5', inputPerMtok: 0.6, outputPerMtok: 2.5, contextWindow: 256000, supportsThinking: true, supportsVision: true },
      { modelId: 'kimi-k2-thinking', displayName: 'Kimi K2 Thinking', inputPerMtok: 0.6, outputPerMtok: 2.5, contextWindow: 256000, supportsThinking: true, supportsVision: false },
      { modelId: 'moonshot-v1-128k', displayName: 'Moonshot V1 128K', inputPerMtok: 0.85, outputPerMtok: 0.85, contextWindow: 128000, supportsThinking: false, supportsVision: false },
    ],
  },
  {
    id: 'alibaba',
    name: 'DashScope (Qwen)',
    vendor: 'alibaba',
    category: 'domestic_plan',
    defaultProtocol: 'openai-chat',
    defaultBaseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    defaultRegionTag: 'cn',
    regions: [
      { id: 'cn', labelKey: 'admin.cloudImportRegionCn', fallbackLabel: 'China', baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', protocolType: 'openai-chat', regionTag: 'cn' },
      { id: 'intl', labelKey: 'admin.cloudImportRegionIntl', fallbackLabel: 'International', baseUrl: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1', protocolType: 'openai-chat', regionTag: 'sg' },
    ],
    models: [
      { modelId: 'qwen3-coder-plus', displayName: 'Qwen3 Coder Plus', inputPerMtok: 0.6, outputPerMtok: 3, contextWindow: 256000, supportsThinking: false, supportsVision: false },
      { modelId: 'qwen3-max', displayName: 'Qwen3 Max', inputPerMtok: 1.2, outputPerMtok: 6, contextWindow: 256000, supportsThinking: true, supportsVision: false },
      { modelId: 'qwen-plus', displayName: 'Qwen Plus', inputPerMtok: 0.4, outputPerMtok: 1.2, contextWindow: 128000, supportsThinking: false, supportsVision: false },
      { modelId: 'qwq-plus', displayName: 'QwQ Plus', inputPerMtok: 0.8, outputPerMtok: 2.4, contextWindow: 128000, supportsThinking: true, supportsVision: false },
    ],
  },
  {
    id: 'volcengine',
    name: 'Volcengine Ark',
    vendor: 'volcengine',
    category: 'domestic_plan',
    defaultProtocol: 'openai-chat',
    defaultBaseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
    defaultRegionTag: 'cn',
    regions: [
      { id: 'payg', labelKey: 'admin.cloudImportRegionPayg', fallbackLabel: 'Pay-as-you-go', baseUrl: 'https://ark.cn-beijing.volces.com/api/v3', protocolType: 'openai-chat', regionTag: 'cn' },
      { id: 'coding', labelKey: 'admin.cloudImportRegionCoding', fallbackLabel: 'Coding Plan', baseUrl: 'https://ark.cn-beijing.volces.com/api/coding/v3', protocolType: 'openai-chat', regionTag: 'cn' },
    ],
    models: [
      { modelId: 'doubao-seed-2-0-pro', displayName: 'Doubao Seed 2.0 Pro', inputPerMtok: 0.5, outputPerMtok: 2, contextWindow: 256000, supportsThinking: true, supportsVision: true },
      { modelId: 'doubao-seed-code', displayName: 'Doubao Seed Code', inputPerMtok: 0.3, outputPerMtok: 1.2, contextWindow: 256000, supportsThinking: true, supportsVision: false },
      { modelId: 'deepseek-v3-250324', displayName: 'Ark DeepSeek V3', inputPerMtok: 0.27, outputPerMtok: 1.1, contextWindow: 128000, supportsThinking: false, supportsVision: false },
    ],
  },
  {
    id: 'minimax',
    name: 'MiniMax',
    vendor: 'minimax',
    category: 'domestic_plan',
    defaultProtocol: 'anthropic',
    defaultBaseUrl: 'https://api.minimaxi.com/anthropic',
    defaultRegionTag: 'cn',
    regions: [
      { id: 'cn', labelKey: 'admin.cloudImportRegionCn', fallbackLabel: 'China', baseUrl: 'https://api.minimaxi.com/anthropic', protocolType: 'anthropic', regionTag: 'cn' },
      { id: 'global', labelKey: 'admin.cloudImportRegionGlobal', fallbackLabel: 'Global', baseUrl: 'https://api.minimax.io/anthropic', protocolType: 'anthropic', regionTag: 'global' },
    ],
    models: [
      { modelId: 'MiniMax-M2.5', displayName: 'MiniMax M2.5', inputPerMtok: 0.3, outputPerMtok: 1.2, contextWindow: 200000, supportsThinking: true, supportsVision: false },
      { modelId: 'MiniMax-M2.1', displayName: 'MiniMax M2.1', inputPerMtok: 0.2, outputPerMtok: 0.8, contextWindow: 200000, supportsThinking: false, supportsVision: false },
    ],
  },
  {
    id: 'openrouter',
    name: 'OpenRouter',
    vendor: 'openrouter',
    category: 'relay',
    defaultProtocol: 'openai-chat',
    defaultBaseUrl: 'https://openrouter.ai/api/v1',
    defaultRegionTag: 'global',
    models: [
      { modelId: 'openai/gpt-5.4', displayName: 'GPT-5.4 (OR)', inputPerMtok: 2.5, outputPerMtok: 15, contextWindow: 272000, supportsThinking: true, supportsVision: true },
      { modelId: 'anthropic/claude-sonnet-4.6', displayName: 'Claude Sonnet 4.6 (OR)', inputPerMtok: 3, outputPerMtok: 15, contextWindow: 200000, supportsThinking: true, supportsVision: true },
      { modelId: 'google/gemini-2.5-pro', displayName: 'Gemini 2.5 Pro (OR)', inputPerMtok: 1.25, outputPerMtok: 10, contextWindow: 1048576, supportsThinking: true, supportsVision: true },
      { modelId: 'deepseek/deepseek-r1', displayName: 'DeepSeek R1 (OR)', inputPerMtok: 0.55, outputPerMtok: 2.19, contextWindow: 128000, supportsThinking: true, supportsVision: false },
    ],
  },
  {
    id: 'siliconflow',
    name: 'SiliconFlow',
    vendor: 'siliconflow',
    category: 'relay',
    defaultProtocol: 'openai-chat',
    defaultBaseUrl: 'https://api.siliconflow.cn/v1',
    defaultRegionTag: 'cn',
    models: [
      { modelId: 'Pro/deepseek-ai/DeepSeek-V3', displayName: 'DeepSeek V3 (SF)', inputPerMtok: 0.27, outputPerMtok: 1.1, contextWindow: 128000, supportsThinking: false, supportsVision: false },
      { modelId: 'Pro/deepseek-ai/DeepSeek-R1', displayName: 'DeepSeek R1 (SF)', inputPerMtok: 0.55, outputPerMtok: 2.19, contextWindow: 128000, supportsThinking: true, supportsVision: false },
      { modelId: 'Qwen/Qwen2.5-Coder-32B-Instruct', displayName: 'Qwen2.5 Coder 32B', inputPerMtok: 0.18, outputPerMtok: 0.18, contextWindow: 128000, supportsThinking: false, supportsVision: false },
    ],
  },
  {
    id: 'magpie',
    name: 'Magpie Gateway',
    vendor: 'magpie',
    category: 'local',
    noKey: true,
    defaultProtocol: 'openai-chat',
    defaultBaseUrl: 'http://host.docker.internal:3425/v1',
    defaultRegionTag: 'local',
    regions: [
      { id: 'docker', labelKey: 'admin.cloudImportRegionDocker', fallbackLabel: 'Docker Host', baseUrl: 'http://host.docker.internal:3425/v1', protocolType: 'openai-chat', regionTag: 'local' },
      { id: 'localhost', labelKey: 'admin.cloudImportRegionLocal', fallbackLabel: '127.0.0.1', baseUrl: 'http://127.0.0.1:3425/v1', protocolType: 'openai-chat', regionTag: 'local' },
    ],
    models: [],
  },
  {
    id: 'ollama',
    name: 'Ollama',
    vendor: 'ollama',
    category: 'local',
    noKey: true,
    defaultProtocol: 'openai-chat',
    defaultBaseUrl: 'http://host.docker.internal:11434/v1',
    defaultRegionTag: 'local',
    regions: [
      { id: 'docker', labelKey: 'admin.cloudImportRegionDocker', fallbackLabel: 'Docker Host', baseUrl: 'http://host.docker.internal:11434/v1', protocolType: 'openai-chat', regionTag: 'local' },
      { id: 'localhost', labelKey: 'admin.cloudImportRegionLocal', fallbackLabel: '127.0.0.1', baseUrl: 'http://127.0.0.1:11434/v1', protocolType: 'openai-chat', regionTag: 'local' },
    ],
    models: [
      { modelId: 'qwen3.5:9b', displayName: 'Qwen 3.5 9B', inputPerMtok: 0, outputPerMtok: 0, contextWindow: 128000, supportsThinking: false, supportsVision: false },
      { modelId: 'qwen2.5-coder:14b', displayName: 'Qwen 2.5 Coder 14B', inputPerMtok: 0, outputPerMtok: 0, contextWindow: 128000, supportsThinking: false, supportsVision: false },
      { modelId: 'deepseek-r1:14b', displayName: 'DeepSeek R1 14B', inputPerMtok: 0, outputPerMtok: 0, contextWindow: 128000, supportsThinking: true, supportsVision: false },
    ],
  },
  {
    id: 'custom',
    name: 'Custom Relay',
    vendor: 'custom',
    category: 'relay',
    defaultProtocol: 'openai-chat',
    defaultBaseUrl: '',
    defaultRegionTag: 'global',
    models: [],
  },
];

const ENDPOINT_SUFFIXES = [
  '/chat/completions',
  '/responses',
  '/messages',
  '/models',
  '/api/tags',
  '/api/chat',
  '/api/generate',
] as const;

export function normalizeUpstreamBaseUrl(raw: string): string {
  let clean = raw.trim().replace(/\/+$/, '');
  let changed = true;
  while (changed && clean.length > 0) {
    changed = false;
    const lower = clean.toLowerCase();
    for (const suffix of ENDPOINT_SUFFIXES) {
      if (lower.endsWith(suffix)) {
        clean = clean.slice(0, -suffix.length).replace(/\/+$/, '');
        changed = true;
        break;
      }
    }
  }
  return clean;
}

export function parseApiKeyPool(raw: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of raw.split(/[\r\n,]+/)) {
    const trimmed = part.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
  }
  return out;
}

export interface EditableImportModelRow extends PresetModelSeed {
  upstreamModelId: string;
  selected: boolean;
  source: 'preset' | 'discovered' | 'custom';
}

export function buildBatchImportPayload(params: {
  providerName: string;
  vendor: string;
  protocolType: CloudWireProtocol;
  upstreamBaseUrl: string;
  apiKeysRaw: string;
  channelPrefix: string;
  priority: number;
  weight: number;
  region: string;
  rpmLimit: number;
  createChannels: boolean;
  aliasPrefix: string;
  rows: EditableImportModelRow[];
}) {
  const prefix = params.aliasPrefix.trim();
  const selectedRows = params.rows.filter((r) => r.selected && r.upstreamModelId.trim().length > 0);
  const models = selectedRows.map((r, idx) => {
    const baseAlias = r.modelId.trim() || r.upstreamModelId.trim();
    const finalModelId = prefix && !baseAlias.startsWith(prefix) ? `${prefix}${baseAlias}` : baseAlias;
    return {
      modelId: finalModelId,
      upstreamModelId: r.upstreamModelId.trim(),
      displayName: r.displayName.trim() || finalModelId,
      inputCostPerMtokMicros: Math.max(0, Math.round((Number(r.inputPerMtok) || 0) * 1_000_000)),
      outputCostPerMtokMicros: Math.max(0, Math.round((Number(r.outputPerMtok) || 0) * 1_000_000)),
      contextWindow: Math.max(1024, Math.round(Number(r.contextWindow) || 128000)),
      supportsThinking: r.supportsThinking,
      supportsVision: r.supportsVision,
      enabled: true,
      sortOrder: 100 + idx,
    };
  });

  return {
    providerName: params.providerName.trim() || params.vendor.trim() || 'custom',
    vendor: params.vendor.trim().toLowerCase() || 'custom',
    protocolType: params.protocolType,
    upstreamBaseUrl: normalizeUpstreamBaseUrl(params.upstreamBaseUrl),
    apiKeys: parseApiKeyPool(params.apiKeysRaw),
    channelPrefix: params.channelPrefix.trim() || params.providerName.trim() || params.vendor.trim() || 'custom',
    priority: Number.isFinite(params.priority) ? Math.round(params.priority) : 10,
    weight: Math.max(1, Number.isFinite(params.weight) ? Math.round(params.weight) : 100),
    region: params.region.trim().toLowerCase() || 'global',
    rpmLimit: Math.max(0, Number.isFinite(params.rpmLimit) ? Math.round(params.rpmLimit) : 0),
    createChannels: params.createChannels,
    models,
  };
}
