import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  MODEL_PICKER_FAVORITES_KEY,
  MODEL_PICKER_RECENT_KEY,
  assessModelSwitchWindow,
  buildModelPickerRailItems,
  classifyModelOption,
  compareModelNames,
  extractBrandTabsForOptions,
  matchesRailFilter,
  readFavoriteModels,
  readRecentModels,
  recordRecentModel,
  resolveOptionRailKey,
  toggleFavoriteModel,
} from '../modelPickerState';
import { buildModelSourceOptions } from '../workspaceRouting';
import { hasProviderLogoBrand, resolveCliBrandKey } from '../../models/ProviderLogo';

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear: () => store.clear(),
    getItem: (key: string) => store.get(key) ?? null,
    key: (index: number) => Array.from(store.keys())[index] ?? null,
    removeItem: (key: string) => {
      store.delete(key);
    },
    setItem: (key: string, value: string) => {
      store.set(key, String(value));
    },
  };
}

describe('modelPickerState', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', createMemoryStorage());
  });

  it('classifies model options into the correct rail categories', () => {
    expect(classifyModelOption({ value: 'auto', label: 'Auto' })).toBe('all');
    expect(classifyModelOption({ value: 'none', label: 'Fallback' })).toBe('all');
    expect(classifyModelOption({ value: 'cli::codex', label: 'Codex CLI' })).toBe('cli');
    expect(
      classifyModelOption({ value: 'local::magpie::http://127.0.0.1:3425::gpt-5', label: 'GPT-5' }),
    ).toBe('magpie');
    expect(
      classifyModelOption({ value: 'local::ollama::qwen3:8b', label: 'Qwen 3 8B' }),
    ).toBe('local');
    expect(classifyModelOption({ value: 'cloud::deepseek-v3', label: 'DeepSeek V3' })).toBe('cloud');
    expect(classifyModelOption({ value: 'custom::prov-1::glm-5', label: 'GLM-5' })).toBe('custom');
  });

  it('toggles and persists favorite models while ignoring auto/none', () => {
    expect(toggleFavoriteModel('auto')).toEqual([]);
    expect(toggleFavoriteModel('none')).toEqual([]);

    expect(toggleFavoriteModel('cli::codex')).toEqual(['cli::codex']);
    expect(toggleFavoriteModel('local::ollama::qwen3')).toEqual([
      'local::ollama::qwen3',
      'cli::codex',
    ]);
    expect(readFavoriteModels()).toEqual(['local::ollama::qwen3', 'cli::codex']);

    expect(toggleFavoriteModel('cli::codex')).toEqual(['local::ollama::qwen3']);
    expect(JSON.parse(localStorage.getItem(MODEL_PICKER_FAVORITES_KEY) || '[]')).toEqual([
      'local::ollama::qwen3',
    ]);
  });

  it('records MRU recent models capped at 8 entries without duplicates', () => {
    expect(recordRecentModel('auto')).toEqual([]);
    expect(recordRecentModel('none')).toEqual([]);

    for (let i = 1; i <= 10; i += 1) {
      recordRecentModel(`cli::agent-${i}`);
    }
    expect(readRecentModels()).toHaveLength(8);
    expect(readRecentModels()[0]).toBe('cli::agent-10');
    expect(readRecentModels()[7]).toBe('cli::agent-3');

    recordRecentModel('cli::agent-5');
    expect(readRecentModels()[0]).toBe('cli::agent-5');
    expect(readRecentModels()).toHaveLength(8);
    expect(JSON.parse(localStorage.getItem(MODEL_PICKER_RECENT_KEY) || '[]')[0]).toBe(
      'cli::agent-5',
    );
  });

  it('assesses context window switch risk accurately', () => {
    expect(assessModelSwitchWindow(0, 'local::ollama::deepseek-r1', 'DeepSeek')).toEqual({
      level: 'ok',
      projectedPct: 0,
      targetLimit: 128_000,
    });

    expect(assessModelSwitchWindow(50_000, 'auto', 'Auto').level).toBe('ok');

    // DeepSeek window is 128k: 105k is ~82% (warn), 140k is ~109% (overflow)
    expect(assessModelSwitchWindow(105_000, 'cloud::deepseek-v3', 'DeepSeek V3')).toEqual({
      level: 'warn',
      projectedPct: 82,
      targetLimit: 128_000,
    });
    expect(assessModelSwitchWindow(140_000, 'cloud::deepseek-v3', 'DeepSeek V3')).toEqual({
      level: 'overflow',
      projectedPct: 109,
      targetLimit: 128_000,
    });

    // Gemini 2 window is 1M: 140k is well within limits
    expect(assessModelSwitchWindow(140_000, 'cloud::gemini-2.5-pro', 'Gemini 2.5 Pro')).toEqual({
      level: 'ok',
      projectedPct: 14,
      targetLimit: 1_000_000,
    });
  });

  it('builds per-source brand logo rail items with dividers', () => {
    const items = buildModelPickerRailItems(
      [
        { value: 'auto', label: 'Auto' },
        {
          value: 'local::magpie::http://127.0.0.1:3425::gpt-5',
          label: 'GPT-5',
          railKey: 'magpie',
          railLabel: 'Magpie',
          railBrand: 'magpie',
          railKind: 'provider',
          railRouteBadge: true,
        },
        {
          value: 'local::magpie::http://127.0.0.1:3425::claude-4',
          label: 'Claude 4',
        },
        {
          value: 'local::ollama::qwen3:8b',
          label: 'Qwen 3 8B',
        },
        {
          value: 'custom::prov-1::glm-5',
          label: 'GLM-5',
          description: 'Zhipu Relay',
        },
        {
          value: 'cloud::deepseek-v3',
          label: 'DeepSeek V3',
        },
        { value: 'cli::claude-code', label: 'Claude Code CLI' },
        { value: 'cli::codex', label: 'Codex CLI' },
        { value: 'cli::cursor', label: 'Cursor Agent CLI' },
        { value: 'cli::aider', label: 'Aider CLI' },
      ],
      {
        all: 'All sources',
        cloud: 'Cloud',
        magpie: 'Magpie',
        local: 'Local models',
        custom: 'Custom',
      },
    );

    expect(items.map((i) => i.id)).toEqual([
      'all',
      'magpie',
      'local:ollama',
      'custom:prov-1',
      'cloud',
      'cli:claude-code',
      'cli:codex',
      'cli:cursor',
      'cli:aider',
    ]);
    expect(items[0]).toMatchObject({ kind: 'all', count: 10 });
    expect(items[0]?.separatorBefore).toBeUndefined();
    expect(items[1]).toMatchObject({
      id: 'magpie',
      kind: 'provider',
      brand: 'magpie',
      routeBadge: true,
      count: 2,
      separatorBefore: true,
    });
    expect(items[2]).toMatchObject({
      id: 'local:ollama',
      kind: 'provider',
      label: 'Ollama',
      brand: 'ollama',
      count: 1,
    });
    expect(items[3]).toMatchObject({
      id: 'custom:prov-1',
      kind: 'provider',
      label: 'Zhipu Relay',
      count: 1,
    });
    expect(items[4]).toMatchObject({
      id: 'cloud',
      kind: 'provider',
      label: 'Cloud',
      brand: 'mateone',
      count: 1,
    });
    expect(items[5]).toMatchObject({
      id: 'cli:claude-code',
      kind: 'cli',
      brand: 'claude-code',
      count: 1,
      separatorBefore: true,
    });
    expect(items[6]).toMatchObject({ id: 'cli:codex', kind: 'cli', brand: 'codex-cli', count: 1 });
    expect(items[7]).toMatchObject({ id: 'cli:cursor', kind: 'cli', brand: 'cursor', count: 1 });
    expect(items[8]).toMatchObject({ id: 'cli:aider', kind: 'cli', brand: 'aider', count: 1 });
    expect(resolveOptionRailKey({ value: 'cli::kimi-code', label: 'Kimi Code CLI' })).toBe('cli:kimi-code');
  });

  it('maps CLI harness kinds to dedicated vector brand marks with zero fallback gaps', () => {
    expect(resolveCliBrandKey('claude-code', 'anthropic')).toBe('claude-code');
    expect(resolveCliBrandKey('codex', 'openai')).toBe('codex-cli');
    expect(resolveCliBrandKey('pi', 'pi')).toBe('pi');
    expect(resolveCliBrandKey('cursor', 'cursor')).toBe('cursor');
    expect(resolveCliBrandKey('aider', 'aider')).toBe('aider');

    const expectedBrands = [
      'claude-code',
      'codex-cli',
      'cursor',
      'aider',
      'pi',
      'magpie',
      'ollama',
      'moonshot',
      'google',
      'alibaba',
      'opencode',
      'deepseek',
      'openai',
      'anthropic',
      'factory',
      'goose',
      'amp',
      'cline',
      'augment',
      'kilo',
      'crush',
      'openhands',
      'atlassian',
      'roocode',
      'plandex',
    ];
    for (const brand of expectedBrands) {
      expect(hasProviderLogoBrand(brand), `missing SVG brand mark for "${brand}"`).toBe(true);
    }
  });

  it('sorts model names by family ascending and version descending (Cindy-style)', () => {
    const models = [
      { value: 'cloud::gpt-4.1', label: 'GPT-4.1' },
      { value: 'cloud::deepseek-v3', label: 'DeepSeek V3' },
      { value: 'cloud::gpt-5.4', label: 'GPT-5.4' },
      { value: 'cloud::claude-sonnet-4-6', label: 'Claude Sonnet 4.6' },
      { value: 'cloud::deepseek-v4.1', label: 'DeepSeek V4.1' },
      { value: 'cloud::gpt-5.3', label: 'GPT-5.3' },
    ];
    expect(models.sort(compareModelNames).map((m) => m.label)).toEqual([
      'Claude Sonnet 4.6',
      'DeepSeek V4.1',
      'DeepSeek V3',
      'GPT-5.4',
      'GPT-5.3',
      'GPT-4.1',
    ]);
  });

  it('extracts deduplicated sorted brand filter tabs when at least 2 brands exist', () => {
    expect(
      extractBrandTabsForOptions([
        { value: 'cloud::deepseek-flash', label: 'DeepSeek Flash', brandKey: 'deepseek', brandLabel: 'DeepSeek' },
        { value: 'cloud::deepseek-v3', label: 'DeepSeek V3', brandKey: 'deepseek', brandLabel: 'DeepSeek' },
      ]),
    ).toEqual([]);

    const tabs = extractBrandTabsForOptions([
      { value: 'auto', label: 'Auto', brandKey: 'mateone' },
      { value: 'local::magpie::http://127.0.0.1:3425::glm-5', label: 'GLM 5', brandKey: 'zhipu', brandLabel: 'Zhipu GLM' },
      { value: 'local::magpie::http://127.0.0.1:3425::deepseek-r1', label: 'DeepSeek R1', brandKey: 'deepseek', brandLabel: 'DeepSeek' },
      { value: 'local::magpie::http://127.0.0.1:3425::deepseek-v3', label: 'DeepSeek V3', brandKey: 'deepseek', brandLabel: 'DeepSeek' },
    ]);
    expect(tabs).toEqual([
      { key: 'deepseek', label: 'DeepSeek', brand: 'deepseek', count: 2 },
      { key: 'zhipu', label: 'Zhipu GLM', brand: 'zhipu', count: 1 },
    ]);
  });

  it('filters unconfigured cloud models, drops wallet balance noise, and orders sources cloud->magpie->local->cli', () => {
    const opts = buildModelSourceOptions({
      t: (k) => k,
      locale: 'zh-CN',
      cloudModels: [
        {
          id: 'mcm_1',
          modelId: 'gpt-5.4',
          displayName: 'GPT-5.4',
          vendor: 'openai',
          protocolType: 'openai-responses',
          upstreamBaseUrl: 'https://api.openai.com/v1',
          configured: false,
          inputCostPerMtokMicros: 2_500_000,
          outputCostPerMtokMicros: 15_000_000,
          contextWindow: 272_000,
          supportsThinking: true,
          supportsVision: true,
          enabled: true,
          sortOrder: 10,
        },
        {
          id: 'mcm_2',
          modelId: 'deepseek-flash',
          displayName: 'DeepSeek Flash',
          vendor: 'deepseek',
          protocolType: 'openai-chat',
          upstreamBaseUrl: 'https://api.deepseek.com/v1',
          configured: true,
          inputCostPerMtokMicros: 100_000,
          outputCostPerMtokMicros: 400_000,
          contextWindow: 128_000,
          supportsThinking: false,
          supportsVision: false,
          enabled: true,
          sortOrder: 100,
        },
      ],
      wallet: {
        accountId: 'acc_1',
        planTier: 'starter',
        balanceUsdMicros: 5_000_000,
        monthlyGrantUsdMicros: 5_000_000,
        totalSpentUsdMicros: 0,
        totalRechargedUsdMicros: 0,
        updatedAt: 0,
      },
      cliHarnesses: [
        {
          kind: 'codex',
          displayName: 'Codex CLI',
          binary: 'codex',
          available: true,
          loggedIn: true,
          region: 'global',
        },
      ],
      cliPrefsMap: {},
      localModels: [
        {
          id: 'glm-5.3',
          displayName: 'GLM 5.3',
          runtime: 'magpie',
          baseUrl: 'http://127.0.0.1:3425/v1',
          ownedBy: 'zhipu',
        },
        {
          id: 'qwen3.5:9b',
          displayName: 'Qwen 3.5 9B',
          runtime: 'ollama',
          baseUrl: 'http://127.0.0.1:11434/v1',
        },
      ],
      hiddenModelMap: {},
      providers: [],
    });

    const values = opts.map((o) => o.value);
    expect(values).not.toContain('cloud::gpt-5.4');
    expect(values).toContain('cloud::deepseek-flash');

    const cloudOpt = opts.find((o) => o.value === 'cloud::deepseek-flash');
    expect(cloudOpt?.description).not.toContain('$5.00');
    expect(cloudOpt?.brandKey).toBe('deepseek');

    const cloudIdx = values.indexOf('cloud::deepseek-flash');
    const magpieIdx = values.findIndex((v) => v.startsWith('local::magpie::'));
    const ollamaIdx = values.findIndex((v) => v.startsWith('local::ollama::'));
    const cliIdx = values.indexOf('cli::codex');
    const autoIdx = values.indexOf('auto');
    const noneIdx = values.indexOf('none');
    expect(cloudIdx).toBeLessThan(magpieIdx);
    expect(magpieIdx).toBeLessThan(ollamaIdx);
    expect(ollamaIdx).toBeLessThan(cliIdx);
    expect(cliIdx).toBeLessThan(autoIdx);
    expect(autoIdx).toBeLessThan(noneIdx);
  });

  it('supports grouped CLI rail mode, matchesRailFilter, cloud hiding, effort badge, and quota bar', () => {
    const grouped = buildModelPickerRailItems(
      [
        {
          value: 'cloud::deepseek-flash',
          label: 'DeepSeek Flash',
          railKey: 'cloud',
          railLabel: 'Cloud',
          railBrand: 'mateone',
          railKind: 'provider',
          railQuotaPct: 80,
        },
        { value: 'cli::claude-code', label: 'Claude Code' },
        { value: 'cli::codex', label: 'Codex' },
      ],
      { all: 'All', cloud: 'Cloud', magpie: 'Magpie', local: 'Local', custom: 'Custom', cli: 'CLI' },
      { groupClis: true },
    );
    expect(grouped.map((g) => g.id)).toEqual(['all', 'cloud', 'cli']);
    expect(grouped[1]).toMatchObject({ id: 'cloud', quotaPct: 80 });
    expect(grouped[2]).toMatchObject({ id: 'cli', kind: 'cli', count: 2 });
    expect(matchesRailFilter({ value: 'cli::codex', label: 'Codex' }, 'cli')).toBe(true);
    expect(matchesRailFilter({ value: 'cloud::deepseek-flash', label: 'DS' }, 'cli')).toBe(false);

    const opts = buildModelSourceOptions({
      t: (k) => k,
      locale: 'zh-CN',
      cloudModels: [
        {
          id: 'mcm_1',
          modelId: 'deepseek-r1',
          displayName: 'DeepSeek R1',
          vendor: 'deepseek',
          protocolType: 'openai-chat',
          upstreamBaseUrl: 'https://api.deepseek.com/v1',
          configured: true,
          inputCostPerMtokMicros: 550_000,
          outputCostPerMtokMicros: 2_190_000,
          contextWindow: 128_000,
          supportsThinking: true,
          supportsVision: false,
          enabled: true,
          sortOrder: 10,
        },
        {
          id: 'mcm_2',
          modelId: 'hidden-cloud',
          displayName: 'Hidden Cloud',
          vendor: 'openai',
          protocolType: 'openai-responses',
          upstreamBaseUrl: 'https://api.openai.com/v1',
          configured: true,
          inputCostPerMtokMicros: 2_500_000,
          outputCostPerMtokMicros: 15_000_000,
          contextWindow: 272_000,
          supportsThinking: true,
          supportsVision: true,
          enabled: true,
          sortOrder: 20,
        },
      ],
      wallet: {
        accountId: 'acc_1',
        planTier: 'starter',
        balanceUsdMicros: 4_000_000,
        monthlyGrantUsdMicros: 5_000_000,
        totalSpentUsdMicros: 1_000_000,
        totalRechargedUsdMicros: 0,
        updatedAt: 0,
      },
      cliHarnesses: [],
      cliPrefsMap: {},
      localModels: [],
      hiddenModelMap: { 'mateone-personal::hidden-cloud': true },
      providers: [],
    });

    expect(opts.map((o) => o.value)).toContain('cloud::deepseek-r1');
    expect(opts.map((o) => o.value)).not.toContain('cloud::hidden-cloud');
    const r1 = opts.find((o) => o.value === 'cloud::deepseek-r1');
    expect(r1?.engineBadge).toBe('cloud');
    expect(r1?.effortLabel).toBe('高');
    expect(r1?.railQuotaPct).toBe(80);
    expect(r1?.contextWindow).toBe(128_000);
    expect(r1?.sourceSummary).toBe('STARTER · $4.00');
    expect(r1?.supportedEfforts).toEqual(['low', 'medium', 'high']);
  });

  it('computes Cindy-style policy discount badge and effective pricing', () => {
    const opts = buildModelSourceOptions({
      t: (k) => k,
      locale: 'zh-CN',
      cloudModels: [
        {
          id: 'mcm_d1',
          modelId: 'glm-5.3-flash',
          displayName: 'GLM 5.3 Flash',
          vendor: 'zhipu',
          protocolType: 'openai-chat',
          upstreamBaseUrl: 'https://open.bigmodel.cn/api/paas/v4',
          configured: true,
          inputCostPerMtokMicros: 1_000_000,
          outputCostPerMtokMicros: 4_000_000,
          contextWindow: 200_000,
          supportsThinking: true,
          supportsVision: false,
          enabled: true,
          sortOrder: 10,
          priceMultiplierBps: 7500,
        },
      ],
      wallet: null,
      cliHarnesses: [],
      cliPrefsMap: {},
      localModels: [],
      hiddenModelMap: {},
      providers: [],
    });
    const glm = opts.find((o) => o.value === 'cloud::glm-5.3-flash');
    expect(glm?.discountPct).toBe(25);
    expect(glm?.inputCostPerMtok).toBeCloseTo(0.75);
    expect(glm?.outputCostPerMtok).toBeCloseTo(3.0);
  });
});
