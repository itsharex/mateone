import type { UiSelectOption } from '../../components/ui';
import { resolveCliBrandKey } from '../models/ProviderLogo';
import { resolveContextLimit } from './sessionTelemetry';

export type ModelRailCategory = 'all' | 'cli' | 'magpie' | 'local' | 'cloud' | 'custom';

export interface ModelPickerRailItem {
  id: string;
  kind: 'all' | 'provider' | 'cli';
  label: string;
  brand?: string;
  count: number;
  routeBadge?: boolean;
  separatorBefore?: boolean;
  quotaPct?: number;
}

export const MODEL_PICKER_FAVORITES_KEY = 'mateone.modelPicker.favorites.v1';
export const MODEL_PICKER_RECENT_KEY = 'mateone.modelPicker.recent.v1';
export const MODEL_PICKER_PREFS_EVENT = 'mateone:model-picker-prefs';
const MAX_RECENT_MODELS = 8;

export function isTrackableModelSelection(value: string): boolean {
  const trimmed = value.trim();
  return Boolean(trimmed) && trimmed !== 'auto' && trimmed !== 'none';
}

export function classifyModelOption(opt: UiSelectOption): ModelRailCategory {
  const val = opt.value || '';
  if (val.startsWith('cli::')) return 'cli';
  if (val.startsWith('local::magpie::')) return 'magpie';
  if (val.startsWith('local::')) return 'local';
  if (val.startsWith('cloud::')) return 'cloud';
  if (val.startsWith('custom::')) return 'custom';
  return 'all';
}

export function resolveOptionRailKey(opt: UiSelectOption): string {
  if (opt.railKey) return opt.railKey;
  const val = opt.value || '';
  if (val.startsWith('cli::')) return `cli:${val.slice('cli::'.length)}`;
  if (val.startsWith('local::magpie::')) return 'magpie';
  if (val.startsWith('local::')) {
    const rest = val.slice('local::'.length);
    const sepIdx = rest.indexOf('::');
    const runtime = sepIdx >= 0 ? rest.slice(0, sepIdx) : rest;
    return runtime ? `local:${runtime}` : 'local';
  }
  if (val.startsWith('cloud::')) return 'cloud';
  if (val.startsWith('custom::')) {
    const rest = val.slice('custom::'.length);
    const sepIdx = rest.indexOf('::');
    const providerId = sepIdx >= 0 ? rest.slice(0, sepIdx) : rest;
    return providerId ? `custom:${providerId}` : 'custom';
  }
  return 'all';
}

function formatRuntimeDisplayName(runtime: string, fallback: string): string {
  const norm = runtime.trim().toLowerCase();
  if (norm === 'ollama') return 'Ollama';
  if (norm === 'lm-studio' || norm === 'lmstudio') return 'LM Studio';
  if (norm === 'llama-cpp' || norm === 'llamacpp') return 'llama.cpp';
  if (norm === 'vllm') return 'vLLM';
  return runtime || fallback;
}

export function matchesRailFilter(opt: UiSelectOption, railId: string): boolean {
  if (railId === 'all') return true;
  if (railId === 'cli') return (opt.value || '').startsWith('cli::');
  return resolveOptionRailKey(opt) === railId;
}

