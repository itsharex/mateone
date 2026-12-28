import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Check,
  ChevronDown,
  CornerDownLeft,
  Folder,
  FolderGit2,
  FolderPlus,
  Search,
  Star,
  Terminal,
  X,
} from 'lucide-react';
import { useI18n } from '../../i18n';
import { AppIconBadge } from '../apps/AppIconBadge';
import type { AppIconKey, ProjectKind } from '../apps/appsCatalog';
import type { ManagedProject } from '../projects/projectsStore';
import { compactParentHint } from '../workspace/directoryBrowseAdapter';
import { basenameOfDir, normalizeExtraDirPath } from '../workspace/extraDirsStore';
import {
  addRecentWorkspaceRoot,
  getRecentWorkspaceRoots,
  removeRecentWorkspaceRoot,
  type RecentWorkspaceRoot,
} from '../workspace/ProjectFolderDialog';
import {
  FAVORITE_ROOTS_CHANGED_EVENT,
  getFavoriteWorkspaceRoots,
  toggleFavoriteWorkspaceRoot,
  type FavoriteWorkspaceRoot,
} from '../workspace/workspaceProjectsStore';

const KIND_APP_ICON: Record<ProjectKind, AppIconKey> = {
  code: 'code',
  product: 'compass',
  content: 'clapperboard',
  business: 'briefcase',
  data: 'pieChart',
};

export interface GitProjectPickerItem {
  path: string;
  normalizedPath: string;
  name: string;
  subtitle: string;
  summary?: string;
  kind?: ProjectKind;
  isManaged: boolean;
  isPinned: boolean;
  isRecent: boolean;
}

export interface GitProjectPickerSections {
  pinned: GitProjectPickerItem[];
  projects: GitProjectPickerItem[];
  recent: GitProjectPickerItem[];
  flat: GitProjectPickerItem[];
}

export function buildGitProjectPickerSections(params: {
  favorites: readonly FavoriteWorkspaceRoot[];
  projects: readonly ManagedProject[];
  recents: readonly RecentWorkspaceRoot[];
  query?: string;
  maxRecents?: number;
}): GitProjectPickerSections {
  const { favorites, projects, recents, query = '', maxRecents = 6 } = params;
  const managedByNorm = new Map<string, ManagedProject>();
  for (const p of projects) {
    if (!p.rootPath) continue;
    managedByNorm.set(normalizeExtraDirPath(p.rootPath), p);
  }

  const needle = query.trim().toLowerCase();
  const matches = (item: GitProjectPickerItem) => {
    if (!needle) return true;
    return (
      item.name.toLowerCase().includes(needle) ||
      item.path.toLowerCase().includes(needle) ||
      Boolean(item.summary && item.summary.toLowerCase().includes(needle))
    );
  };

  const pinnedSet = new Set<string>();
  const pinned: GitProjectPickerItem[] = [];
  for (const fav of favorites) {
    const norm = normalizeExtraDirPath(fav.path);
    if (!norm || norm === '.' || pinnedSet.has(norm)) continue;
    pinnedSet.add(norm);
    const managed = managedByNorm.get(norm);
    const item: GitProjectPickerItem = {
      path: managed?.rootPath || fav.path,
      normalizedPath: norm,
      name: managed?.name || fav.name || basenameOfDir(fav.path),
      subtitle: compactParentHint(managed?.rootPath || fav.path) || (managed?.rootPath || fav.path),
      summary: managed?.summary,
      kind: managed?.kind,
      isManaged: Boolean(managed),
      isPinned: true,
      isRecent: false,
    };
    if (matches(item)) pinned.push(item);
  }

  const projectSet = new Set<string>();
  const projectItems: GitProjectPickerItem[] = [];
  for (const proj of projects) {
    const norm = normalizeExtraDirPath(proj.rootPath);
    if (!norm || norm === '.' || pinnedSet.has(norm) || projectSet.has(norm)) continue;
    projectSet.add(norm);
    const item: GitProjectPickerItem = {
      path: proj.rootPath,
      normalizedPath: norm,
      name: proj.name || basenameOfDir(proj.rootPath),
      subtitle: compactParentHint(proj.rootPath) || proj.rootPath,
      summary: proj.summary,
      kind: proj.kind,
      isManaged: true,
      isPinned: false,
      isRecent: false,
    };
    if (matches(item)) projectItems.push(item);
  }

  const recentSet = new Set<string>();
  const recentItems: GitProjectPickerItem[] = [];
  for (const rec of recents) {
    const norm = normalizeExtraDirPath(rec.path);
    if (!norm || norm === '.' || pinnedSet.has(norm) || projectSet.has(norm) || recentSet.has(norm)) {
      continue;
    }
    recentSet.add(norm);
    const item: GitProjectPickerItem = {
      path: rec.path,
      normalizedPath: norm,
      name: rec.name || basenameOfDir(rec.path),
      subtitle: compactParentHint(rec.path) || rec.path,
      isManaged: false,
      isPinned: false,
      isRecent: true,
    };
    if (matches(item)) recentItems.push(item);
    if (recentItems.length >= maxRecents) break;
  }

  return {
    pinned,
    projects: projectItems,
    recent: recentItems,
    flat: [...pinned, ...projectItems, ...recentItems],
  };
}

