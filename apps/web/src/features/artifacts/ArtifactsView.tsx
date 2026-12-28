import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Archive,
  Box,
  Boxes,
  Check,
  Copy,
  ExternalLink,
  FolderKanban,
  Globe,
  Import,
  Layers,
  Loader2,
  MessageSquare,
  Pin,
  PinOff,
  Plus,
  RefreshCw,
  Search,
  Settings2,
  Share2,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { useI18n } from '../../i18n';
import { copyTextToClipboard } from '../../lib/clipboard';
import {
  BlenderSceneWizardModal,
  ImportShareModal,
  ShareArtifactModal,
  ShareServerConfigModal,
  TemplatePickerModal,
} from './ArtifactModals';
import { ArtifactStudioView } from './ArtifactStudioView';
import {
  ARTIFACT_UPDATED_EVENT,
  deleteArtifactById,
  duplicateArtifactById,
  fetchArtifactTemplates,
  formatArtifactBytes,
  is3dKind,
  listArtifacts,
  patchArtifactMeta,
  resolveArtifactPreviewUrl,
  subscribeArtifactEvents,
  type ArtifactSummary,
  type ArtifactTemplate,
  type BlenderStatus,
  type Scene3dPresetInfo,
  type ShareConfig,
} from './artifactsApi';

type HubFilter = 'all' | 'pinned' | '3d' | 'web' | 'shared' | 'archived';

const STARTER_PROMPTS = [
  { key: 'gitWeekly', prompt: '把这周的 git 提交做成一页带图表和 KPI 卡片的交互式周报，并发布到 MateOne Artifacts' },
  { key: 'archDiagram', prompt: '把这个项目的核心架构画成一张可交互、支持缩放和点击展开详情的系统架构图 Artifact' },
  { key: 'pomodoro', prompt: '给我做一个带音效提醒、任务清单和本地数据持久化的番茄钟小工具 Artifact' },
  { key: 'blenderPavilion', prompt: '用 artifact_blender_compile 为我构建一座 3D 古典亭台楼阁场景（含琉璃瓦屋顶、朱红立柱、汉白玉台基），生成可交互 GLB 模型' },
] as const;