export function buildModelPickerRailItems(
  options: readonly UiSelectOption[],
  labels: {
    all: string;
    cloud: string;
    magpie: string;
    local: string;
    custom: string;
    cli?: string;
  },
  opts?: { groupClis?: boolean },
): ModelPickerRailItem[] {
  const providerMap = new Map<string, ModelPickerRailItem>();
  const cliMap = new Map<string, ModelPickerRailItem>();
  let totalClis = 0;

  for (const opt of options) {
    const key = resolveOptionRailKey(opt);
    if (key === 'all') continue;

    const inferredKind: 'provider' | 'cli' =
      opt.railKind ?? (key.startsWith('cli:') ? 'cli' : 'provider');
    if (inferredKind === 'cli') {
      totalClis += 1;
      if (opts?.groupClis) {
        continue;
      }
    }
    const targetMap = inferredKind === 'cli' ? cliMap : providerMap;
    const existing = targetMap.get(key);
    if (existing) {
      existing.count += 1;
      if (existing.quotaPct === undefined && typeof opt.railQuotaPct === 'number') {
        existing.quotaPct = opt.railQuotaPct;
      }
      continue;
    }

    let label = opt.railLabel || '';
    let brand = opt.railBrand;
    let routeBadge = opt.railRouteBadge;

    if (inferredKind === 'cli') {
      const cliKind = key.startsWith('cli:') ? key.slice('cli:'.length) : opt.value.slice('cli::'.length);
      if (!label) label = opt.label || cliKind;
      if (!brand) brand = resolveCliBrandKey(cliKind);
    } else if (key === 'magpie') {
      if (!label) label = labels.magpie || 'Magpie';
      if (!brand) brand = 'magpie';
      if (routeBadge === undefined) routeBadge = true;
    } else if (key === 'cloud') {
      if (!label) label = labels.cloud;
      if (!brand) brand = 'mateone';
    } else if (key.startsWith('local:')) {
      const runtime = key.slice('local:'.length);
      if (!label) label = formatRuntimeDisplayName(runtime, labels.local);
      if (!brand) brand = runtime;
    } else if (key.startsWith('custom:')) {
      if (!label) label = opt.description || labels.custom;
      if (!brand) brand = label;
    } else {
      if (!label) label = opt.group || labels.custom;
      if (!brand) brand = label;
    }

    targetMap.set(key, {
      id: key,
      kind: inferredKind,
      label,
      brand,
      count: 1,
      ...(routeBadge ? { routeBadge: true } : {}),
      ...(typeof opt.railQuotaPct === 'number' ? { quotaPct: opt.railQuotaPct } : {}),
    });
  }

  const out: ModelPickerRailItem[] = [
    { id: 'all', kind: 'all', label: labels.all, count: options.length },
  ];

  const providers = Array.from(providerMap.values());
  const clis = Array.from(cliMap.values());

  providers.forEach((item, idx) => {
    out.push(idx === 0 ? { ...item, separatorBefore: true } : item);
  });
  if (opts?.groupClis && totalClis > 0) {
    out.push({
      id: 'cli',
      kind: 'cli',
      label: labels.cli || 'CLI',
      brand: 'terminal',
      count: totalClis,
      separatorBefore: true,
    });
  } else {
    clis.forEach((item, idx) => {
      out.push(idx === 0 ? { ...item, separatorBefore: true } : item);
    });
  }

  return out;
}

function readStringList(storageKey: string): string[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<string>();
    const out: string[] = [];
    for (const item of parsed) {
      if (typeof item !== 'string') continue;
      if (!isTrackableModelSelection(item) || seen.has(item)) continue;
      seen.add(item);
      out.push(item);
    }
    return out;
  } catch {
    return [];
  }
}

function writeStringList(storageKey: string, list: string[]): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(storageKey, JSON.stringify(list));
  } catch {
    // ignore quota / storage errors
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(MODEL_PICKER_PREFS_EVENT));
  }
}

export function readFavoriteModels(): string[] {
  return readStringList(MODEL_PICKER_FAVORITES_KEY);
}

export function toggleFavoriteModel(value: string): string[] {
  if (!isTrackableModelSelection(value)) return readFavoriteModels();
  const current = readFavoriteModels();
  const exists = current.includes(value);
  const next = exists ? current.filter((v) => v !== value) : [value, ...current];
  writeStringList(MODEL_PICKER_FAVORITES_KEY, next);
  return next;
}

export function readRecentModels(): string[] {
  return readStringList(MODEL_PICKER_RECENT_KEY);
}

export function recordRecentModel(value: string): string[] {
  if (!isTrackableModelSelection(value)) return readRecentModels();
  const current = readRecentModels();
  const next = [value, ...current.filter((v) => v !== value)].slice(0, MAX_RECENT_MODELS);
  writeStringList(MODEL_PICKER_RECENT_KEY, next);
  return next;
}