export interface GitProjectPickerProps {
  rootPath: string;
  isGitRepo?: boolean;
  projects: readonly ManagedProject[];
  onSelectRoot: (nextPath: string) => void;
  onOpenFolderDialog: () => void;
}

export function GitProjectPicker({
  rootPath,
  isGitRepo = false,
  projects,
  onSelectRoot,
  onOpenFolderDialog,
}: GitProjectPickerProps) {
  const { t } = useI18n();
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const manualInputRef = useRef<HTMLInputElement | null>(null);
  const listScrollRef = useRef<HTMLDivElement | null>(null);

  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [highlightIdx, setHighlightIdx] = useState(0);
  const [manualOpen, setManualOpen] = useState(false);
  const [manualValue, setManualValue] = useState('');
  const [favorites, setFavorites] = useState<FavoriteWorkspaceRoot[]>(() =>
    getFavoriteWorkspaceRoots(),
  );
  const [recents, setRecents] = useState<RecentWorkspaceRoot[]>(() => getRecentWorkspaceRoots());
  const [coords, setCoords] = useState<{ top: number; left: number; width: number }>({
    top: 56,
    left: 16,
    width: 328,
  });

  useEffect(() => {
    const syncFavs = () => setFavorites(getFavoriteWorkspaceRoots());
    window.addEventListener(FAVORITE_ROOTS_CHANGED_EVENT, syncFavs);
    return () => window.removeEventListener(FAVORITE_ROOTS_CHANGED_EVENT, syncFavs);
  }, []);

  useEffect(() => {
    if (!open) return;
    setFavorites(getFavoriteWorkspaceRoots());
    setRecents(getRecentWorkspaceRoots());
    setQuery('');
    setHighlightIdx(0);
    setManualOpen(false);
    setManualValue(rootPath);
    requestAnimationFrame(() => searchInputRef.current?.focus());
  }, [open, rootPath]);

  useEffect(() => {
    if (manualOpen) {
      requestAnimationFrame(() => manualInputRef.current?.focus());
    }
  }, [manualOpen]);

  const normalizedActive = rootPath ? normalizeExtraDirPath(rootPath) : '';

  const matchedManaged = useMemo(
    () =>
      normalizedActive
        ? projects.find((p) => normalizeExtraDirPath(p.rootPath) === normalizedActive) ?? null
        : null,
    [projects, normalizedActive],
  );

  const sections = useMemo(
    () => buildGitProjectPickerSections({ favorites, projects, recents, query }),
    [favorites, projects, recents, query],
  );

  useEffect(() => {
    if (highlightIdx >= sections.flat.length) {
      setHighlightIdx(sections.flat.length > 0 ? 0 : -1);
    }
  }, [sections.flat.length, highlightIdx]);

  useLayoutEffect(() => {
    if (!open) return;
    const reposition = () => {
      const anchor = triggerRef.current;
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const width = Math.min(336, Math.max(240, vw - 24));
      if (!anchor) return;
      const rect = anchor.getBoundingClientRect();
      const estH = popoverRef.current?.offsetHeight || 360;
      const spaceBelow = vh - rect.bottom - 12;
      const top =
        spaceBelow >= estH || spaceBelow >= rect.top - 12
          ? Math.min(vh - Math.min(estH, vh - 24) - 12, rect.bottom + 6)
          : Math.max(12, rect.top - estH - 6);
      const left = Math.max(12, Math.min(vw - width - 12, rect.left));
      setCoords({ top, left, width });
    };
    reposition();
    window.addEventListener('resize', reposition);
    window.addEventListener('scroll', reposition, true);
    return () => {
      window.removeEventListener('resize', reposition);
      window.removeEventListener('scroll', reposition, true);
    };
  }, [open, sections.flat.length, manualOpen]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (popoverRef.current?.contains(target)) return;
      if (triggerRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      if (manualOpen) {
        setManualOpen(false);
      } else if (query) {
        setQuery('');
        setHighlightIdx(0);
      } else {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown, true);
    };
  }, [open, manualOpen, query]);

  const commitSelect = (targetPath: string) => {
    const clean = targetPath.trim();
    if (!clean) return;
    const updatedRecents = addRecentWorkspaceRoot(clean);
    setRecents(updatedRecents);
    onSelectRoot(clean);
    setOpen(false);
  };

  const handleToggleFavorite = (targetPath: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setFavorites(toggleFavoriteWorkspaceRoot(targetPath));
  };

  const handleRemoveRecent = (targetPath: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setRecents(removeRecentWorkspaceRoot(targetPath));
  };

  const triggerLabel = matchedManaged?.name || (rootPath ? basenameOfDir(rootPath) : t('gitStudio.picker.selectPlaceholder'));

  const renderIcon = (item: GitProjectPickerItem, size: 'row' | 'trigger') => {
    if (item.kind) {
      return <AppIconBadge icon={KIND_APP_ICON[item.kind] ?? 'code'} size={size === 'row' ? 'sm' : 'xs'} />;
    }
    const dim = size === 'row' ? 'h-7 w-7 rounded-lg' : 'h-5 w-5 rounded-md';
    return (
      <span
        className={`inline-flex shrink-0 items-center justify-center ${dim}`}
        style={{
          backgroundColor: 'var(--mo-bg-elevated)',
          color: 'var(--mo-fg-secondary)',
        }}
      >
        <FolderGit2 className={size === 'row' ? 'h-3.5 w-3.5' : 'h-3 w-3'} />
      </span>
    );
  };

  const renderSection = (label: string, items: GitProjectPickerItem[], startIdx: number) => {
    if (items.length === 0) return null;
    return (
      <div className="space-y-0.5">
        <div
          className="px-2.5 pb-0.5 pt-2 text-[10.5px] font-medium tracking-wide"
          style={{ color: 'var(--mo-fg-muted)' }}
        >
          {label}
        </div>
        {items.map((item, offset) => {
          const flatIndex = startIdx + offset;
          const isActive = normalizedActive === item.normalizedPath;
          const isHighlighted = highlightIdx === flatIndex;
          return (
            <div
              key={`${label}:${item.normalizedPath}`}
              data-picker-index={flatIndex}
              onMouseEnter={() => setHighlightIdx(flatIndex)}
              onClick={() => commitSelect(item.path)}
              role="option"
              aria-selected={isActive}
              className="group flex cursor-pointer items-center gap-2.5 rounded-lg px-2 py-1.5 transition-colors"
              style={{
                backgroundColor: isHighlighted
                  ? 'var(--mo-bg-elevated)'
                  : isActive
                    ? 'rgba(16, 185, 129, 0.08)'
                    : 'transparent',
              }}
            >
              {renderIcon(item, 'row')}
              <div className="min-w-0 flex-1">
                <div
                  className="truncate text-[12.5px] font-medium leading-tight"
                  style={{ color: 'var(--mo-fg-primary)' }}
                >
                  {item.name}
                </div>
                <div
                  className="mt-0.5 truncate font-mono text-[10.5px] leading-tight"
                  style={{ color: 'var(--mo-fg-muted)' }}
                  title={item.path}
                >
                  {item.subtitle}
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-0.5">
                <button
                  type="button"
                  onClick={(e) => handleToggleFavorite(item.path, e)}
                  className={`inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-md transition-opacity hover:bg-black/10 dark:hover:bg-white/10 ${
                    item.isPinned ? 'opacity-100 text-amber-500' : 'opacity-25 group-hover:opacity-80 hover:!opacity-100'
                  }`}
                  style={item.isPinned ? undefined : { color: 'var(--mo-fg-muted)' }}
                  title={item.isPinned ? t('gitStudio.picker.unpin') : t('gitStudio.picker.pin')}
                >
                  <Star className={`h-3 w-3 ${item.isPinned ? 'fill-amber-500' : ''}`} />
                </button>
                {item.isRecent && (
                  <button
                    type="button"
                    onClick={(e) => handleRemoveRecent(item.path, e)}
                    className="inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-md opacity-0 transition-opacity hover:bg-black/10 group-hover:opacity-75 hover:!opacity-100 dark:hover:bg-white/10"
                    style={{ color: 'var(--mo-fg-muted)' }}
                    title={t('gitStudio.picker.removeRecent')}
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
                {isActive && <Check className="ml-0.5 h-3.5 w-3.5 shrink-0 text-emerald-500" />}
              </div>
            </div>
          );
        })}
      </div>
    );
  };

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        data-testid="git-project-picker-trigger"
        onClick={() => setOpen((v) => !v)}
        className="mo-hover inline-flex h-8 max-w-[240px] shrink-0 cursor-pointer items-center gap-2 rounded-lg border pl-1.5 pr-2 text-xs transition-colors"
        style={{
          backgroundColor: open ? 'var(--mo-bg-elevated)' : 'var(--mo-bg-surface)',
          borderColor: open ? 'var(--mo-border-strong, var(--mo-border-default))' : 'var(--mo-border-default)',
          color: 'var(--mo-fg-primary)',
        }}
        title={rootPath || t('gitStudio.selectProject')}
        aria-haspopup="listbox"
        aria-expanded={open}
      >
        {matchedManaged ? (
          <AppIconBadge icon={KIND_APP_ICON[matchedManaged.kind] ?? 'code'} size="xs" />
        ) : (
          <span
            className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md"
            style={{
              backgroundColor: isGitRepo ? 'rgba(16, 185, 129, 0.14)' : 'var(--mo-bg-elevated)',
              color: isGitRepo ? '#10b981' : 'var(--mo-fg-muted)',
            }}
          >
            {isGitRepo ? <FolderGit2 className="h-3 w-3" /> : <Folder className="h-3 w-3" />}
          </span>
        )}
        <span className="min-w-0 truncate text-[12px] font-semibold leading-none">
          {triggerLabel}
        </span>
        <ChevronDown
          className={`h-3.5 w-3.5 shrink-0 opacity-60 transition-transform ${open ? 'rotate-180' : ''}`}
        />
      </button>

      {open &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={popoverRef}
            data-testid="git-project-picker-popover"
            role="listbox"
            className="fixed z-50 flex flex-col overflow-hidden rounded-xl border shadow-2xl"
            style={{
              top: `${coords.top}px`,
              left: `${coords.left}px`,
              width: `${coords.width}px`,
              maxHeight: 'min(560px, calc(100vh - 24px))',
              backgroundColor: 'var(--mo-bg-canvas)',
              borderColor: 'var(--mo-border-default)',
              boxShadow: '0 20px 50px rgba(0, 0, 0, 0.36)',
            }}
          >
            {/* Search bar */}
            <div className="shrink-0 p-2 pb-1.5">
              <div
                className="flex h-8 items-center gap-2 rounded-lg border px-2.5 transition-colors focus-within:border-emerald-500/60"
                style={{
                  backgroundColor: 'var(--mo-bg-surface)',
                  borderColor: 'var(--mo-border-default)',
                }}
              >
                <Search className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--mo-fg-muted)' }} />
                <input
                  ref={searchInputRef}
                  data-testid="git-project-picker-search"
                  value={query}
                  onChange={(e) => {
                    setQuery(e.target.value);
                    setHighlightIdx(0);
                  }}
                  onKeyDown={(e) => {
                    if (e.nativeEvent.isComposing) return;
                    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                      e.preventDefault();
                      const len = sections.flat.length;
                      if (len === 0) return;
                      const next =
                        e.key === 'ArrowDown'
                          ? (highlightIdx + 1) % len
                          : (highlightIdx - 1 + len) % len;
                      setHighlightIdx(next);
                      listScrollRef.current
                        ?.querySelector<HTMLElement>(`[data-picker-index="${next}"]`)
                        ?.scrollIntoView({ block: 'nearest' });
                    } else if (e.key === 'Enter' && sections.flat[highlightIdx]) {
                      e.preventDefault();
                      commitSelect(sections.flat[highlightIdx].path);
                    }
                  }}
                  placeholder={t('gitStudio.picker.searchPlaceholder')}
                  className="min-w-0 flex-1 bg-transparent text-xs outline-none"
                  style={{ color: 'var(--mo-fg-primary)' }}
                />
                {query && (
                  <button
                    type="button"
                    onClick={() => {
                      setQuery('');
                      setHighlightIdx(0);
                      searchInputRef.current?.focus();
                    }}
                    className="inline-flex h-4 w-4 shrink-0 cursor-pointer items-center justify-center rounded hover:opacity-80"
                    style={{ color: 'var(--mo-fg-muted)' }}
                    aria-label={t('gitStudio.common.cancel')}
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
              </div>
            </div>

            {/* Project list */}
            <div
              ref={listScrollRef}
              className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 pb-2"
              style={{ maxHeight: '396px' }}
            >
              {sections.flat.length === 0 ? (
                <div
                  className="px-3 py-6 text-center text-xs"
                  style={{ color: 'var(--mo-fg-muted)' }}
                >
                  {query.trim()
                    ? t('gitStudio.picker.noMatches')
                    : t('gitStudio.picker.empty')}
                </div>
              ) : (
                <>
                  {renderSection(t('gitStudio.picker.sectionPinned'), sections.pinned, 0)}
                  {renderSection(
                    t('gitStudio.picker.sectionProjects'),
                    sections.projects,
                    sections.pinned.length,
                  )}
                  {renderSection(
                    t('gitStudio.picker.sectionRecent'),
                    sections.recent,
                    sections.pinned.length + sections.projects.length,
                  )}
                </>
              )}
            </div>

            {/* Footer actions */}
            <div
              className="shrink-0 space-y-1 border-t p-2"
              style={{
                borderColor: 'var(--mo-border-default)',
                backgroundColor: 'var(--mo-bg-surface)',
              }}
            >
              <button
                type="button"
                data-testid="git-project-picker-browse"
                onClick={() => {
                  setOpen(false);
                  onOpenFolderDialog();
                }}
                className="mo-hover flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs font-medium transition-colors"
                style={{ color: 'var(--mo-fg-primary)' }}
              >
                <FolderPlus className="h-4 w-4 shrink-0" style={{ color: 'var(--mo-fg-secondary)' }} />
                <span>{t('gitStudio.picker.browseFolder')}</span>
              </button>

              {manualOpen ? (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    commitSelect(manualValue);
                  }}
                  className="flex items-center gap-1.5 px-1 pt-0.5"
                >
                  <input
                    ref={manualInputRef}
                    data-testid="git-project-picker-manual-input"
                    value={manualValue}
                    onChange={(e) => setManualValue(e.target.value)}
                    placeholder="/path/to/repo"
                    className="h-7 min-w-0 flex-1 rounded-md border bg-transparent px-2 font-mono text-[11px] outline-none"
                    style={{
                      borderColor: 'var(--mo-border-default)',
                      color: 'var(--mo-fg-primary)',
                    }}
                  />
                  <button
                    type="submit"
                    className="inline-flex h-7 cursor-pointer items-center justify-center rounded-md px-2 text-[11px] font-medium"
                    style={{ backgroundColor: 'var(--mo-send-bg)', color: 'var(--mo-send-fg)' }}
                    title={t('gitStudio.common.open')}
                  >
                    <CornerDownLeft className="h-3 w-3" />
                  </button>
                </form>
              ) : (
                <button
                  type="button"
                  data-testid="git-project-picker-manual-toggle"
                  onClick={() => setManualOpen(true)}
                  className="mo-hover flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-[11.5px] font-medium transition-colors"
                  style={{ color: 'var(--mo-fg-secondary)' }}
                >
                  <Terminal className="h-3.5 w-3.5 shrink-0" />
                  <span>{t('gitStudio.picker.manualPath')}</span>
                </button>
              )}
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