export function ArtifactsView({
  initialArtifactId,
  onLaunchInChat,
}: {
  initialArtifactId?: string | null;
  onLaunchInChat: (prompt: string) => void;
}) {
  const { t } = useI18n();
  const [items, setItems] = useState<ArtifactSummary[]>([]);
  const [templates, setTemplates] = useState<ArtifactTemplate[]>([]);
  const [presets3d, setPresets3d] = useState<Scene3dPresetInfo[]>([]);
  const [blender, setBlender] = useState<BlenderStatus | null>(null);
  const [shareConfig, setShareConfig] = useState<ShareConfig>({ lanEnabled: false });
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);

  const [selectedId, setSelectedIdState] = useState<string | null>(initialArtifactId || null);

  const setSelectedId = useCallback((id: string | null) => {
    setSelectedIdState(id);
    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      if (id) url.searchParams.set('id', id);
      else url.searchParams.delete('id');
      window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`);
    }
  }, []);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<HubFilter>('all');
  const [folderFilter, setFolderFilter] = useState<string>('');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const [showTemplates, setShowTemplates] = useState(false);
  const [showBlenderWizard, setShowBlenderWizard] = useState(false);
  const [showImport, setShowImport] = useState(false);
  const [showShareCfg, setShowShareCfg] = useState(false);
  const [sharingItem, setSharingItem] = useState<ArtifactSummary | null>(null);

  useEffect(() => {
    if (initialArtifactId) setSelectedIdState(initialArtifactId);
  }, [initialArtifactId]);

  const loadAll = useCallback(async () => {
    try {
      const [listRes, tplRes] = await Promise.all([
        listArtifacts({ includeArchived: true }),
        fetchArtifactTemplates(),
      ]);
      setItems(listRes.items);
      setBlender(listRes.blender);
      setShareConfig(listRes.shareConfig);
      setTemplates(tplRes.templates);
      setPresets3d(tplRes.presets3d);
      setErr(null);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
    const unsub = subscribeArtifactEvents(() => void loadAll());
    const onLocal = () => void loadAll();
    window.addEventListener(ARTIFACT_UPDATED_EVENT, onLocal);
    return () => {
      unsub();
      window.removeEventListener(ARTIFACT_UPDATED_EVENT, onLocal);
    };
  }, [loadAll]);

  const folders = useMemo(() => {
    const set = new Set<string>();
    for (const it of items) {
      if (it.meta.folder && !it.meta.archived) set.add(it.meta.folder);
    }
    return Array.from(set).sort();
  }, [items]);

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((it) => {
      if (filter === 'archived') {
        if (!it.meta.archived) return false;
      } else if (it.meta.archived) {
        return false;
      }
      if (filter === 'pinned' && !it.meta.pinned) return false;
      if (filter === '3d' && !is3dKind(it.meta.kind)) return false;
      if (filter === 'web' && is3dKind(it.meta.kind)) return false;
      if (filter === 'shared' && !it.share) return false;
      if (folderFilter && it.meta.folder !== folderFilter) return false;
      if (q) {
        const hay = `${it.meta.title} ${it.meta.description} ${it.meta.kind} ${it.meta.folder || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [items, filter, folderFilter, search]);

  if (selectedId) {
    return (
      <>
        <ArtifactStudioView
          artifactId={selectedId}
          blenderAvailable={Boolean(blender?.available)}
          onBack={() => {
            setSelectedId(null);
            void loadAll();
          }}
          onShare={(summary) => setSharingItem(summary)}
          onLaunchInChat={onLaunchInChat}
        />
        <ShareArtifactModal
          item={sharingItem}
          onClose={() => setSharingItem(null)}
          onUpdated={() => void loadAll()}
        />
      </>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col overflow-y-auto px-5 py-5" style={{ backgroundColor: 'var(--mo-bg-canvas)' }}>
      <div className="mx-auto w-full max-w-6xl space-y-5">
        {/* Top Toolbar */}
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <span
              className="inline-flex h-10 w-10 items-center justify-center rounded-xl border"
              style={{
                backgroundColor: 'rgba(56,189,248,0.12)',
                borderColor: 'rgba(56,189,248,0.35)',
                color: '#38bdf8',
              }}
            >
              <Layers className="h-5 w-5" />
            </span>
            <div>
              <h1 className="text-base font-semibold" style={{ color: 'var(--mo-fg-primary)' }}>
                {t('nav.artifacts')}
              </h1>
              <p className="text-xs" style={{ color: 'var(--mo-fg-muted)' }}>
                {t('artifacts.subtitle')}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span
              className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium"
              style={{
                borderColor: 'rgba(16,185,129,0.35)',
                backgroundColor: 'rgba(16,185,129,0.08)',
                color: '#10b981',
              }}
            >
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
              {t('artifacts.mcpReadyBadge')}
            </span>
            {blender && (
              <span
                className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium"
                style={{
                  borderColor: blender.available ? 'rgba(56,189,248,0.35)' : 'var(--mo-border-default)',
                  backgroundColor: blender.available ? 'rgba(56,189,248,0.08)' : 'var(--mo-bg-surface)',
                  color: blender.available ? '#38bdf8' : 'var(--mo-fg-muted)',
                }}
              >
                <Boxes className="h-3 w-3" />
                {blender.available ? blender.version || 'Blender' : t('artifacts.webgl3dMode')}
              </span>
            )}
          </div>
        </header>

        {/* Primary Action Buttons */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            data-testid="artifacts-new-template-btn"
            onClick={() => setShowTemplates(true)}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold shadow-sm"
            style={{ backgroundColor: 'var(--mo-send-bg)', color: 'var(--mo-send-fg)' }}
          >
            <Plus className="h-3.5 w-3.5" />
            <span>{t('artifacts.newFromTemplate')}</span>
          </button>

          <button
            type="button"
            data-testid="artifacts-new-3d-btn"
            onClick={() => setShowBlenderWizard(true)}
            className="mo-hover inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-sky-500/40 bg-sky-500/12 px-3.5 py-2 text-xs font-semibold text-sky-400"
          >
            <Boxes className="h-3.5 w-3.5" />
            <span>{t('artifacts.new3dScene')}</span>
          </button>

          <button
            type="button"
            data-testid="artifacts-import-btn"
            onClick={() => setShowImport(true)}
            className="mo-hover inline-flex cursor-pointer items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-medium"
            style={{
              backgroundColor: 'var(--mo-bg-surface)',
              borderColor: 'var(--mo-border-default)',
              color: 'var(--mo-fg-primary)',
            }}
          >
            <Import className="h-3.5 w-3.5" />
            <span>{t('artifacts.importLink')}</span>
          </button>

          <button
            type="button"
            onClick={() => setShowShareCfg(true)}
            className="mo-hover inline-flex cursor-pointer items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-medium"
            style={{
              backgroundColor: 'var(--mo-bg-surface)',
              borderColor: 'var(--mo-border-default)',
              color: 'var(--mo-fg-primary)',
            }}
          >
            <Settings2 className="h-3.5 w-3.5" />
            <span>{t('artifacts.shareServer')}</span>
          </button>

          <button
            type="button"
            onClick={() => void loadAll()}
            className="mo-hover ml-auto inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-xl border"
            style={{
              backgroundColor: 'var(--mo-bg-surface)',
              borderColor: 'var(--mo-border-default)',
              color: 'var(--mo-fg-muted)',
            }}
            title="Refresh"
          >
            <RefreshCw className="h-3.5 w-3.5" />
          </button>
        </div>

        {/* Search & Filter Chips */}
        {items.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: 'all', label: t('artifacts.filterAll') },
                  { id: 'pinned', label: t('artifacts.filterPinned') },
                  { id: '3d', label: t('artifacts.filter3d') },
                  { id: 'web', label: t('artifacts.filterWeb') },
                  { id: 'shared', label: t('artifacts.filterShared') },
                  { id: 'archived', label: t('artifacts.filterArchived') },
                ] as const
              ).map((chip) => (
                <button
                  key={chip.id}
                  type="button"
                  onClick={() => {
                    setFilter(chip.id);
                    setFolderFilter('');
                  }}
                  className="cursor-pointer rounded-full border px-3 py-1 text-[11.5px] font-medium transition"
                  style={{
                    backgroundColor: filter === chip.id && !folderFilter ? 'var(--mo-send-bg)' : 'var(--mo-bg-surface)',
                    borderColor: filter === chip.id && !folderFilter ? 'var(--mo-send-bg)' : 'var(--mo-border-default)',
                    color: filter === chip.id && !folderFilter ? 'var(--mo-send-fg)' : 'var(--mo-fg-muted)',
                  }}
                >
                  {chip.label}
                </button>
              ))}
              {folders.map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => setFolderFilter((cur) => (cur === f ? '' : f))}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-full border px-2.5 py-1 text-[11.5px]"
                  style={{
                    backgroundColor: folderFilter === f ? 'rgba(59,130,246,0.16)' : 'var(--mo-bg-surface)',
                    borderColor: folderFilter === f ? 'var(--mo-accent-primary)' : 'var(--mo-border-default)',
                    color: folderFilter === f ? 'var(--mo-accent-primary)' : 'var(--mo-fg-muted)',
                  }}
                >
                  <FolderKanban className="h-3 w-3" />
                  <span>{f}</span>
                </button>
              ))}
            </div>
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 opacity-50" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={t('artifacts.searchPlaceholder')}
                className="w-52 rounded-xl border py-1.5 pl-8 pr-3 text-xs outline-none"
                style={{
                  backgroundColor: 'var(--mo-bg-surface)',
                  borderColor: 'var(--mo-border-default)',
                  color: 'var(--mo-fg-primary)',
                }}
              />
            </div>
          </div>
        )}

        {err && (
          <div className="rounded-xl border border-red-500/40 bg-red-500/10 px-4 py-2.5 text-xs text-red-400">
            {err}
          </div>
        )}

        {loading ? (
          <div className="flex h-48 items-center justify-center">
            <Loader2 className="h-6 w-6 animate-spin opacity-60" />
          </div>
        ) : items.length === 0 ? (
          <div
            className="flex flex-col items-center rounded-2xl border px-6 py-12 text-center"
            style={{
              backgroundColor: 'var(--mo-bg-surface)',
              borderColor: 'var(--mo-border-default)',
            }}
          >
            <h2 className="text-base font-semibold" style={{ color: 'var(--mo-fg-primary)' }}>
              {t('artifacts.emptyTitle')}
            </h2>
            <p className="mt-1.5 max-w-xl text-xs leading-relaxed" style={{ color: 'var(--mo-fg-muted)' }}>
              {t('artifacts.emptyDesc')}
            </p>
            <div className="mt-6 grid w-full max-w-2xl grid-cols-1 gap-2.5 sm:grid-cols-2">
              {STARTER_PROMPTS.map((sp) => (
                <div
                  key={sp.key}
                  className="flex flex-col justify-between gap-2 rounded-xl border p-3.5 text-left"
                  style={{
                    backgroundColor: 'var(--mo-bg-canvas)',
                    borderColor: sp.key === 'blenderPavilion' ? 'rgba(56,189,248,0.35)' : 'var(--mo-border-default)',
                  }}
                >
                  <p className="text-xs leading-relaxed" style={{ color: 'var(--mo-fg-primary)' }}>
                    {sp.prompt}
                  </p>
                  <div className="flex items-center justify-between pt-1">
                    <button
                      type="button"
                      onClick={() => onLaunchInChat(sp.prompt)}
                      className="inline-flex cursor-pointer items-center gap-1 text-[11px] font-medium text-sky-400 hover:underline"
                    >
                      <Sparkles className="h-3 w-3" />
                      <span>{t('artifacts.launchInChat')}</span>
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        await copyTextToClipboard(sp.prompt);
                        setCopiedKey(sp.key);
                        window.setTimeout(() => setCopiedKey(null), 1600);
                      }}
                      className="mo-hover inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-md"
                      style={{ color: 'var(--mo-fg-muted)' }}
                      title={t('artifacts.copy')}
                    >
                      {copiedKey === sp.key ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        ) : visible.length === 0 ? (
          <div className="rounded-2xl border py-12 text-center text-xs" style={{ borderColor: 'var(--mo-border-default)', color: 'var(--mo-fg-muted)' }}>
            {t('artifacts.noMatch')}
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
            {visible.map((it) => {
              const latestVer = it.meta.versions.at(-1)?.version ?? 1;
              const is3d = is3dKind(it.meta.kind);
              return (
                <article
                  key={it.meta.id}
                  data-testid={`artifact-card-${it.meta.id}`}
                  className="group flex flex-col overflow-hidden rounded-2xl border transition hover:shadow-lg"
                  style={{
                    backgroundColor: 'var(--mo-bg-surface)',
                    borderColor: is3d ? 'rgba(56,189,248,0.3)' : 'var(--mo-border-default)',
                  }}
                >
                  {/* Visual header strip */}
                  <button
                    type="button"
                    onClick={() => setSelectedId(it.meta.id)}
                    className="relative flex h-28 w-full cursor-pointer items-center justify-center overflow-hidden border-b text-left"
                    style={{
                      borderColor: 'var(--mo-border-default)',
                      background: is3d
                        ? 'radial-gradient(circle at 30% 25%, rgba(56,189,248,0.28), rgba(15,23,42,0.95))'
                        : 'radial-gradient(circle at 25% 20%, rgba(99,102,241,0.18), rgba(15,23,42,0.75))',
                    }}
                  >
                    {is3d ? (
                      it.meta.kind === 'blender' ? (
                        <Boxes className="h-10 w-10 text-sky-400/90 transition group-hover:scale-105" />
                      ) : (
                        <Box className="h-10 w-10 text-indigo-400/90 transition group-hover:scale-105" />
                      )
                    ) : (
                      <Globe className="h-9 w-9 text-slate-300/75 transition group-hover:scale-105" />
                    )}
                    <span className="absolute left-2.5 top-2.5 rounded-full bg-black/55 px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide text-slate-200 backdrop-blur">
                      {it.meta.kind}
                    </span>
                    <span className="absolute right-2.5 top-2.5 rounded-full bg-black/55 px-2 py-0.5 font-mono text-[10px] text-slate-200 backdrop-blur">
                      v{latestVer}
                    </span>
                    {it.share && (
                      <span className="absolute bottom-2 right-2.5 inline-flex items-center gap-1 rounded-full bg-emerald-500/20 px-2 py-0.5 text-[10px] font-medium text-emerald-300 backdrop-blur">
                        <Globe className="h-2.5 w-2.5" />
                        {t('artifacts.sharedBadge')}
                      </span>
                    )}
                  </button>

                  <div className="flex flex-1 flex-col gap-2 p-3.5">
                    <div className="flex items-start justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => setSelectedId(it.meta.id)}
                        className="cursor-pointer truncate text-left text-sm font-semibold hover:underline"
                        style={{ color: 'var(--mo-fg-primary)' }}
                      >
                        {it.meta.title}
                      </button>
                      <button
                        type="button"
                        onClick={() => void patchArtifactMeta(it.meta.id, { pinned: !it.meta.pinned }).then(loadAll)}
                        className="mo-hover shrink-0 cursor-pointer rounded-md p-1"
                        style={{ color: it.meta.pinned ? 'var(--mo-accent-primary)' : 'var(--mo-fg-muted)' }}
                      >
                        {it.meta.pinned ? <PinOff className="h-3.5 w-3.5" /> : <Pin className="h-3.5 w-3.5" />}
                      </button>
                    </div>

                    {it.meta.description && (
                      <p className="line-clamp-2 text-[11.5px] leading-relaxed" style={{ color: 'var(--mo-fg-muted)' }}>
                        {it.meta.description}
                      </p>
                    )}

                    <div className="mt-auto flex items-center justify-between pt-2 text-[11px]" style={{ color: 'var(--mo-fg-muted)' }}>
                      <span className="flex items-center gap-2">
                        <span>{formatArtifactBytes(it.stats.totalBytes)}</span>
                        {it.stats.openComments > 0 && (
                          <span className="inline-flex items-center gap-0.5 text-amber-400">
                            <MessageSquare className="h-3 w-3" />
                            {it.stats.openComments}
                          </span>
                        )}
                      </span>
                      <div className="flex items-center gap-0.5">
                        <button
                          type="button"
                          onClick={() => setSharingItem(it)}
                          className="mo-hover cursor-pointer rounded-md p-1"
                          title={t('artifacts.share')}
                        >
                          <Share2 className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void duplicateArtifactById(it.meta.id).then(loadAll)}
                          className="mo-hover cursor-pointer rounded-md p-1"
                          title={t('artifacts.duplicate')}
                        >
                          <Copy className="h-3.5 w-3.5" />
                        </button>
                        <a
                          href={resolveArtifactPreviewUrl(it.meta.id)}
                          target="_blank"
                          rel="noreferrer"
                          data-open-external="true"
                          className="mo-hover rounded-md p-1"
                          title={t('artifacts.openInTab')}
                        >
                          <ExternalLink className="h-3.5 w-3.5" />
                        </a>
                        <button
                          type="button"
                          onClick={() => void patchArtifactMeta(it.meta.id, { archived: !it.meta.archived }).then(loadAll)}
                          className="mo-hover cursor-pointer rounded-md p-1"
                          title={t('artifacts.archive')}
                        >
                          <Archive className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if (window.confirm(t('artifacts.confirmDelete', { name: it.meta.title }))) {
                              void deleteArtifactById(it.meta.id).then(loadAll);
                            }
                          }}
                          className="mo-hover cursor-pointer rounded-md p-1 text-rose-400"
                          title={t('common.delete')}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>

      <TemplatePickerModal
        open={showTemplates}
        templates={templates}
        onClose={() => setShowTemplates(false)}
        onCreated={(id) => {
          void loadAll();
          setSelectedId(id);
        }}
      />

      <BlenderSceneWizardModal
        open={showBlenderWizard}
        blender={blender}
        presets={presets3d}
        onClose={() => setShowBlenderWizard(false)}
        onCreated={(id) => {
          void loadAll();
          setSelectedId(id);
        }}
      />

      <ImportShareModal
        open={showImport}
        onClose={() => setShowImport(false)}
        onImported={(id) => {
          void loadAll();
          setSelectedId(id);
        }}
      />

      <ShareServerConfigModal
        open={showShareCfg}
        initial={shareConfig}
        onClose={() => setShowShareCfg(false)}
        onSaved={(cfg) => setShareConfig(cfg)}
      />

      <ShareArtifactModal
        item={sharingItem}
        onClose={() => setSharingItem(null)}
        onUpdated={() => void loadAll()}
      />
    </div>
  );
}
