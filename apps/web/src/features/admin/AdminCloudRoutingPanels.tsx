import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  Activity,
  GitBranch,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import { apiRequest } from '../../lib/api';
import { ENTERPRISE_EVENT_NAME, type EnterpriseRealtimeEvent } from '../../lib/enterpriseEventStream';
import { useI18n } from '../../i18n';
import type { ManagedCloudModelView } from '../models/types';
import {
  UiButton,
  UiEmptyState,
  UiInput,
  UiModal,
  UiSelect,
} from '../../components/ui';
import {
  PLAN_TIER_OPTIONS,
  PROTOCOL_OPTIONS,
  ROUTING_STRATEGY_OPTIONS,
  formatPriceMultiplier,
  getCooldownRemainingSeconds,
  type ModelDistributionPolicyView,
  type Tenant,
  type UpstreamChannelView,
} from './adminTypes';

const ALL_FILTER = '__all__';

export interface AdminCloudRoutingPanelsProps {
  managedModels: ManagedCloudModelView[];
  tenants: Tenant[];
  isLocalOffline: boolean;
  refreshToken?: number;
}

export function AdminCloudRoutingPanels({
  managedModels,
  tenants,
  isLocalOffline,
  refreshToken = 0,
}: AdminCloudRoutingPanelsProps) {
  const { t } = useI18n();
  const [channels, setChannels] = useState<UpstreamChannelView[]>([]);
  const [policies, setPolicies] = useState<ModelDistributionPolicyView[]>([]);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [modelFilter, setModelFilter] = useState<string>(ALL_FILTER);
  const [tenantFilter, setTenantFilter] = useState<string>(ALL_FILTER);

  // Channel modal state
  const [channelModalOpen, setChannelModalOpen] = useState(false);
  const [editingChannel, setEditingChannel] = useState<UpstreamChannelView | null>(null);
  const [chModelId, setChModelId] = useState('');
  const [chName, setChName] = useState('');
  const [chVendor, setChVendor] = useState('openai');
  const [chProtocol, setChProtocol] = useState('openai-responses');
  const [chBaseUrl, setChBaseUrl] = useState('https://api.openai.com/v1');
  const [chUpstreamModelId, setChUpstreamModelId] = useState('');
  const [chApiKey, setChApiKey] = useState('');
  const [chPriority, setChPriority] = useState('10');
  const [chWeight, setChWeight] = useState('100');
  const [chRegion, setChRegion] = useState('global');
  const [chRpmLimit, setChRpmLimit] = useState('60');
  const [chEnabled, setChEnabled] = useState(true);

  // Distribution policy modal state
  const [policyModalOpen, setPolicyModalOpen] = useState(false);
  const [editingPolicy, setEditingPolicy] = useState<ModelDistributionPolicyView | null>(null);
  const [polTenantId, setPolTenantId] = useState('*');
  const [polPlanTier, setPolPlanTier] = useState('*');
  const [polModelId, setPolModelId] = useState('');
  const [polAllowed, setPolAllowed] = useState(true);
  const [polStrategy, setPolStrategy] = useState('priority_weighted');
  const [polPriceBps, setPolPriceBps] = useState('10000');
  const [polRpmLimit, setPolRpmLimit] = useState('60');
  const [polDailyTokens, setPolDailyTokens] = useState('0');
  const [polFallbackModelId, setPolFallbackModelId] = useState('');

  const loadAll = useCallback(async () => {
    if (isLocalOffline) {
      setChannels([]);
      setPolicies([]);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const [chList, polList] = await Promise.all([
        apiRequest<UpstreamChannelView[]>('/api/v1/billing/channels'),
        apiRequest<ModelDistributionPolicyView[]>('/api/v1/billing/distribution-policies'),
      ]);
      setChannels(Array.isArray(chList) ? chList : []);
      setPolicies(Array.isArray(polList) ? polList : []);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [isLocalOffline]);

  useEffect(() => {
    void loadAll();
  }, [loadAll, refreshToken]);

  useEffect(() => {
    const onEnterpriseEvent = (ev: Event) => {
      const detail = (ev as CustomEvent<EnterpriseRealtimeEvent>).detail;
      if (detail?.topic === 'enterprise.models.updated') {
        void loadAll();
      }
    };
    window.addEventListener(ENTERPRISE_EVENT_NAME, onEnterpriseEvent);
    return () => window.removeEventListener(ENTERPRISE_EVENT_NAME, onEnterpriseEvent);
  }, [loadAll]);

  const distinctModelIds = useMemo(() => {
    const set = new Set<string>();
    for (const m of managedModels) {
      if (m.modelId) set.add(m.modelId);
    }
    for (const ch of channels) {
      if (ch.modelId) set.add(ch.modelId);
    }
    for (const p of policies) {
      if (p.modelId) set.add(p.modelId);
    }
    return Array.from(set).sort();
  }, [channels, managedModels, policies]);

  const filteredChannels = useMemo(() => {
    if (modelFilter === ALL_FILTER) return channels;
    return channels.filter((ch) => ch.modelId === modelFilter);
  }, [channels, modelFilter]);

  const filteredPolicies = useMemo(() => {
    if (tenantFilter === ALL_FILTER) return policies;
    return policies.filter((p) => p.tenantId === tenantFilter);
  }, [policies, tenantFilter]);

  const channelStats = useMemo(() => {
    let healthy = 0;
    let cooldown = 0;
    let disabled = 0;
    for (const ch of channels) {
      if (!ch.enabled) {
        disabled += 1;
      } else if (ch.healthStatus === 'cooldown' || getCooldownRemainingSeconds(ch.cooldownUntil) > 0) {
        cooldown += 1;
      } else if (ch.healthStatus === 'healthy') {
        healthy += 1;
      }
    }
    return { healthy, cooldown, disabled };
  }, [channels]);

  const tenantNameMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const item of tenants) {
      map.set(item.id, `${item.name} (${item.slug})`);
    }
    return map;
  }, [tenants]);

  function openChannelModal(ch: UpstreamChannelView | null) {
    setEditingChannel(ch);
    if (ch) {
      setChModelId(ch.modelId);
      setChName(ch.channelName);
      setChVendor(ch.vendor);
      setChProtocol(ch.protocolType);
      setChBaseUrl(ch.upstreamBaseUrl);
      setChUpstreamModelId(ch.upstreamModelId);
      setChApiKey('');
      setChPriority(String(ch.priority));
      setChWeight(String(ch.weight));
      setChRegion(ch.region ?? '');
      setChRpmLimit(String(ch.rpmLimit));
      setChEnabled(ch.enabled);
    } else {
      const defaultModel = modelFilter !== ALL_FILTER ? modelFilter : (managedModels[0]?.modelId ?? '');
      setChModelId(defaultModel);
      setChName('');
      setChVendor('openai');
      setChProtocol('openai-responses');
      setChBaseUrl('https://api.openai.com/v1');
      setChUpstreamModelId(defaultModel);
      setChApiKey('');
      setChPriority('10');
      setChWeight('100');
      setChRegion('global');
      setChRpmLimit('60');
      setChEnabled(true);
    }
    setChannelModalOpen(true);
  }

  function openPolicyModal(p: ModelDistributionPolicyView | null) {
    setEditingPolicy(p);
    if (p) {
      setPolTenantId(p.tenantId);
      setPolPlanTier(p.planTier);
      setPolModelId(p.modelId);
      setPolAllowed(p.allowed);
      setPolStrategy(p.routingStrategy);
      setPolPriceBps(String(p.priceMultiplierBps));
      setPolRpmLimit(String(p.rpmLimit));
      setPolDailyTokens(String(p.dailyTokenLimit));
      setPolFallbackModelId(p.fallbackModelId ?? '');
    } else {
      setPolTenantId(tenantFilter !== ALL_FILTER ? tenantFilter : '*');
      setPolPlanTier('*');
      setPolModelId(managedModels[0]?.modelId ?? '');
      setPolAllowed(true);
      setPolStrategy('priority_weighted');
      setPolPriceBps('10000');
      setPolRpmLimit('60');
      setPolDailyTokens('0');
      setPolFallbackModelId('');
    }
    setPolicyModalOpen(true);
  }

  async function handleSaveChannel(e: FormEvent) {
    e.preventDefault();
    if (!chModelId.trim() || !chName.trim() || !chBaseUrl.trim()) return;
    setSubmitting(true);
    setError(null);
    setNotice(null);
    try {
      await apiRequest<UpstreamChannelView>('/api/v1/billing/channels', {
        method: 'POST',
        body: JSON.stringify({
          id: editingChannel?.id ?? null,
          modelId: chModelId.trim(),
          channelName: chName.trim(),
          vendor: chVendor.trim() || 'openai',
          protocolType: chProtocol,
          upstreamBaseUrl: chBaseUrl.trim(),
          upstreamModelId: chUpstreamModelId.trim() || chModelId.trim(),
          apiKey: chApiKey.trim() || null,
          weight: Math.max(1, Number(chWeight) || 100),
          priority: Math.max(0, Number(chPriority) || 0),
          region: chRegion.trim() || null,
          rpmLimit: Math.max(0, Number(chRpmLimit) || 0),
          enabled: chEnabled,
        }),
      });
      setChannelModalOpen(false);
      setNotice(t('admin.routing.channelSavedNotice', { name: chName.trim() }));
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  }

  async function handleToggleChannelEnabled(ch: UpstreamChannelView) {
    setError(null);
    setNotice(null);
    try {
      await apiRequest<UpstreamChannelView>('/api/v1/billing/channels', {
        method: 'POST',
        body: JSON.stringify({
          id: ch.id,
          modelId: ch.modelId,
          channelName: ch.channelName,
          vendor: ch.vendor,
          protocolType: ch.protocolType,
          upstreamBaseUrl: ch.upstreamBaseUrl,
          upstreamModelId: ch.upstreamModelId,
          apiKey: null,
          weight: ch.weight,
          priority: ch.priority,
          region: ch.region,
          rpmLimit: ch.rpmLimit,
          enabled: !ch.enabled,
        }),
      });
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleResetChannelHealth(ch: UpstreamChannelView) {
    setError(null);
    setNotice(null);
    try {
      await apiRequest<UpstreamChannelView>(`/api/v1/billing/channels/${encodeURIComponent(ch.id)}/reset-health`, {
        method: 'POST',
      });
      setNotice(t('admin.routing.healthResetNotice', { name: ch.channelName }));
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleDeleteChannel(ch: UpstreamChannelView) {
    setError(null);
    setNotice(null);
    try {
      await apiRequest<void>(`/api/v1/billing/channels/${encodeURIComponent(ch.id)}`, {
        method: 'DELETE',
      });
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleSavePolicy(e: FormEvent) {
    e.preventDefault();
    if (!polModelId.trim()) return;
    setSubmitting(true);
    setError(null);
    setNotice(null);
    try {
      await apiRequest<ModelDistributionPolicyView>('/api/v1/billing/distribution-policies', {
        method: 'POST',
        body: JSON.stringify({
          id: editingPolicy?.id ?? null,
          tenantId: polTenantId.trim() || '*',
          planTier: polPlanTier.trim() || '*',
          modelId: polModelId.trim(),
          allowed: polAllowed,
          rpmLimit: Math.max(0, Number(polRpmLimit) || 0),
          dailyTokenLimit: Math.max(0, Number(polDailyTokens) || 0),
          priceMultiplierBps: Math.max(0, Number(polPriceBps) || 10_000),
          fallbackModelId: polFallbackModelId.trim() || null,
          routingStrategy: polStrategy,
        }),
      });
      setPolicyModalOpen(false);
      setNotice(t('admin.routing.policySavedNotice', { model: polModelId.trim() }));
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  }

  async function handleDeletePolicy(p: ModelDistributionPolicyView) {
    setError(null);
    setNotice(null);
    try {
      await apiRequest<void>(`/api/v1/billing/distribution-policies/${encodeURIComponent(p.id)}`, {
        method: 'DELETE',
      });
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  if (isLocalOffline) {
    return null;
  }

  const tenantFilterOptions = [
    { value: ALL_FILTER, label: t('admin.routing.allTenants') },
    { value: '*', label: t('admin.routing.globalScope') },
    ...tenants.map((item) => ({ value: item.id, label: `${item.name} (${item.slug})` })),
  ];

  const modelFilterOptions = [
    { value: ALL_FILTER, label: t('admin.routing.allModels') },
    ...distinctModelIds.map((id) => ({ value: id, label: id })),
  ];

  return (
    <div className="space-y-4">
      {notice && (
        <div className="flex items-center justify-between rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-4 py-2 text-xs text-emerald-600">
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice(null)} className="cursor-pointer opacity-75 hover:opacity-100">
            ×
          </button>
        </div>
      )}

      {error && (
        <div className="flex items-center justify-between rounded-xl border border-red-500/40 bg-red-500/10 px-4 py-2 text-xs text-red-500">
          <span>{error}</span>
          <button type="button" onClick={() => setError(null)} className="cursor-pointer opacity-75 hover:opacity-100">
            ×
          </button>
        </div>
      )}

      {/* SECTION A: UPSTREAM CHANNEL POOL */}
      <section
        className="space-y-3 rounded-2xl border p-5"
        style={{ backgroundColor: 'var(--mo-composer-bg)', borderColor: 'var(--mo-composer-border)' }}
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="flex items-center gap-2 text-sm font-semibold" style={{ color: 'var(--mo-fg-primary)' }}>
              <Activity className="h-4 w-4" style={{ color: 'var(--mo-accent-primary)' }} />
              <span>{t('admin.routing.channelsTitle')}</span>
              <span
                className="rounded-full px-2 py-0.5 text-[10px] font-medium tabular-nums"
                style={{ backgroundColor: 'var(--mo-pill-bg)', color: 'var(--mo-fg-secondary)' }}
              >
                {channels.length}
              </span>
            </h3>
            <p className="mt-0.5 text-[11px]" style={{ color: 'var(--mo-fg-muted)' }}>
              {t('admin.routing.channelsDesc')}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-medium text-emerald-600 tabular-nums">
              {t('admin.routing.statHealthy', { count: channelStats.healthy })}
            </span>
            <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-medium text-amber-600 tabular-nums">
              {t('admin.routing.statCooldown', { count: channelStats.cooldown })}
            </span>
            {channelStats.disabled > 0 && (
              <span
                className="rounded-full px-2 py-0.5 text-[10px] font-medium tabular-nums"
                style={{ backgroundColor: 'var(--mo-pill-bg)', color: 'var(--mo-fg-muted)' }}
              >
                {t('admin.routing.statDisabled', { count: channelStats.disabled })}
              </span>
            )}
            <UiSelect
              variant="toolbar"
              ariaLabel={t('admin.routing.filterModelLabel')}
              minMenuWidth={180}
              value={modelFilter}
              onChange={setModelFilter}
              options={modelFilterOptions}
            />
            <UiButton variant="secondary" size="sm" onClick={() => void loadAll()} disabled={loading}>
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            </UiButton>
            <UiButton variant="primary" size="sm" onClick={() => openChannelModal(null)}>
              <Plus className="h-3.5 w-3.5" />
              <span>{t('admin.routing.addChannelBtn')}</span>
            </UiButton>
          </div>
        </div>

        {filteredChannels.length === 0 ? (
          <UiEmptyState
            icon={<Activity className="h-6 w-6" />}
            title={t('admin.routing.emptyChannelsTitle')}
            description={t('admin.routing.emptyChannelsDesc')}
            action={
              <UiButton variant="primary" size="sm" onClick={() => openChannelModal(null)}>
                <Plus className="h-3.5 w-3.5" />
                <span>{t('admin.routing.addChannelBtn')}</span>
              </UiButton>
            }
          />
        ) : (
          <div className="space-y-2">
            {filteredChannels.map((ch) => {
              const cooldownSec = getCooldownRemainingSeconds(ch.cooldownUntil);
              const isCooldown = ch.healthStatus === 'cooldown' || cooldownSec > 0;
              const isDegraded = ch.healthStatus === 'degraded';
              const healthClass = !ch.enabled
                ? 'bg-zinc-500/15 text-zinc-500'
                : isCooldown
                  ? 'bg-amber-500/15 text-amber-600'
                  : isDegraded
                    ? 'bg-red-500/15 text-red-500'
                    : 'bg-emerald-500/15 text-emerald-600';
              const healthLabel = !ch.enabled
                ? t('admin.routing.statusDisabled')
                : isCooldown
                  ? cooldownSec > 0
                    ? `${t('admin.routing.statusCooldown')} (${cooldownSec}s)`
                    : t('admin.routing.statusCooldown')
                  : isDegraded
                    ? t('admin.routing.statusDegraded')
                    : t('admin.routing.statusHealthy');

              return (
                <div
                  key={ch.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3 text-xs"
                  style={{
                    borderColor: 'var(--mo-border-default)',
                    backgroundColor: 'var(--mo-bg-surface)',
                    opacity: ch.enabled ? 1 : 0.65,
                  }}
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold" style={{ color: 'var(--mo-fg-primary)' }}>
                        {ch.channelName}
                      </span>
                      <code className="font-mono text-[11px]" style={{ color: 'var(--mo-fg-muted)' }}>
                        {ch.modelId}
                        {ch.upstreamModelId && ch.upstreamModelId !== ch.modelId
                          ? ` → ${ch.upstreamModelId}`
                          : ''}
                      </code>
                      <span
                        className="rounded-full px-2 py-0.5 text-[10px] font-medium uppercase"
                        style={{ backgroundColor: 'var(--mo-pill-bg)', color: 'var(--mo-fg-secondary)' }}
                      >
                        {ch.protocolType}
                      </span>
                      <span className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${healthClass}`}>
                        {healthLabel}
                      </span>
                      {ch.region && (
                        <span
                          className="rounded-full px-2 py-0.5 text-[10px]"
                          style={{ backgroundColor: 'var(--mo-pill-bg)', color: 'var(--mo-fg-muted)' }}
                        >
                          {ch.region}
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 font-mono text-[11px]" style={{ color: 'var(--mo-fg-muted)' }}>
                      <span className="truncate">{ch.upstreamBaseUrl}</span>
                      <span>·</span>
                      <span>P{ch.priority} / W{ch.weight}</span>
                      <span>·</span>
                      <span>{ch.rpmLimit > 0 ? `${ch.rpmLimit} RPM` : t('admin.routing.unlimited')}</span>
                      <span>·</span>
                      <span>
                        {ch.configured
                          ? (ch.apiKeyMasked || t('admin.keyReady'))
                          : t('admin.needsApiKey')}
                      </span>
                      {ch.consecutiveFailures > 0 && (
                        <>
                          <span>·</span>
                          <span className="text-amber-600">
                            {t('admin.routing.failuresCount', { count: ch.consecutiveFailures })}
                          </span>
                        </>
                      )}
                    </div>

                    {ch.lastError && (
                      <div className="truncate rounded-md bg-red-500/10 px-2 py-1 font-mono text-[10.5px] text-red-500">
                        {ch.lastError}
                      </div>
                    )}
                  </div>

                  <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                    <UiButton variant="pill" onClick={() => void handleResetChannelHealth(ch)}>
                      <RotateCcw className="h-3 w-3" />
                      <span>{t('admin.routing.resetHealthBtn')}</span>
                    </UiButton>
                    <UiButton variant="pill" onClick={() => openChannelModal(ch)}>
                      <Pencil className="h-3 w-3" />
                      <span>{t('admin.configureBtn')}</span>
                    </UiButton>
                    <UiButton variant="pill" onClick={() => void handleToggleChannelEnabled(ch)}>
                      <span>{ch.enabled ? t('admin.disableBtn') : t('admin.enableBtn')}</span>
                    </UiButton>
                    <button
                      type="button"
                      onClick={() => void handleDeleteChannel(ch)}
                      className="cursor-pointer rounded-lg p-1.5 text-red-500 hover:bg-red-500/10"
                      aria-label={`Delete channel ${ch.channelName}`}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* SECTION B: MODEL DISTRIBUTION POLICIES */}
      <section
        className="space-y-3 rounded-2xl border p-5"
        style={{ backgroundColor: 'var(--mo-composer-bg)', borderColor: 'var(--mo-composer-border)' }}
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="flex items-center gap-2 text-sm font-semibold" style={{ color: 'var(--mo-fg-primary)' }}>
              <GitBranch className="h-4 w-4" style={{ color: 'var(--mo-accent-primary)' }} />
              <span>{t('admin.routing.policiesTitle')}</span>
              <span
                className="rounded-full px-2 py-0.5 text-[10px] font-medium tabular-nums"
                style={{ backgroundColor: 'var(--mo-pill-bg)', color: 'var(--mo-fg-secondary)' }}
              >
                {policies.length}
              </span>
            </h3>
            <p className="mt-0.5 text-[11px]" style={{ color: 'var(--mo-fg-muted)' }}>
              {t('admin.routing.policiesDesc')}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <UiSelect
              variant="toolbar"
              ariaLabel={t('admin.routing.filterTenantLabel')}
              minMenuWidth={190}
              value={tenantFilter}
              onChange={setTenantFilter}
              options={tenantFilterOptions}
            />
            <UiButton variant="primary" size="sm" onClick={() => openPolicyModal(null)}>
              <Plus className="h-3.5 w-3.5" />
              <span>{t('admin.routing.addPolicyBtn')}</span>
            </UiButton>
          </div>
        </div>

        {filteredPolicies.length === 0 ? (
          <UiEmptyState
            icon={<GitBranch className="h-6 w-6" />}
            title={t('admin.routing.emptyPoliciesTitle')}
            description={t('admin.routing.emptyPoliciesDesc')}
            action={
              <UiButton variant="primary" size="sm" onClick={() => openPolicyModal(null)}>
                <Plus className="h-3.5 w-3.5" />
                <span>{t('admin.routing.addPolicyBtn')}</span>
              </UiButton>
            }
          />
        ) : (
          <div className="space-y-2">
            {filteredPolicies.map((p) => (
              <div
                key={p.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3 text-xs"
                style={{
                  borderColor: 'var(--mo-border-default)',
                  backgroundColor: 'var(--mo-bg-surface)',
                }}
              >
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold" style={{ color: 'var(--mo-fg-primary)' }}>
                      {p.modelId}
                    </span>
                    <span
                      className="rounded-full px-2 py-0.5 text-[10px] font-medium"
                      style={{ backgroundColor: 'var(--mo-pill-bg)', color: 'var(--mo-fg-secondary)' }}
                    >
                      {p.tenantId === '*'
                        ? t('admin.routing.globalScope')
                        : (tenantNameMap.get(p.tenantId) ?? p.tenantId)}
                    </span>
                    <span
                      className="rounded-full px-2 py-0.5 text-[10px] font-medium uppercase"
                      style={{ backgroundColor: 'var(--mo-pill-bg)', color: 'var(--mo-fg-secondary)' }}
                    >
                      {p.planTier === '*' ? t('admin.routing.allPlans') : p.planTier}
                    </span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                        p.allowed
                          ? 'bg-emerald-500/15 text-emerald-600'
                          : 'bg-red-500/15 text-red-500'
                      }`}
                    >
                      {p.allowed ? t('admin.routing.allowedBadge') : t('admin.routing.blockedBadge')}
                    </span>
                    <span className="font-mono text-[10px]" style={{ color: 'var(--mo-fg-muted)' }}>
                      v{p.version}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 font-mono text-[11px]" style={{ color: 'var(--mo-fg-muted)' }}>
                    <span>{p.routingStrategy}</span>
                    <span>·</span>
                    <span>
                      {formatPriceMultiplier(p.priceMultiplierBps)} ({p.priceMultiplierBps} bps)
                    </span>
                    <span>·</span>
                    <span>{p.rpmLimit > 0 ? `${p.rpmLimit} RPM` : t('admin.routing.unlimited')}</span>
                    <span>·</span>
                    <span>
                      {p.dailyTokenLimit > 0
                        ? `${p.dailyTokenLimit.toLocaleString()} tok/day`
                        : t('admin.routing.unlimitedTokens')}
                    </span>
                    {p.fallbackModelId && (
                      <>
                        <span>·</span>
                        <span>
                          {t('admin.routing.fallbackPrefix')}: {p.fallbackModelId}
                        </span>
                      </>
                    )}
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-1.5">
                  <UiButton variant="pill" onClick={() => openPolicyModal(p)}>
                    <Pencil className="h-3 w-3" />
                    <span>{t('admin.configureBtn')}</span>
                  </UiButton>
                  <button
                    type="button"
                    onClick={() => void handleDeletePolicy(p)}
                    className="cursor-pointer rounded-lg p-1.5 text-red-500 hover:bg-red-500/10"
                    aria-label={`Delete policy ${p.modelId}`}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* CHANNEL MODAL */}
      <UiModal
        open={channelModalOpen}
        onClose={() => setChannelModalOpen(false)}
        title={editingChannel ? t('admin.routing.editChannelTitle') : t('admin.routing.addChannelTitle')}
        size="lg"
        footer={
          <>
            <UiButton variant="secondary" size="sm" onClick={() => setChannelModalOpen(false)}>
              {t('common.cancel')}
            </UiButton>
            <UiButton variant="primary" size="sm" type="submit" form="mo-channel-form" disabled={submitting}>
              {t('common.save')}
            </UiButton>
          </>
        }
      >
        <form id="mo-channel-form" onSubmit={(e) => void handleSaveChannel(e)} className="space-y-3 text-xs">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block space-y-1">
              <span style={{ color: 'var(--mo-fg-secondary)' }}>{t('admin.routing.fieldModelId')}</span>
              <UiInput
                required
                value={chModelId}
                onChange={(e) => setChModelId(e.target.value)}
                list="mo-routing-model-ids"
                placeholder="gpt-4.1"
              />
              <datalist id="mo-routing-model-ids">
                {distinctModelIds.map((id) => (
                  <option key={id} value={id} />
                ))}
              </datalist>
            </label>
            <label className="block space-y-1">
              <span style={{ color: 'var(--mo-fg-secondary)' }}>{t('admin.routing.fieldChannelName')}</span>
              <UiInput
                required
                value={chName}
                onChange={(e) => setChName(e.target.value)}
                placeholder="primary-us-east"
              />
            </label>
          </div>

          <div className="grid gap-3 sm:grid-cols-3">
            <label className="block space-y-1">
              <span style={{ color: 'var(--mo-fg-secondary)' }}>{t('admin.routing.fieldVendor')}</span>
              <UiInput value={chVendor} onChange={(e) => setChVendor(e.target.value)} placeholder="openai" />
            </label>
            <label className="block space-y-1">
              <span style={{ color: 'var(--mo-fg-secondary)' }}>{t('admin.routing.fieldProtocol')}</span>
              <UiSelect
                value={chProtocol}
                onChange={setChProtocol}
                options={PROTOCOL_OPTIONS.map((p) => ({ value: p, label: p }))}
              />
            </label>
            <label className="block space-y-1">
              <span style={{ color: 'var(--mo-fg-secondary)' }}>{t('admin.routing.fieldRegion')}</span>
              <UiInput value={chRegion} onChange={(e) => setChRegion(e.target.value)} placeholder="us-east" />
            </label>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block space-y-1">
              <span style={{ color: 'var(--mo-fg-secondary)' }}>{t('admin.routing.fieldBaseUrl')}</span>
              <UiInput
                required
                value={chBaseUrl}
                onChange={(e) => setChBaseUrl(e.target.value)}
                placeholder="https://api.openai.com/v1"
              />
            </label>
            <label className="block space-y-1">
              <span style={{ color: 'var(--mo-fg-secondary)' }}>{t('admin.routing.fieldUpstreamModel')}</span>
              <UiInput
                value={chUpstreamModelId}
                onChange={(e) => setChUpstreamModelId(e.target.value)}
                placeholder={chModelId || 'gpt-4.1'}
              />
            </label>
          </div>

          <label className="block space-y-1">
            <span style={{ color: 'var(--mo-fg-secondary)' }}>{t('admin.routing.fieldApiKey')}</span>
            <UiInput
              type="password"
              autoComplete="off"
              value={chApiKey}
              onChange={(e) => setChApiKey(e.target.value)}
              placeholder={editingChannel ? t('admin.routing.keepKeyPlaceholder') : t('admin.routing.enterKeyPlaceholder')}
            />
          </label>

          <div className="grid gap-3 sm:grid-cols-3">
            <label className="block space-y-1">
              <span style={{ color: 'var(--mo-fg-secondary)' }}>{t('admin.routing.fieldPriority')}</span>
              <UiInput type="number" min={0} value={chPriority} onChange={(e) => setChPriority(e.target.value)} />
            </label>
            <label className="block space-y-1">
              <span style={{ color: 'var(--mo-fg-secondary)' }}>{t('admin.routing.fieldWeight')}</span>
              <UiInput type="number" min={1} value={chWeight} onChange={(e) => setChWeight(e.target.value)} />
            </label>
            <label className="block space-y-1">
              <span style={{ color: 'var(--mo-fg-secondary)' }}>{t('admin.routing.fieldRpmLimit')}</span>
              <UiInput type="number" min={0} value={chRpmLimit} onChange={(e) => setChRpmLimit(e.target.value)} />
            </label>
          </div>

          <label className="flex items-center gap-2 pt-1">
            <input type="checkbox" checked={chEnabled} onChange={(e) => setChEnabled(e.target.checked)} />
            <span style={{ color: 'var(--mo-fg-primary)' }}>{t('admin.routing.fieldEnabled')}</span>
          </label>
        </form>
      </UiModal>

      {/* DISTRIBUTION POLICY MODAL */}
      <UiModal
        open={policyModalOpen}
        onClose={() => setPolicyModalOpen(false)}
        title={editingPolicy ? t('admin.routing.editPolicyTitle') : t('admin.routing.addPolicyTitle')}
        size="lg"
        footer={
          <>
            <UiButton variant="secondary" size="sm" onClick={() => setPolicyModalOpen(false)}>
              {t('common.cancel')}
            </UiButton>
            <UiButton variant="primary" size="sm" type="submit" form="mo-policy-form" disabled={submitting}>
              {t('common.save')}
            </UiButton>
          </>
        }
      >
        <form id="mo-policy-form" onSubmit={(e) => void handleSavePolicy(e)} className="space-y-3 text-xs">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block space-y-1">
              <span style={{ color: 'var(--mo-fg-secondary)' }}>{t('admin.routing.fieldTenantId')}</span>
              <UiInput
                value={polTenantId}
                onChange={(e) => setPolTenantId(e.target.value)}
                list="mo-routing-tenant-ids"
                placeholder="*"
              />
              <datalist id="mo-routing-tenant-ids">
                <option value="*" label={t('admin.routing.globalScope')} />
                {tenants.map((item) => (
                  <option key={item.id} value={item.id} label={`${item.name} (${item.slug})`} />
                ))}
              </datalist>
            </label>

            <label className="block space-y-1">
              <span style={{ color: 'var(--mo-fg-secondary)' }}>{t('admin.routing.fieldPlanTier')}</span>
              <UiSelect
                value={polPlanTier}
                onChange={setPolPlanTier}
                options={PLAN_TIER_OPTIONS.map((tier) => ({
                  value: tier,
                  label: tier === '*' ? t('admin.routing.allPlans') : tier.toUpperCase(),
                }))}
              />
            </label>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block space-y-1">
              <span style={{ color: 'var(--mo-fg-secondary)' }}>{t('admin.routing.fieldModelId')}</span>
              <UiInput
                required
                value={polModelId}
                onChange={(e) => setPolModelId(e.target.value)}
                list="mo-routing-model-ids"
                placeholder="gpt-4.1"
              />
            </label>
            <label className="block space-y-1">
              <span style={{ color: 'var(--mo-fg-secondary)' }}>{t('admin.routing.fieldStrategy')}</span>
              <UiSelect
                value={polStrategy}
                onChange={setPolStrategy}
                options={ROUTING_STRATEGY_OPTIONS.map((s) => ({ value: s, label: s }))}
              />
            </label>
          </div>

          <div className="grid gap-3 sm:grid-cols-3">
            <label className="block space-y-1">
              <span style={{ color: 'var(--mo-fg-secondary)' }}>
                {t('admin.routing.fieldPriceBps')} ({formatPriceMultiplier(Number(polPriceBps))})
              </span>
              <UiInput
                type="number"
                min={0}
                value={polPriceBps}
                onChange={(e) => setPolPriceBps(e.target.value)}
              />
            </label>
            <label className="block space-y-1">
              <span style={{ color: 'var(--mo-fg-secondary)' }}>{t('admin.routing.fieldRpmLimit')}</span>
              <UiInput
                type="number"
                min={0}
                value={polRpmLimit}
                onChange={(e) => setPolRpmLimit(e.target.value)}
              />
            </label>
            <label className="block space-y-1">
              <span style={{ color: 'var(--mo-fg-secondary)' }}>{t('admin.routing.fieldDailyTokens')}</span>
              <UiInput
                type="number"
                min={0}
                value={polDailyTokens}
                onChange={(e) => setPolDailyTokens(e.target.value)}
              />
            </label>
          </div>

          <label className="block space-y-1">
            <span style={{ color: 'var(--mo-fg-secondary)' }}>{t('admin.routing.fieldFallbackModel')}</span>
            <UiInput
              value={polFallbackModelId}
              onChange={(e) => setPolFallbackModelId(e.target.value)}
              list="mo-routing-model-ids"
              placeholder={t('admin.routing.optionalPlaceholder')}
            />
          </label>

          <label className="flex items-center gap-2 pt-1">
            <input type="checkbox" checked={polAllowed} onChange={(e) => setPolAllowed(e.target.checked)} />
            <span style={{ color: 'var(--mo-fg-primary)' }}>{t('admin.routing.fieldAllowed')}</span>
          </label>
        </form>
      </UiModal>
    </div>
  );
}