export interface ModelSwitchWindowAssessment {
  level: 'ok' | 'warn' | 'overflow';
  projectedPct: number;
  targetLimit: number;
}

export interface ModelBrandTab {
  key: string;
  label: string;
  brand: string;
  count: number;
}

const modelNameCollator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });

function normalizeModelSortName(name: string): string {
  return name
    .normalize('NFKC')
    .replace(/([a-z])(?=\d)/gi, '$1 ')
    .replace(/[-_]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

export function compareModelNames(
  a: { value?: string; id?: string; label?: string; name?: string },
  b: { value?: string; id?: string; label?: string; name?: string },
): number {
  const an = normalizeModelSortName(a.label || a.name || a.id || a.value || '');
  const bn = normalizeModelSortName(b.label || b.name || b.id || b.value || '');
  const family = (s: string) => s.split(/\d/, 1)[0]?.trim() ?? s;
  const aid = a.id || a.value || '';
  const bid = b.id || b.value || '';
  return (
    modelNameCollator.compare(family(an), family(bn)) ||
    modelNameCollator.compare(bn, an) ||
    modelNameCollator.compare(aid, bid)
  );
}

const BRAND_DISPLAY_MAP: Record<string, string> = {
  openai: 'OpenAI',
  anthropic: 'Anthropic',
  deepseek: 'DeepSeek',
  google: 'Google',
  gemini: 'Google',
  zhipu: 'Zhipu GLM',
  glm: 'Zhipu GLM',
  moonshot: 'Moonshot',
  kimi: 'Kimi',
  alibaba: 'Qwen',
  qwen: 'Qwen',
  volcengine: 'Volcengine',
  doubao: 'Doubao',
  minimax: 'MiniMax',
  stepfun: 'StepFun',
  xai: 'xAI',
  meta: 'Meta',
  mistral: 'Mistral',
  ollama: 'Ollama',
  magpie: 'Magpie',
  openrouter: 'OpenRouter',
  siliconflow: 'SiliconFlow',
};

export function formatBrandDisplayLabel(brandKey: string): string {
  const low = brandKey.trim().toLowerCase();
  if (!low) return 'Other';
  return BRAND_DISPLAY_MAP[low] ?? brandKey.charAt(0).toUpperCase() + brandKey.slice(1);
}

export function extractBrandTabsForOptions(
  options: readonly UiSelectOption[],
  minBrands = 2,
): ModelBrandTab[] {
  const map = new Map<string, ModelBrandTab>();
  for (const opt of options) {
    if (!isTrackableModelSelection(opt.value)) continue;
    const rawKey = opt.brandKey?.trim().toLowerCase();
    if (!rawKey) continue;
    const existing = map.get(rawKey);
    if (existing) {
      existing.count += 1;
      continue;
    }
    map.set(rawKey, {
      key: rawKey,
      label: opt.brandLabel?.trim() || formatBrandDisplayLabel(rawKey),
      brand: rawKey,
      count: 1,
    });
  }
  if (map.size < minBrands) return [];
  return Array.from(map.values()).sort((a, b) =>
    modelNameCollator.compare(a.label, b.label),
  );
}

export function assessModelSwitchWindow(
  currentTokens: number,
  targetSelection: string,
  targetLabel?: string,
): ModelSwitchWindowAssessment {
  const targetLimit = resolveContextLimit(`${targetSelection} ${targetLabel ?? ''}`);
  if (
    !Number.isFinite(currentTokens) ||
    currentTokens <= 0 ||
    !isTrackableModelSelection(targetSelection)
  ) {
    return { level: 'ok', projectedPct: 0, targetLimit };
  }
  const ratio = currentTokens / targetLimit;
  const projectedPct = Math.round(ratio * 100);
  if (ratio >= 1) {
    return { level: 'overflow', projectedPct, targetLimit };
  }
  if (ratio >= 0.8) {
    return { level: 'warn', projectedPct, targetLimit };
  }
  return { level: 'ok', projectedPct, targetLimit };
}
