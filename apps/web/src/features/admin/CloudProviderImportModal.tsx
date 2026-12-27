import { useMemo, useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Download,
  Eye,
  KeyRound,
  Loader2,
  Play,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  XCircle,
} from 'lucide-react';
import { apiRequest } from '../../lib/api';
import { useI18n } from '../../i18n';
import { UiButton, UiInput, UiModal, UiSelect } from '../../components/ui';
import type {
  BatchImportProviderResult,
  DiscoverModelsResult,
  ProbeModelResult,
} from './adminTypes';
import {
  CLOUD_PROVIDER_PRESETS,
  buildBatchImportPayload,
  normalizeUpstreamBaseUrl,
  parseApiKeyPool,
  type CloudProviderPreset,
  type CloudWireProtocol,
  type EditableImportModelRow,
  type ProviderCategory,
} from './cloudProviderPresets';

export interface CloudProviderImportModalProps {
  open: boolean;
  onClose: () => void;
  onImported: (result: BatchImportProviderResult) => Promise<void> | void;
}

interface RowTestState {
  status: 'testing' | 'ok' | 'error';
  latencyMs?: number;
  replyPreview?: string | null;
  error?: string | null;
}

function seedToRow(preset: CloudProviderPreset): EditableImportModelRow[] {
  return preset.models.map((m) => ({
    ...m,
    upstreamModelId: m.modelId,
    selected: true,
    source: 'preset',
  }));
}

export function CloudProviderImportModal({
  open,
  onClose,
  onImported,
}: CloudProviderImportModalProps) {
  const { t } = useI18n();
  const initialPreset = CLOUD_PROVIDER_PRESETS[0];

  const [category, setCategory] = useState<'all' | ProviderCategory>('all');
  const [selectedPresetId, setSelectedPresetId] = useState<string>(initialPreset.id);
  const [selectedRegionId, setSelectedRegionId] = useState<string>('');
  const [providerName, setProviderName] = useState(initialPreset.name);
  const [vendor, setVendor] = useState(initialPreset.vendor);
  const [protocolType, setProtocolType] = useState<CloudWireProtocol>(initialPreset.defaultProtocol);
  const [baseUrl, setBaseUrl] = useState(initialPreset.defaultBaseUrl);
  const [apiKeysRaw, setApiKeysRaw] = useState('');
  const [channelPrefix, setChannelPrefix] = useState(initialPreset.name);
  const [aliasPrefix, setAliasPrefix] = useState('');
  const [priority, setPriority] = useState('10');
  const [weight, setWeight] = useState('100');
  const [regionTag, setRegionTag] = useState(initialPreset.defaultRegionTag);
  const [rpmLimit, setRpmLimit] = useState('60');
  const [createChannels, setCreateChannels] = useState(true);
  const [showPoolOptions, setShowPoolOptions] = useState(false);

  const [rows, setRows] = useState<EditableImportModelRow[]>(() => seedToRow(initialPreset));
  const [modelSearch, setModelSearch] = useState('');
  const [customModelId, setCustomModelId] = useState('');
  const [discovering, setDiscovering] = useState(false);
  const [discoverMsg, setDiscoverMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [rowTests, setRowTests] = useState<Record<string, RowTestState>>({});
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const activePreset = useMemo(
    () => CLOUD_PROVIDER_PRESETS.find((p) => p.id === selectedPresetId) ?? initialPreset,
    [selectedPresetId, initialPreset],
  );

  const filteredPresets = useMemo(
    () =>
      category === 'all'
        ? CLOUD_PROVIDER_PRESETS
        : CLOUD_PROVIDER_PRESETS.filter((p) => p.category === category),
    [category],
  );

  const normalizedUrl = useMemo(() => normalizeUpstreamBaseUrl(baseUrl), [baseUrl]);
  const urlWasNormalized = baseUrl.trim().length > 0 && normalizedUrl !== baseUrl.trim().replace(/\/+$/, '');
  const parsedKeys = useMemo(() => parseApiKeyPool(apiKeysRaw), [apiKeysRaw]);

  const filteredRows = useMemo(() => {
    const q = modelSearch.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter(
      (r) =>
        r.modelId.toLowerCase().includes(q) ||
        r.upstreamModelId.toLowerCase().includes(q) ||
        r.displayName.toLowerCase().includes(q),
    );
  }, [rows, modelSearch]);

  const selectedCount = useMemo(() => rows.filter((r) => r.selected).length, [rows]);
  const estimatedChannels = useMemo(() => {
    if (!createChannels || selectedCount === 0) return 0;
    if (parsedKeys.length > 0) return selectedCount * parsedKeys.length;
    const prefix = aliasPrefix.trim();
    const aliasDiffers = rows.filter(
      (r) => r.selected && (r.modelId.trim() !== r.upstreamModelId.trim() || prefix.length > 0),
    ).length;
    return aliasDiffers;
  }, [createChannels, selectedCount, parsedKeys.length, aliasPrefix, rows]);

  function applyPreset(preset: CloudProviderPreset) {
    setSelectedPresetId(preset.id);
    setProviderName(preset.name);
    setVendor(preset.vendor);
    setChannelPrefix(preset.name);
    setDiscoverMsg(null);
    setSubmitError(null);
    setRowTests({});
    if (preset.regions && preset.regions.length > 0) {
      const first = preset.regions[0];
      setSelectedRegionId(first.id);
      setBaseUrl(first.baseUrl);
      setProtocolType(first.protocolType);
      setRegionTag(first.regionTag);
    } else {
      setSelectedRegionId('');
      setBaseUrl(preset.defaultBaseUrl);
      setProtocolType(preset.defaultProtocol);
      setRegionTag(preset.defaultRegionTag);
    }
    setRows(seedToRow(preset));
  }

  function applyRegion(regionId: string) {
    const reg = activePreset.regions?.find((r) => r.id === regionId);
    if (!reg) return;
    setSelectedRegionId(reg.id);
    setBaseUrl(reg.baseUrl);
    setProtocolType(reg.protocolType);
    setRegionTag(reg.regionTag);
    setDiscoverMsg(null);
    if (reg.recommendedModels && reg.recommendedModels.length > 0) {
      setRows(
        reg.recommendedModels.map((m) => ({
          ...m,
          upstreamModelId: m.modelId,
          selected: true,
          source: 'preset',
        })),
      );
    }
  }

  async function handleDiscover() {
    if (!normalizedUrl) {
      setDiscoverMsg({ ok: false, text: t('admin.cloudImportUrlRequired') });
      return;
    }
    setDiscovering(true);
    setDiscoverMsg(null);
    try {
      const res = await apiRequest<DiscoverModelsResult>('/api/v1/billing/managed-models/discover', {
        method: 'POST',
        body: JSON.stringify({
          protocolType,
          upstreamBaseUrl: normalizedUrl,
          apiKey: parsedKeys[0] || undefined,
        }),
      });
      if (!res.success || res.models.length === 0) {
        setDiscoverMsg({
          ok: false,
          text: res.errorMessage
            ? t('admin.cloudImportDiscoverFallback', { reason: res.errorMessage })
            : t('admin.cloudImportDiscoverEmpty'),
        });
        return;
      }
      setBaseUrl(res.normalizedBaseUrl || normalizedUrl);
      setRows((prev) => {
        const presetById = new Map(activePreset.models.map((m) => [m.modelId.toLowerCase(), m]));
        const prevById = new Map(prev.map((m) => [m.upstreamModelId.toLowerCase(), m]));
        const merged: EditableImportModelRow[] = res.models.map((dm) => {
          const prevMatch = prevById.get(dm.modelId.toLowerCase());
          if (prevMatch) {
            return { ...prevMatch, selected: true };
          }
          const presetMatch = presetById.get(dm.modelId.toLowerCase());
          if (presetMatch) {
            return {
              ...presetMatch,
              upstreamModelId: dm.modelId,
              selected: true,
              source: 'discovered',
            };
          }
          return {
            modelId: dm.modelId,
            upstreamModelId: dm.modelId,
            displayName: dm.displayName || dm.modelId,
            inputPerMtok: Number((dm.suggestedInputCostPerMtokMicros / 1_000_000).toFixed(2)),
            outputPerMtok: Number((dm.suggestedOutputCostPerMtokMicros / 1_000_000).toFixed(2)),
            contextWindow: dm.contextWindow || 128000,
            supportsThinking: dm.supportsThinking,
            supportsVision: dm.supportsVision,
            selected: false,
            source: 'discovered',
          };
        });
        // Keep previously selected preset/custom rows even if not returned by upstream
        const seen = new Set(merged.map((m) => m.upstreamModelId.toLowerCase()));
        for (const p of prev) {
          if (p.source === 'custom' && !seen.has(p.upstreamModelId.toLowerCase())) {
            merged.unshift(p);
          }
        }
        return merged;
      });
      setDiscoverMsg({
        ok: true,
        text: t('admin.cloudImportDiscoverOk', { count: res.models.length }),
      });
    } catch (err) {
      setDiscoverMsg({
        ok: false,
        text: t('admin.cloudImportDiscoverFallback', {
          reason: err instanceof Error ? err.message : 'Request failed',
        }),
      });
    } finally {
      setDiscovering(false);
    }
  }

  async function handleTestRow(row: EditableImportModelRow) {
    if (!normalizedUrl) return;
    const key = row.upstreamModelId;
    setRowTests((prev) => ({ ...prev, [key]: { status: 'testing' } }));
    try {
      const res = await apiRequest<ProbeModelResult>('/api/v1/billing/managed-models/test', {
        method: 'POST',
        body: JSON.stringify({
          protocolType,
          upstreamBaseUrl: normalizedUrl,
          apiKey: parsedKeys[0] || undefined,
          upstreamModelId: row.upstreamModelId,
        }),
      });
      setRowTests((prev) => ({
        ...prev,
        [key]: res.ok
          ? { status: 'ok', latencyMs: res.latencyMs, replyPreview: res.replyPreview }
          : { status: 'error', latencyMs: res.latencyMs, error: res.errorMessage || `HTTP ${res.httpStatus}` },
      }));
    } catch (err) {
      setRowTests((prev) => ({
        ...prev,
        [key]: { status: 'error', error: err instanceof Error ? err.message : 'Failed' },
      }));
    }
  }

  function handleAddCustomModel() {
    const id = customModelId.trim();
    if (!id) return;
    setRows((prev) => {
      if (prev.some((r) => r.upstreamModelId.toLowerCase() === id.toLowerCase())) {
        return prev.map((r) =>
          r.upstreamModelId.toLowerCase() === id.toLowerCase() ? { ...r, selected: true } : r,
        );
      }
      return [
        {
          modelId: id,
          upstreamModelId: id,
          displayName: id,
          inputPerMtok: activePreset.noKey ? 0 : 1,
          outputPerMtok: activePreset.noKey ? 0 : 4,
          contextWindow: 128000,
          supportsThinking: false,
          supportsVision: false,
          selected: true,
          source: 'custom',
        },
        ...prev,
      ];
    });
    setCustomModelId('');
  }

  function updateRow(upstreamId: string, patch: Partial<EditableImportModelRow>) {
    setRows((prev) =>
      prev.map((r) => (r.upstreamModelId === upstreamId ? { ...r, ...patch } : r)),
    );
  }

  function setAllVisibleSelected(selected: boolean) {
    const visibleIds = new Set(filteredRows.map((r) => r.upstreamModelId));
    setRows((prev) =>
      prev.map((r) => (visibleIds.has(r.upstreamModelId) ? { ...r, selected } : r)),
    );
  }

  async function handleSubmit() {
    if (!normalizedUrl || selectedCount === 0) return;
    setSubmitting(true);
    setSubmitError(null);
    try {
      const payload = buildBatchImportPayload({
        providerName,
        vendor,
        protocolType,
        upstreamBaseUrl: normalizedUrl,
        apiKeysRaw,
        channelPrefix,
        priority: Number(priority),
        weight: Number(weight),
        region: regionTag,
        rpmLimit: Number(rpmLimit),
        createChannels,
        aliasPrefix,
        rows,
      });
      const res = await apiRequest<BatchImportProviderResult>(
        '/api/v1/billing/managed-models/batch-import',
        {
          method: 'POST',
          body: JSON.stringify(payload),
        },
      );
      await onImported(res);
      onClose();
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Batch import failed');
    } finally {
      setSubmitting(false);
    }
  }

  const categoryOptions: Array<{ id: 'all' | ProviderCategory; label: string }> = [
    { id: 'all', label: t('admin.cloudImportCatAll') },
    { id: 'official', label: t('admin.cloudImportCatOfficial') },
    { id: 'domestic_plan', label: t('admin.cloudImportCatDomestic') },
    { id: 'relay', label: t('admin.cloudImportCatRelay') },
    { id: 'local', label: t('admin.cloudImportCatLocal') },
  ];

  return (
    <UiModal
      open={open}
      onClose={onClose}
      size="xl"
      title={t('admin.cloudImportTitle')}
      subtitle={t('admin.cloudImportSub')}
      footer={
        <div className="flex w-full flex-wrap items-center justify-between gap-2">
          <div className="text-[11px]" style={{ color: 'var(--mo-fg-muted)' }}>
            {t('admin.cloudImportFooterSummary', {
              models: selectedCount,
              channels: estimatedChannels,
            })}
          </div>
          <div className="flex items-center gap-2">
            <UiButton variant="secondary" size="sm" onClick={onClose}>
              {t('common.cancel')}
            </UiButton>
            <UiButton
              variant="primary"
              size="sm"
              disabled={submitting || !normalizedUrl || selectedCount === 0}
              onClick={() => void handleSubmit()}
            >
              {submitting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
              <span>{t('admin.cloudImportSubmitBtn')}</span>
            </UiButton>
          </div>
        </div>
      }
    >
      <div className="space-y-4 text-xs">
        {/* Step 1: Provider Preset Picker */}
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold" style={{ color: 'var(--mo-fg-primary)' }}>
              {t('admin.cloudImportStepProvider')}
            </span>
            <div className="flex flex-wrap items-center gap-1">
              {categoryOptions.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setCategory(c.id)}
                  className="cursor-pointer rounded-full px-2.5 py-0.5 text-[10px] font-medium transition-colors"
                  style={{
                    backgroundColor: category === c.id ? 'var(--mo-accent-primary)' : 'var(--mo-pill-bg)',
                    color: category === c.id ? '#fff' : 'var(--mo-fg-secondary)',
                  }}
                >
                  {c.label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4 md:grid-cols-5">
            {filteredPresets.map((p) => {
              const active = p.id === selectedPresetId;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => applyPreset(p)}
                  className="flex cursor-pointer flex-col items-start rounded-xl border px-2.5 py-2 text-left transition-colors"
                  style={{
                    borderColor: active ? 'var(--mo-accent-primary)' : 'var(--mo-border-default)',
                    backgroundColor: active ? 'var(--mo-pill-bg)' : 'var(--mo-bg-surface)',
                  }}
                >
                  <div className="flex w-full items-center justify-between gap-1">
                    <span className="truncate font-semibold" style={{ color: 'var(--mo-fg-primary)' }}>
                      {p.name}
                    </span>
                    {p.noKey && (
                      <span className="shrink-0 rounded bg-emerald-500/15 px-1 text-[9px] font-medium text-emerald-500">
                        {t('admin.cloudImportNoKey')}
                      </span>
                    )}
                  </div>
                  <span className="mt-0.5 font-mono text-[10px]" style={{ color: 'var(--mo-fg-muted)' }}>
                    {p.vendor}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Step 2: Endpoint + Region/Plan + Multi-Key Pool */}
        <div
          className="space-y-3 rounded-xl border p-3.5"
          style={{ borderColor: 'var(--mo-border-default)', backgroundColor: 'var(--mo-bg-surface)' }}
        >
          {activePreset.regions && activePreset.regions.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] font-medium" style={{ color: 'var(--mo-fg-secondary)' }}>
                {t('admin.cloudImportRegionLabel')}:
              </span>
              {activePreset.regions.map((reg) => {
                const active = selectedRegionId === reg.id;
                return (
                  <button
                    key={reg.id}
                    type="button"
                    onClick={() => applyRegion(reg.id)}
                    className="cursor-pointer rounded-full border px-2.5 py-0.5 text-[10px] font-medium transition-colors"
                    style={{
                      borderColor: active ? 'var(--mo-accent-primary)' : 'var(--mo-border-default)',
                      backgroundColor: active ? 'var(--mo-accent-primary)' : 'transparent',
                      color: active ? '#fff' : 'var(--mo-fg-secondary)',
                    }}
                  >
                    {t(reg.labelKey) || reg.fallbackLabel}
                  </button>
                );
              })}
            </div>
          )}

          <div className="grid gap-2.5 sm:grid-cols-12">
            <label className="space-y-1 sm:col-span-6">
              <span className="font-medium" style={{ color: 'var(--mo-fg-secondary)' }}>
                Upstream Base URL
              </span>
              <UiInput
                value={baseUrl}
                onChange={(e) => setBaseUrl(e.target.value)}
                placeholder="https://api.openai.com/v1"
                className="font-mono"
              />
              {urlWasNormalized && (
                <div className="text-[10px] text-emerald-500">
                  {t('admin.cloudImportNormalizedHint', { url: normalizedUrl })}
                </div>
              )}
            </label>
            <label className="space-y-1 sm:col-span-3">
              <span className="font-medium" style={{ color: 'var(--mo-fg-secondary)' }}>
                Wire Protocol
              </span>
              <UiSelect
                variant="field"
                ariaLabel="Wire Protocol"
                value={protocolType}
                onChange={(v) => setProtocolType(v as CloudWireProtocol)}
                options={[
                  { value: 'openai-responses', label: 'openai-responses' },
                  { value: 'openai-chat', label: 'openai-chat' },
                  { value: 'anthropic', label: 'anthropic' },
                ]}
              />
            </label>
            <label className="space-y-1 sm:col-span-3">
              <span className="font-medium" style={{ color: 'var(--mo-fg-secondary)' }}>
                Vendor
              </span>
              <UiInput value={vendor} onChange={(e) => setVendor(e.target.value)} className="font-mono" />
            </label>
          </div>

          <div className="space-y-1">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 font-medium" style={{ color: 'var(--mo-fg-secondary)' }}>
                <KeyRound className="h-3.5 w-3.5" />
                <span>{t('admin.cloudImportKeysLabel')}</span>
              </span>
              <span className="rounded-full bg-blue-500/10 px-2 py-0.5 text-[10px] font-medium text-blue-500">
                {parsedKeys.length > 0
                  ? t('admin.cloudImportKeysCount', { count: parsedKeys.length })
                  : activePreset.noKey
                    ? t('admin.cloudImportNoKeyHint')
                    : t('admin.cloudImportKeysEmpty')}
              </span>
            </div>
            <textarea
              rows={2}
              value={apiKeysRaw}
              onChange={(e) => setApiKeysRaw(e.target.value)}
              placeholder={t('admin.cloudImportKeysPlaceholder')}
              className="w-full rounded-xl border px-3 py-2 font-mono text-xs outline-none focus:ring-1"
              style={{
                borderColor: 'var(--mo-border-default)',
                backgroundColor: 'var(--mo-composer-bg)',
                color: 'var(--mo-fg-primary)',
              }}
            />
          </div>

          <div>
            <button
              type="button"
              onClick={() => setShowPoolOptions((v) => !v)}
              className="flex cursor-pointer items-center gap-1 text-[11px] font-medium"
              style={{ color: 'var(--mo-fg-secondary)' }}
            >
              {showPoolOptions ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
              <span>{t('admin.cloudImportPoolOptions')}</span>
            </button>

            {showPoolOptions && (
              <div className="mt-2 grid gap-2.5 sm:grid-cols-6">
                <label className="space-y-1 sm:col-span-2">
                  <span className="text-[10px]" style={{ color: 'var(--mo-fg-muted)' }}>
                    {t('admin.cloudImportChannelPrefix')}
                  </span>
                  <UiInput value={channelPrefix} onChange={(e) => setChannelPrefix(e.target.value)} />
                </label>
                <label className="space-y-1">
                  <span className="text-[10px]" style={{ color: 'var(--mo-fg-muted)' }}>
                    {t('admin.cloudImportAliasPrefix')}
                  </span>
                  <UiInput value={aliasPrefix} onChange={(e) => setAliasPrefix(e.target.value)} placeholder="glm/" className="font-mono" />
                </label>
                <label className="space-y-1">
                  <span className="text-[10px]" style={{ color: 'var(--mo-fg-muted)' }}>
                    Priority / Weight
                  </span>
                  <div className="flex gap-1">
                    <UiInput value={priority} onChange={(e) => setPriority(e.target.value)} className="font-mono" />
                    <UiInput value={weight} onChange={(e) => setWeight(e.target.value)} className="font-mono" />
                  </div>
                </label>
                <label className="space-y-1">
                  <span className="text-[10px]" style={{ color: 'var(--mo-fg-muted)' }}>
                    Region / RPM
                  </span>
                  <div className="flex gap-1">
                    <UiInput value={regionTag} onChange={(e) => setRegionTag(e.target.value)} className="font-mono" />
                    <UiInput value={rpmLimit} onChange={(e) => setRpmLimit(e.target.value)} className="font-mono" />
                  </div>
                </label>
                <label className="flex cursor-pointer items-center gap-1.5 self-end pb-2 text-[11px]">
                  <input
                    type="checkbox"
                    checked={createChannels}
                    onChange={(e) => setCreateChannels(e.target.checked)}
                  />
                  <span style={{ color: 'var(--mo-fg-secondary)' }}>
                    {t('admin.cloudImportAutoChannels')}
                  </span>
                </label>
              </div>
            )}
          </div>
        </div>

        {/* Step 3: Discover & Select Models */}
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold" style={{ color: 'var(--mo-fg-primary)' }}>
              {t('admin.cloudImportStepModels')} ({selectedCount}/{rows.length})
            </span>
            <div className="flex flex-wrap items-center gap-1.5">
              <UiButton
                variant="secondary"
                size="sm"
                disabled={discovering || !normalizedUrl}
                onClick={() => void handleDiscover()}
              >
                {discovering ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
                <span>{t('admin.cloudImportFetchBtn')}</span>
              </UiButton>
              <UiButton variant="pill" onClick={() => setAllVisibleSelected(true)}>
                {t('admin.cloudImportSelectAll')}
              </UiButton>
              <UiButton variant="pill" onClick={() => setAllVisibleSelected(false)}>
                {t('admin.cloudImportClearAll')}
              </UiButton>
            </div>
          </div>

          {discoverMsg && (
            <div
              className={`rounded-xl border px-3 py-1.5 text-[11px] ${
                discoverMsg.ok ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-500' : 'border-amber-500/30 bg-amber-500/10 text-amber-500'
              }`}
            >
              {discoverMsg.text}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-[180px] flex-1">
              <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5" style={{ color: 'var(--mo-fg-muted)' }} />
              <UiInput
                value={modelSearch}
                onChange={(e) => setModelSearch(e.target.value)}
                placeholder={t('admin.cloudImportSearchPlaceholder')}
                className="pl-8"
              />
            </div>
            <div className="flex items-center gap-1.5">
              <UiInput
                value={customModelId}
                onChange={(e) => setCustomModelId(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAddCustomModel();
                  }
                }}
                placeholder={t('admin.cloudImportCustomModelPlaceholder')}
                className="w-44 font-mono"
              />
              <UiButton variant="secondary" size="sm" onClick={handleAddCustomModel}>
                <Plus className="h-3.5 w-3.5" />
              </UiButton>
            </div>
          </div>

          <div
            className="max-h-72 overflow-y-auto rounded-xl border"
            style={{ borderColor: 'var(--mo-border-default)', backgroundColor: 'var(--mo-bg-surface)' }}
          >
            {filteredRows.length === 0 ? (
              <div className="px-4 py-8 text-center text-[11px]" style={{ color: 'var(--mo-fg-muted)' }}>
                {t('admin.cloudImportNoModels')}
              </div>
            ) : (
              <div className="divide-y" style={{ borderColor: 'var(--mo-border-default)' }}>
                {filteredRows.map((row) => {
                  const test = rowTests[row.upstreamModelId];
                  return (
                    <div
                      key={row.upstreamModelId}
                      className="flex flex-wrap items-center gap-2 px-3 py-2 text-[11px]"
                      style={{ opacity: row.selected ? 1 : 0.65 }}
                    >
                      <input
                        type="checkbox"
                        checked={row.selected}
                        onChange={(e) => updateRow(row.upstreamModelId, { selected: e.target.checked })}
                      />
                      <div className="min-w-[160px] flex-1 space-y-0.5">
                        <div className="flex items-center gap-1.5">
                          <code className="truncate font-mono font-medium" style={{ color: 'var(--mo-fg-primary)' }}>
                            {row.upstreamModelId}
                          </code>
                          {row.source === 'discovered' && (
                            <span className="rounded bg-blue-500/15 px-1 text-[9px] text-blue-500">live</span>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-1">
                          <input
                            type="text"
                            value={row.modelId}
                            onChange={(e) => updateRow(row.upstreamModelId, { modelId: e.target.value })}
                            title="Alias Model ID"
                            className="w-32 rounded border px-1.5 py-0.5 font-mono text-[10px]"
                            style={{ borderColor: 'var(--mo-border-default)', backgroundColor: 'var(--mo-composer-bg)', color: 'var(--mo-fg-secondary)' }}
                          />
                          <input
                            type="text"
                            value={row.displayName}
                            onChange={(e) => updateRow(row.upstreamModelId, { displayName: e.target.value })}
                            title="Display Name"
                            className="w-32 rounded border px-1.5 py-0.5 text-[10px]"
                            style={{ borderColor: 'var(--mo-border-default)', backgroundColor: 'var(--mo-composer-bg)', color: 'var(--mo-fg-secondary)' }}
                          />
                        </div>
                      </div>

                      <div className="flex items-center gap-1 font-mono text-[10px]">
                        <input
                          type="number"
                          step="0.01"
                          value={row.inputPerMtok}
                          onChange={(e) => updateRow(row.upstreamModelId, { inputPerMtok: Number(e.target.value) })}
                          title="Input $/1M"
                          className="w-14 rounded border px-1 py-0.5 text-right"
                          style={{ borderColor: 'var(--mo-border-default)', backgroundColor: 'var(--mo-composer-bg)', color: 'var(--mo-fg-primary)' }}
                        />
                        <span style={{ color: 'var(--mo-fg-muted)' }}>/</span>
                        <input
                          type="number"
                          step="0.01"
                          value={row.outputPerMtok}
                          onChange={(e) => updateRow(row.upstreamModelId, { outputPerMtok: Number(e.target.value) })}
                          title="Output $/1M"
                          className="w-14 rounded border px-1 py-0.5 text-right"
                          style={{ borderColor: 'var(--mo-border-default)', backgroundColor: 'var(--mo-composer-bg)', color: 'var(--mo-fg-primary)' }}
                        />
                        <input
                          type="number"
                          step="1000"
                          value={row.contextWindow}
                          onChange={(e) => updateRow(row.upstreamModelId, { contextWindow: Number(e.target.value) })}
                          title="Context Window"
                          className="w-20 rounded border px-1 py-0.5 text-right"
                          style={{ borderColor: 'var(--mo-border-default)', backgroundColor: 'var(--mo-composer-bg)', color: 'var(--mo-fg-primary)' }}
                        />
                      </div>

                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => updateRow(row.upstreamModelId, { supportsThinking: !row.supportsThinking })}
                          className="cursor-pointer rounded px-1.5 py-0.5 text-[10px]"
                          title="Thinking"
                          style={{
                            backgroundColor: row.supportsThinking ? 'rgba(139,92,246,0.18)' : 'var(--mo-pill-bg)',
                            color: row.supportsThinking ? '#a78bfa' : 'var(--mo-fg-muted)',
                          }}
                        >
                          <Sparkles className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => updateRow(row.upstreamModelId, { supportsVision: !row.supportsVision })}
                          className="cursor-pointer rounded px-1.5 py-0.5 text-[10px]"
                          title="Vision"
                          style={{
                            backgroundColor: row.supportsVision ? 'rgba(16,185,129,0.18)' : 'var(--mo-pill-bg)',
                            color: row.supportsVision ? '#34d399' : 'var(--mo-fg-muted)',
                          }}
                        >
                          <Eye className="h-3 w-3" />
                        </button>
                      </div>

                      <div className="flex items-center gap-1.5">
                        <UiButton
                          variant="pill"
                          disabled={test?.status === 'testing' || !normalizedUrl}
                          onClick={() => void handleTestRow(row)}
                        >
                          {test?.status === 'testing' ? (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          ) : (
                            <Play className="h-3 w-3" />
                          )}
                          <span>{t('admin.cloudImportTestBtn')}</span>
                        </UiButton>
                        {test?.status === 'ok' && (
                          <span
                            className="inline-flex items-center gap-0.5 rounded-full bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-medium text-emerald-500"
                            title={test.replyPreview || 'OK'}
                          >
                            <CheckCircle2 className="h-3 w-3" />
                            {test.latencyMs}ms
                          </span>
                        )}
                        {test?.status === 'error' && (
                          <span
                            className="inline-flex max-w-[120px] items-center gap-0.5 truncate rounded-full bg-red-500/15 px-1.5 py-0.5 text-[10px] font-medium text-red-500"
                            title={test.error || 'Error'}
                          >
                            <XCircle className="h-3 w-3 shrink-0" />
                            <span className="truncate">{test.error}</span>
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {submitError && (
          <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-500">
            {submitError}
          </div>
        )}
      </div>
    </UiModal>
  );
}
