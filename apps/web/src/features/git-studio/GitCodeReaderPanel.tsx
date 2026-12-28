import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  ChevronDown,
  ChevronRight,
  Copy,
  Edit3,
  Eye,
  FileCode2,
  Folder,
  FolderOpen,
  History,
  Loader2,
  MessageSquarePlus,
  Save,
  Search,
  UserCheck,
  X,
} from 'lucide-react';
import { useI18n } from '../../i18n';
import { copyTextToClipboard } from '../../lib/clipboard';
import {
  fetchCodeBlame,
  fetchCodeFile,
  fetchProjectDir,
  fetchProjectFileIndex,
  isAbortError,
  saveCodeFile,
  searchProjectCode,
  statusBadgeColor,
  type BlameLine,
  type CodeFileResponse,
  type DirEntryItem,
  type SearchMatchItem,
} from './gitStudioApi';
import { highlightCodeLine, inferLanguageFromPath } from './syntaxHighlight';
import { gpuTransformStyle, useVirtualRows } from './useVirtualRows';

interface OpenTab {
  path: string;
  data: CodeFileResponse | null;
  loading: boolean;
  error: string | null;
  dirty: boolean;
  draft: string;
  blame: BlameLine[] | null;
  blameLoading: boolean;
  blameError: string | null;
}

export interface GitCodeReaderPanelProps {
  rootPath: string;
  initialFilePath?: string | null;
  onOpenFileHistory: (path: string) => void;
  onJumpToCommit: (oid: string, filePath?: string) => void;
  onSendToChat?: (prompt: string) => void;
  onNotify: (msg: string, isError?: boolean) => void;
}

const CODE_ROW_HEIGHT = 20;

function formatShortDate(unixSec: number): string {
  if (!Number.isFinite(unixSec) || unixSec <= 0) return '';
  const d = new Date(unixSec * 1000);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const da = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${da}`;
}

function blameHeatColor(unixSec: number, minTs: number, maxTs: number): string {
  if (!Number.isFinite(unixSec) || unixSec <= 0) return '#f59e0b';
  if (maxTs <= minTs) return '#10b981';
  const ratio = Math.max(0, Math.min(1, (unixSec - minTs) / (maxTs - minTs)));
  if (ratio > 0.78) return '#10b981'; // very recent
  if (ratio > 0.45) return '#3b82f6'; // moderate
  if (ratio > 0.2) return '#8b5cf6'; // older
  return '#64748b'; // legacy
}

export function GitCodeReaderPanel({
  rootPath,
  initialFilePath,
  onOpenFileHistory,
  onJumpToCommit,
  onSendToChat,
  onNotify,
}: GitCodeReaderPanelProps) {
  const { t, locale } = useI18n();
  const isZh = locale.startsWith('zh');

  const [sidebarTab, setSidebarTab] = useState<'tree' | 'search'>('tree');
  // Zed-style lazy directory cache: relDir -> DirEntryItem[] ("" = repo root)
  const [dirCache, setDirCache] = useState<Map<string, DirEntryItem[]>>(() => new Map());
  const [loadingDirs, setLoadingDirs] = useState<Set<string>>(() => new Set());
  const [expandedDirs, setExpandedDirs] = useState<Set<string>>(() => new Set());
  const [treeFilter, setTreeFilter] = useState('');

  // Flat file index lazily loaded only when user filters or presses Cmd+P
  const [fileIndex, setFileIndex] = useState<string[] | null>(null);
  const [indexLoading, setIndexLoading] = useState(false);

  const [searchQuery, setSearchQuery] = useState('');
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [searchMatches, setSearchMatches] = useState<SearchMatchItem[]>([]);
  const [searchTruncated, setSearchTruncated] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [searching, setSearching] = useState(false);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const [quickOpenOpen, setQuickOpenOpen] = useState(false);
  const [quickOpenQuery, setQuickOpenQuery] = useState('');

  const [tabs, setTabs] = useState<OpenTab[]>([]);
  const [activePath, setActivePath] = useState<string | null>(null);
  // Default OFF for instant clean code opening (zero unexplained username column).
  const [showBlame, setShowBlame] = useState(false);
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [highlightLine, setHighlightLine] = useState<number | null>(null);
  const [selStart, setSelStart] = useState<number | null>(null);
  const [selEnd, setSelEnd] = useState<number | null>(null);
  const [selectedBlame, setSelectedBlame] = useState<{ line: BlameLine; top: number } | null>(null);

  const loadDirectory = useCallback(
    async (relDir: string, signal?: AbortSignal) => {
      if (!rootPath) return;
      setLoadingDirs((prev) => {
        const next = new Set(prev);
        next.add(relDir);
        return next;
      });
      try {
        const res = await fetchProjectDir(rootPath, relDir, signal);
        if (signal?.aborted) return;
        setDirCache((prev) => {
          const next = new Map(prev);
          next.set(relDir, res.entries);
          return next;
        });
      } catch (err) {
        if (!signal?.aborted && !isAbortError(err)) {
          onNotify(err instanceof Error ? err.message : String(err), true);
        }
      } finally {
        if (!signal?.aborted) {
          setLoadingDirs((prev) => {
            const next = new Set(prev);
            next.delete(relDir);
            return next;
          });
        }
      }
    },
    [rootPath, onNotify],
  );

  const ensureFileIndex = useCallback(async () => {
    if (!rootPath || fileIndex !== null || indexLoading) return;
    setIndexLoading(true);
    try {
      const res = await fetchProjectFileIndex(rootPath);
      setFileIndex(res.files);
    } catch (err) {
      if (!isAbortError(err)) {
        onNotify(err instanceof Error ? err.message : String(err), true);
      }
    } finally {
      setIndexLoading(false);
    }
  }, [rootPath, fileIndex, indexLoading, onNotify]);

  // Reset state and load root directory only on repo switch (<5ms).
  useEffect(() => {
    const ctrl = new AbortController();
    setTabs([]);
    setActivePath(null);
    setDirCache(new Map());
    setExpandedDirs(new Set());
    setLoadingDirs(new Set());
    setFileIndex(null);
    setSelectedBlame(null);
    setShowBlame(false);
    void loadDirectory('', ctrl.signal);
    return () => ctrl.abort();
  }, [loadDirectory]);

  // Trigger flat index lazily when user filters filenames or opens Cmd+P.
  useEffect(() => {
    if ((treeFilter.trim().length > 0 || quickOpenOpen) && fileIndex === null) {
      void ensureFileIndex();
    }
  }, [treeFilter, quickOpenOpen, fileIndex, ensureFileIndex]);

  const loadBlameForTab = useCallback(
    async (path: string) => {
      if (!rootPath) return;
      setTabs((prev) =>
        prev.map((tb) =>
          tb.path === path ? { ...tb, blameLoading: true, blameError: null } : tb,
        ),
      );
      try {
        const res = await fetchCodeBlame(rootPath, path);
        setTabs((prev) =>
          prev.map((tb) =>
            tb.path === path
              ? {
                  ...tb,
                  blame: res.blame,
                  blameLoading: false,
                  blameError: res.blameError ?? null,
                }
              : tb,
          ),
        );
      } catch (err) {
        if (!isAbortError(err)) {
          const msg = err instanceof Error ? err.message : String(err);
          setTabs((prev) =>
            prev.map((tb) =>
              tb.path === path ? { ...tb, blameLoading: false, blameError: msg } : tb,
            ),
          );
        }
      }
    },
    [rootPath],
  );

  const openFile = useCallback(
    async (path: string, targetLine?: number) => {
      setActivePath(path);
      setEditing(false);
      setSelectedBlame(null);
      setSelStart(null);
      setSelEnd(null);
      setHighlightLine(targetLine ?? null);

      setTabs((prev) => {
        const exists = prev.find((tb) => tb.path === path);
        if (exists) return prev;
        return [
          ...prev,
          {
            path,
            data: null,
            loading: true,
            error: null,
            dirty: false,
            draft: '',
            blame: null,
            blameLoading: false,
            blameError: null,
          },
        ];
      });

      try {
        // Always fetch code WITHOUT blame first for <5ms instant opening!
        const data = await fetchCodeFile(rootPath, path, false);
        setTabs((prev) =>
          prev.map((tb) =>
            tb.path === path
              ? {
                  ...tb,
                  data,
                  loading: false,
                  error: null,
                  draft: tb.dirty ? tb.draft : data.content,
                }
              : tb,
          ),
        );
        if (showBlame && !data.binary) {
          void loadBlameForTab(path);
        }
      } catch (err) {
        if (!isAbortError(err)) {
          const msg = err instanceof Error ? err.message : String(err);
          setTabs((prev) =>
            prev.map((tb) => (tb.path === path ? { ...tb, loading: false, error: msg } : tb)),
          );
        }
      }
    },
    [rootPath, showBlame, loadBlameForTab],
  );

  useEffect(() => {
    if (initialFilePath) {
      void openFile(initialFilePath);
    }
  }, [initialFilePath, openFile]);

  const activeTab = useMemo(
    () => tabs.find((tb) => tb.path === activePath) ?? null,
    [tabs, activePath],
  );

  const toggleBlame = () => {
    const next = !showBlame;
    setShowBlame(next);
    setSelectedBlame(null);
    if (next && activeTab?.data && !activeTab.data.binary && activeTab.blame === null && !activeTab.blameLoading) {
      void loadBlameForTab(activeTab.path);
    }
  };

  const handleSave = useCallback(async () => {
    if (!activeTab || !activeTab.data || activeTab.data.readonly || saving) return;
    setSaving(true);
    try {
      await saveCodeFile(rootPath, activeTab.path, activeTab.draft);
      setTabs((prev) =>
        prev.map((tb) =>
          tb.path === activeTab.path
            ? {
                ...tb,
                dirty: false,
                blame: null,
                data: tb.data ? { ...tb.data, content: tb.draft } : null,
              }
            : tb,
        ),
      );
      onNotify(t('gitStudio.reader.saved', { path: activeTab.path }));
      if (showBlame) {
        void loadBlameForTab(activeTab.path);
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), true);
    } finally {
      setSaving(false);
    }
  }, [activeTab, rootPath, saving, onNotify, t, showBlame, loadBlameForTab]);

  // Keyboard shortcuts: Cmd+P quick open, Cmd+Shift+F search, Cmd+S save, Escape closes popover
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && selectedBlame) {
        setSelectedBlame(null);
        return;
      }
      if (!(e.metaKey || e.ctrlKey)) return;
      const key = e.key.toLowerCase();
      if (key === 'p' && !e.shiftKey) {
        e.preventDefault();
        setQuickOpenOpen(true);
        setQuickOpenQuery('');
      } else if (key === 'f' && e.shiftKey) {
        e.preventDefault();
        setSidebarTab('search');
        window.setTimeout(() => searchInputRef.current?.focus(), 40);
      } else if (key === 's' && editing && activeTab?.dirty) {
        e.preventDefault();
        void handleSave();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [editing, activeTab, handleSave, selectedBlame]);

  const closeTab = (path: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setTabs((prev) => {
      const idx = prev.findIndex((tb) => tb.path === path);
      const next = prev.filter((tb) => tb.path !== path);
      if (activePath === path) {
        const fallback = next[Math.min(idx, next.length - 1)]?.path ?? null;
        setActivePath(fallback);
        setSelectedBlame(null);
      }
      return next;
    });
  };

  const runSearch = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const q = searchQuery.trim();
    if (!q || !rootPath) return;
    setSearching(true);
    setSearchError(null);
    try {
      const res = await searchProjectCode(rootPath, q, caseSensitive, 150);
      setSearchMatches(res.matches);
      setSearchTruncated(res.truncated);
    } catch (err) {
      if (!isAbortError(err)) {
        const msg = err instanceof Error ? err.message : String(err);
        setSearchError(msg);
        setSearchMatches([]);
        onNotify(msg, true);
      }
    } finally {
      setSearching(false);
    }
  };

  const filteredIndexPaths = useMemo(() => {
    const q = treeFilter.trim().toLowerCase();
    if (!q || !fileIndex) return [];
    return fileIndex.filter((p) => p.toLowerCase().includes(q)).slice(0, 120);
  }, [treeFilter, fileIndex]);

  const quickOpenResults = useMemo(() => {
    const list = fileIndex ?? [];
    const q = quickOpenQuery.trim().toLowerCase();
    if (!q) return list.slice(0, 50);
    return list.filter((p) => p.toLowerCase().includes(q)).slice(0, 50);
  }, [fileIndex, quickOpenQuery]);

  const rawLines = useMemo(
    () => (activeTab?.data && !activeTab.data.binary ? activeTab.data.content.split('\n') : []),
    [activeTab?.data],
  );
  const codeLang = activeTab?.data?.language || inferLanguageFromPath(activeTab?.path);

  const codeVirtual = useVirtualRows(rawLines.length, CODE_ROW_HEIGHT, 24);
  const visibleLines = useMemo(
    () => rawLines.slice(codeVirtual.startIndex, codeVirtual.endIndex),
    [rawLines, codeVirtual.startIndex, codeVirtual.endIndex],
  );

  // Scroll to target line when jumping from search results.
  useEffect(() => {
    if (highlightLine && rawLines.length > 0 && !editing) {
      codeVirtual.scrollToIndex(highlightLine - 1, 'center');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [highlightLine, activeTab?.path, rawLines.length, editing]);

  const blameByLine = useMemo(() => {
    const map = new Map<number, BlameLine>();
    for (const b of activeTab?.blame ?? []) {
      map.set(b.line, b);
    }
    return map;
  }, [activeTab?.blame]);

  const blameRange = useMemo(() => {
    let min = Infinity;
    let max = 0;
    for (const b of activeTab?.blame ?? []) {
      if (b.authorTime > 0) {
        if (b.authorTime < min) min = b.authorTime;
        if (b.authorTime > max) max = b.authorTime;
      }
    }
    return { min: Number.isFinite(min) ? min : 0, max };
  }, [activeTab?.blame]);

  const hasBlameData = showBlame && Boolean(activeTab?.blame && activeTab.blame.length > 0);

  const handleLineClick = (lineNo: number, shiftKey: boolean) => {
    if (shiftKey && selStart !== null) {
      setSelEnd(lineNo);
    } else {
      setSelStart(lineNo);
      setSelEnd(lineNo);
    }
  };

  const normalizedRange = useMemo(() => {
    if (selStart === null) return null;
    const end = selEnd ?? selStart;
    return { start: Math.min(selStart, end), end: Math.max(selStart, end) };
  }, [selStart, selEnd]);

  const handleSendSelectionToChat = () => {
    if (!onSendToChat || !activeTab?.data) return;
    const start = normalizedRange ? normalizedRange.start : 1;
    const end = normalizedRange ? normalizedRange.end : Math.min(rawLines.length, 60);
    const snippet = rawLines.slice(start - 1, end).join('\n');
    const langTag = codeLang ?? '';
    const prompt = isZh
      ? `请帮我分析文件 \`${activeTab.path}\`（第 ${start}-${end} 行）：\n\n\`\`\`${langTag}\n${snippet}\n\`\`\``
      : `Please review \`${activeTab.path}\` (lines ${start}-${end}):\n\n\`\`\`${langTag}\n${snippet}\n\`\`\``;
    onSendToChat(prompt);
  };

  const toggleDir = (item: DirEntryItem) => {
    const key = item.compactPath || item.path;
    const willOpen = !expandedDirs.has(key);
    setExpandedDirs((prev) => {
      const next = new Set(prev);
      if (willOpen) next.add(key);
      else next.delete(key);
      return next;
    });
    if (willOpen && !dirCache.has(key)) {
      void loadDirectory(key);
    }
  };

  const renderDirEntries = (relDir: string, depth = 0) => {
    const entries = dirCache.get(relDir);
    if (!entries) {
      if (loadingDirs.has(relDir)) {
        return (
          <div
            className="flex items-center gap-1.5 py-1 text-[11px]"
            style={{ paddingLeft: `${12 + depth * 12}px`, color: 'var(--mo-fg-muted)' }}
          >
            <Loader2 className="h-3 w-3 animate-spin" />
            <span>{t('gitStudio.common.loading')}</span>
          </div>
        );
      }
      return null;
    }

    return entries.map((entry) => {
      const dirKey = entry.compactPath || entry.path;
      const isExpanded = entry.isDir && expandedDirs.has(dirKey);
      const isActive = !entry.isDir && activePath === entry.path;
      const stColor = !entry.ignored && entry.gitStatus ? statusBadgeColor(entry.gitStatus) : undefined;
      return (
        <div key={entry.path}>
          <button
            type="button"
            onClick={() => (entry.isDir ? toggleDir(entry) : void openFile(entry.path))}
            className="mo-hover flex w-full cursor-pointer items-center gap-1 py-[3px] pr-2 text-left text-[11.5px]"
            style={{
              paddingLeft: `${8 + depth * 12}px`,
              backgroundColor: isActive ? 'var(--mo-bg-elevated)' : 'transparent',
              color: entry.ignored
                ? 'var(--mo-fg-muted)'
                : stColor ?? (isActive ? 'var(--mo-fg-primary)' : 'var(--mo-fg-secondary)'),
              opacity: entry.ignored ? 0.58 : 1,
            }}
            title={entry.compactPath || entry.path}
          >
            {entry.isDir ? (
              <>
                {isExpanded ? (
                  <ChevronDown className="h-3 w-3 shrink-0 opacity-65" />
                ) : (
                  <ChevronRight className="h-3 w-3 shrink-0 opacity-65" />
                )}
                {isExpanded ? (
                  <FolderOpen className="h-3.5 w-3.5 shrink-0 opacity-80" />
                ) : (
                  <Folder className="h-3.5 w-3.5 shrink-0 opacity-80" />
                )}
              </>
            ) : (
              <>
                <span className="w-3 shrink-0" />
                <FileCode2 className="h-3.5 w-3.5 shrink-0 opacity-70" />
              </>
            )}
            <span className="min-w-0 flex-1 truncate">
              {entry.compactLabel || entry.name}
            </span>
            {!entry.ignored && entry.gitStatus && (
              <span className="shrink-0 font-mono text-[9.5px] font-bold" style={{ color: stColor }}>
                {entry.isDir ? '•' : entry.gitStatus}
              </span>
            )}
          </button>
          {entry.isDir && isExpanded && (
            <div>{renderDirEntries(dirKey, depth + 1)}</div>
          )}
        </div>
      );
    });
  };

  return (
    <div className="relative flex h-full min-h-0 flex-1 overflow-hidden" data-testid="git-code-reader">
      {/* Left Sidebar: Zed-style Lazy Tree / Search */}
      <aside
        className="flex w-[260px] shrink-0 flex-col border-r"
        style={{
          borderColor: 'var(--mo-border-default)',
          backgroundColor: 'var(--mo-bg-surface)',
        }}
      >
        <div
          className="flex shrink-0 items-center border-b"
          style={{ borderColor: 'var(--mo-border-default)' }}
        >
          <button
            type="button"
            onClick={() => setSidebarTab('tree')}
            className="flex-1 cursor-pointer border-b-2 py-2 text-[11px] font-semibold"
            style={{
              borderColor: sidebarTab === 'tree' ? 'var(--mo-fg-primary)' : 'transparent',
              color: sidebarTab === 'tree' ? 'var(--mo-fg-primary)' : 'var(--mo-fg-muted)',
            }}
          >
            {t('gitStudio.reader.treeTab')}
          </button>
          <button
            type="button"
            data-testid="reader-search-tab-btn"
            onClick={() => setSidebarTab('search')}
            className="flex-1 cursor-pointer border-b-2 py-2 text-[11px] font-semibold"
            style={{
              borderColor: sidebarTab === 'search' ? 'var(--mo-fg-primary)' : 'transparent',
              color: sidebarTab === 'search' ? 'var(--mo-fg-primary)' : 'var(--mo-fg-muted)',
            }}
          >
            {t('gitStudio.reader.searchTab')}
          </button>
        </div>

        {sidebarTab === 'tree' ? (
          <>
            <div className="shrink-0 p-2">
              <div className="relative flex items-center">
                <Search className="pointer-events-none absolute left-2 h-3 w-3" style={{ color: 'var(--mo-fg-muted)' }} />
                <input
                  value={treeFilter}
                  onChange={(e) => setTreeFilter(e.target.value)}
                  placeholder={t('gitStudio.reader.filterPlaceholder')}
                  className="h-7 w-full rounded-md border bg-transparent pl-7 pr-6 text-[11px] outline-none"
                  style={{ borderColor: 'var(--mo-border-default)' }}
                />
                {treeFilter && (
                  <button
                    type="button"
                    onClick={() => setTreeFilter('')}
                    className="absolute right-1.5 cursor-pointer opacity-60 hover:opacity-100"
                    style={{ color: 'var(--mo-fg-muted)' }}
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
              </div>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto pb-2">
              {treeFilter.trim() ? (
                indexLoading ? (
                  <div className="flex items-center gap-1.5 p-4 text-xs" style={{ color: 'var(--mo-fg-muted)' }}>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    <span>{t('gitStudio.common.loading')}</span>
                  </div>
                ) : filteredIndexPaths.length === 0 ? (
                  <div className="p-4 text-center text-[11px]" style={{ color: 'var(--mo-fg-muted)' }}>
                    {t('gitStudio.reader.noMatches')}
                  </div>
                ) : (
                  <div className="space-y-0.5 px-1">
                    {filteredIndexPaths.map((p) => {
                      const slash = p.lastIndexOf('/');
                      const name = slash >= 0 ? p.slice(slash + 1) : p;
                      const dir = slash >= 0 ? p.slice(0, slash) : '';
                      return (
                        <button
                          key={p}
                          type="button"
                          onClick={() => void openFile(p)}
                          className="mo-hover flex w-full cursor-pointer items-center gap-1.5 rounded px-2 py-1 text-left"
                          style={{
                            backgroundColor: activePath === p ? 'var(--mo-bg-elevated)' : 'transparent',
                          }}
                        >
                          <FileCode2 className="h-3.5 w-3.5 shrink-0 opacity-70" />
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-[11.5px]" style={{ color: 'var(--mo-fg-primary)' }}>
                              {name}
                            </div>
                            {dir && (
                              <div className="truncate font-mono text-[9.5px]" style={{ color: 'var(--mo-fg-muted)' }}>
                                {dir}
                              </div>
                            )}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )
              ) : (
                renderDirEntries('')
              )}
            </div>
          </>
        ) : (
          <>
            <form onSubmit={runSearch} className="shrink-0 space-y-1.5 border-b p-2" style={{ borderColor: 'var(--mo-border-default)' }}>
              <div className="relative flex items-center">
                <Search className="pointer-events-none absolute left-2 h-3 w-3" style={{ color: 'var(--mo-fg-muted)' }} />
                <input
                  ref={searchInputRef}
                  data-testid="reader-search-input"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={t('gitStudio.reader.searchPlaceholder')}
                  className="h-7 w-full rounded-md border bg-transparent pl-7 pr-2 text-[11px] outline-none"
                  style={{ borderColor: 'var(--mo-border-default)' }}
                />
              </div>
              <div className="flex items-center justify-between text-[10.5px]">
                <label className="flex cursor-pointer items-center gap-1" style={{ color: 'var(--mo-fg-muted)' }}>
                  <input
                    type="checkbox"
                    checked={caseSensitive}
                    onChange={(e) => setCaseSensitive(e.target.checked)}
                    className="h-3 w-3"
                  />
                  <span>{t('gitStudio.reader.caseSensitive')}</span>
                </label>
                <button
                  type="submit"
                  className="cursor-pointer rounded px-2 py-0.5 font-medium"
                  style={{ backgroundColor: 'var(--mo-send-bg)', color: 'var(--mo-send-fg)' }}
                >
                  {searching ? '...' : t('gitStudio.reader.searchTab')}
                </button>
              </div>
            </form>
            <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
              {searchError ? (
                <div className="p-3 text-center text-[11px] text-red-500">
                  {searchError}
                </div>
              ) : searchMatches.length === 0 ? (
                <div className="p-4 text-center text-[11px]" style={{ color: 'var(--mo-fg-muted)' }}>
                  {t('gitStudio.reader.noMatches')}
                </div>
              ) : (
                <div className="space-y-1">
                  {searchMatches.map((m, idx) => (
                    <button
                      key={`${m.path}:${m.line}:${idx}`}
                      type="button"
                      onClick={() => void openFile(m.path, m.line)}
                      className="mo-hover block w-full cursor-pointer rounded px-2 py-1 text-left"
                    >
                      <div className="flex items-center justify-between gap-1 font-mono text-[10.5px]">
                        <span className="truncate font-medium" style={{ color: 'var(--mo-fg-primary)' }}>
                          {m.path}
                        </span>
                        <span className="shrink-0" style={{ color: 'var(--mo-fg-muted)' }}>
                          :{m.line}
                        </span>
                      </div>
                      <div className="truncate font-mono text-[10px]" style={{ color: 'var(--mo-fg-muted)' }}>
                        {m.preview}
                      </div>
                    </button>
                  ))}
                  {searchTruncated && (
                    <div className="px-2 py-1 text-center text-[10px]" style={{ color: 'var(--mo-fg-muted)' }}>
                      ...
                    </div>
                  )}
                </div>
              )}
            </div>
          </>
        )}
      </aside>

      {/* Right: Multi-tab GPU-Virtualized Code Reader with On-Demand Blame */}
      <div
        data-testid="code-reader-pane"
        className="relative flex min-w-0 flex-1 flex-col overflow-hidden"
      >
        {tabs.length > 0 && (
          <div
            className="flex shrink-0 items-center overflow-x-auto border-b"
            style={{
              borderColor: 'var(--mo-border-default)',
              backgroundColor: 'var(--mo-bg-surface)',
            }}
          >
            {tabs.map((tb) => {
              const active = tb.path === activePath;
              const name = tb.path.split('/').pop() ?? tb.path;
              return (
                <button
                  key={tb.path}
                  type="button"
                  onClick={() => {
                    setActivePath(tb.path);
                    setEditing(false);
                    setSelectedBlame(null);
                  }}
                  className="group flex shrink-0 cursor-pointer items-center gap-1.5 border-r border-b-2 px-3 py-1.5 text-[11.5px]"
                  style={{
                    borderRightColor: 'var(--mo-border-default)',
                    borderBottomColor: active ? 'var(--mo-fg-primary)' : 'transparent',
                    backgroundColor: active ? 'var(--mo-bg-canvas)' : 'transparent',
                    color: active ? 'var(--mo-fg-primary)' : 'var(--mo-fg-muted)',
                  }}
                  title={tb.path}
                >
                  <FileCode2 className="h-3 w-3 shrink-0 opacity-75" />
                  <span className="max-w-[160px] truncate">{name}</span>
                  {tb.dirty && <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />}
                  <span
                    role="button"
                    tabIndex={0}
                    onClick={(e) => closeTab(tb.path, e)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') closeTab(tb.path, e as unknown as React.MouseEvent);
                    }}
                    className="ml-0.5 rounded p-0.5 opacity-60 hover:bg-black/10 hover:opacity-100"
                  >
                    <X className="h-3 w-3" />
                  </span>
                </button>
              );
            })}
          </div>
        )}

        {/* Active File Action Bar */}
        {activeTab && (
          <div
            className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b px-3 py-1.5 text-[11px]"
            style={{
              borderColor: 'var(--mo-border-default)',
              backgroundColor: 'var(--mo-bg-canvas)',
            }}
          >
            <div className="flex min-w-0 items-center gap-2">
              <span className="truncate font-mono" style={{ color: 'var(--mo-fg-secondary)' }}>
                {activeTab.path}
              </span>
              {activeTab.data?.gitStatus && (
                <span
                  className="rounded px-1.5 py-0 font-mono text-[10px] font-bold"
                  style={{
                    color: statusBadgeColor(activeTab.data.gitStatus),
                    backgroundColor: `${statusBadgeColor(activeTab.data.gitStatus)}1f`,
                  }}
                >
                  {activeTab.data.gitStatus}
                </span>
              )}
              {normalizedRange && (
                <span className="rounded bg-blue-500/12 px-1.5 py-0 text-[10px] text-blue-600 dark:text-blue-400">
                  {t('gitStudio.reader.linesSelected', {
                    start: normalizedRange.start,
                    end: normalizedRange.end,
                  })}
                </span>
              )}
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                data-testid="reader-toggle-blame-btn"
                onClick={toggleBlame}
                className="mo-hover inline-flex h-6 cursor-pointer items-center gap-1 rounded border px-2 font-medium"
                style={{
                  borderColor: showBlame ? 'rgba(16, 185, 129, 0.45)' : 'var(--mo-border-default)',
                  backgroundColor: showBlame ? 'rgba(16, 185, 129, 0.12)' : 'transparent',
                  color: showBlame ? '#059669' : 'var(--mo-fg-secondary)',
                }}
                title={t('gitStudio.reader.blameTooltip')}
              >
                {activeTab.blameLoading ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <UserCheck className="h-3 w-3" />
                )}
                <span>{t('gitStudio.reader.blameLabel')}</span>
              </button>
              <button
                type="button"
                onClick={() => onOpenFileHistory(activeTab.path)}
                className="mo-hover inline-flex h-6 cursor-pointer items-center gap-1 rounded border px-2 font-medium"
                style={{ borderColor: 'var(--mo-border-default)', color: 'var(--mo-fg-secondary)' }}
              >
                <History className="h-3 w-3" />
                <span>{t('gitStudio.reader.history')}</span>
              </button>
              {onSendToChat && activeTab.data && !activeTab.data.binary && (
                <button
                  type="button"
                  onClick={handleSendSelectionToChat}
                  className="mo-hover inline-flex h-6 cursor-pointer items-center gap-1 rounded border px-2 font-medium"
                  style={{ borderColor: 'var(--mo-border-default)', color: 'var(--mo-fg-secondary)' }}
                >
                  <MessageSquarePlus className="h-3 w-3" />
                  <span>{t('gitStudio.reader.sendToChat')}</span>
                </button>
              )}
              {activeTab.data && !activeTab.data.readonly && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setEditing((v) => !v);
                      setSelectedBlame(null);
                    }}
                    className="mo-hover inline-flex h-6 cursor-pointer items-center gap-1 rounded border px-2 font-medium"
                    style={{ borderColor: 'var(--mo-border-default)', color: 'var(--mo-fg-secondary)' }}
                  >
                    {editing ? <Eye className="h-3 w-3" /> : <Edit3 className="h-3 w-3" />}
                    <span>{editing ? t('gitStudio.reader.view') : t('gitStudio.reader.edit')}</span>
                  </button>
                  {editing && activeTab.dirty && (
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => void handleSave()}
                      className="inline-flex h-6 cursor-pointer items-center gap-1 rounded px-2 font-semibold"
                      style={{ backgroundColor: 'var(--mo-send-bg)', color: 'var(--mo-send-fg)' }}
                    >
                      <Save className="h-3 w-3" />
                      <span>{t('gitStudio.reader.save')}</span>
                    </button>
                  )}
                </>
              )}
            </div>
          </div>
        )}

        {/* Explicit Self-Explanatory Blame Header Strip */}
        {activeTab && showBlame && !editing && !activeTab.data?.binary && (
          <div
            className="flex shrink-0 items-center justify-between gap-2 border-b px-3 py-1 text-[10.5px]"
            style={{
              borderColor: 'var(--mo-border-default)',
              backgroundColor: 'rgba(16, 185, 129, 0.06)',
              color: 'var(--mo-fg-secondary)',
            }}
          >
            <span className="truncate">
              {activeTab.blameLoading
                ? t('gitStudio.reader.blameLoading')
                : activeTab.blameError
                  ? activeTab.blameError
                  : t('gitStudio.reader.blameBanner')}
            </span>
            <button
              type="button"
              onClick={() => {
                setShowBlame(false);
                setSelectedBlame(null);
              }}
              className="mo-hover inline-flex h-4 w-4 shrink-0 cursor-pointer items-center justify-center rounded"
              title={t('gitStudio.common.cancel')}
            >
              <X className="h-3 w-3" />
            </button>
          </div>
        )}

        {/* Code Surface (GPU-virtualized) */}
        <div
          ref={codeVirtual.containerRef}
          onScroll={() => {
            codeVirtual.onScroll();
            if (selectedBlame) setSelectedBlame(null);
          }}
          className="min-h-0 flex-1 overflow-auto font-mono text-[12px]"
        >
          {!activeTab ? (
            <div className="flex h-full flex-col items-center justify-center gap-2 p-8 text-xs" style={{ color: 'var(--mo-fg-muted)' }}>
              <FileCode2 className="h-8 w-8 opacity-35" />
              <span>{t('gitStudio.reader.selectFileHint')}</span>
            </div>
          ) : activeTab.loading ? (
            <div className="flex h-full items-center justify-center gap-2 text-xs" style={{ color: 'var(--mo-fg-muted)' }}>
              <Loader2 className="h-4 w-4 animate-spin" />
              <span>{t('gitStudio.common.loading')}</span>
            </div>
          ) : activeTab.error ? (
            <div className="flex h-full items-center justify-center text-xs text-red-500">
              {activeTab.error}
            </div>
          ) : activeTab.data?.binary ? (
            <div className="flex h-full items-center justify-center text-xs" style={{ color: 'var(--mo-fg-muted)' }}>
              {t('gitStudio.reader.binaryFile')}
            </div>
          ) : editing ? (
            <textarea
              value={activeTab.draft}
              onChange={(e) => {
                const next = e.target.value;
                setTabs((prev) =>
                  prev.map((tb) =>
                    tb.path === activeTab.path
                      ? { ...tb, draft: next, dirty: next !== (tb.data?.content ?? '') }
                      : tb,
                  ),
                );
              }}
              className="h-full w-full resize-none bg-transparent p-4 font-mono text-[12px] leading-[1.6] outline-none"
              style={{ color: 'var(--mo-fg-primary)' }}
              spellCheck={false}
            />
          ) : (
            <div className="min-w-fit">
              {activeTab.data?.truncated && (
                <div className="bg-amber-500/10 px-3 py-1 text-[11px] text-amber-700 dark:text-amber-300">
                  {t('gitStudio.reader.truncated')}
                </div>
              )}
              <div className="relative" style={{ height: `${codeVirtual.totalHeight}px` }}>
                <div className="absolute inset-x-0 top-0" style={gpuTransformStyle(codeVirtual.offsetY)}>
                  {visibleLines.map((rawLine, idx) => {
                    const ln = codeVirtual.startIndex + idx + 1;
                    const blame = hasBlameData ? blameByLine.get(ln) : undefined;
                    const prevBlame = hasBlameData && ln > 1 ? blameByLine.get(ln - 1) : undefined;
                    const sameAsPrev = Boolean(blame && prevBlame && blame.oid === prevBlame.oid);
                    const isHighlighted = highlightLine === ln;
                    const inSelection =
                      normalizedRange !== null && ln >= normalizedRange.start && ln <= normalizedRange.end;
                    const html = highlightCodeLine(rawLine, codeLang);
                    const barColor = blame
                      ? blame.isUncommitted
                        ? '#f59e0b'
                        : blameHeatColor(blame.authorTime, blameRange.min, blameRange.max)
                      : 'transparent';
                    return (
                      <div
                        key={ln}
                        className="flex items-center"
                        style={{
                          height: `${CODE_ROW_HEIGHT}px`,
                          lineHeight: `${CODE_ROW_HEIGHT}px`,
                          backgroundColor: isHighlighted
                            ? 'rgba(245, 158, 11, 0.16)'
                            : inSelection
                              ? 'rgba(59, 130, 246, 0.12)'
                              : 'transparent',
                        }}
                      >
                        {hasBlameData && (
                          <div
                            className="relative flex h-full w-[264px] shrink-0 select-none items-center border-r pr-2 text-[10px]"
                            style={{
                              borderColor: 'var(--mo-border-default)',
                              color: blame?.isUncommitted ? '#d97706' : 'var(--mo-fg-muted)',
                            }}
                          >
                            <span
                              className="h-full w-[2.5px] shrink-0"
                              style={{ backgroundColor: barColor, opacity: sameAsPrev ? 0.35 : 0.85 }}
                            />
                            {blame && (!sameAsPrev || idx === 0) ? (
                              blame.isUncommitted ? (
                                <span className="truncate pl-2 italic">{t('gitStudio.reader.uncommitted')}</span>
                              ) : (
                                <button
                                  type="button"
                                  data-testid={`blame-jump-${ln}`}
                                  onClick={(e) => {
                                    const btnRect = e.currentTarget.getBoundingClientRect();
                                    const pane = e.currentTarget.closest('[data-testid="code-reader-pane"]');
                                    const paneRect = pane ? pane.getBoundingClientRect() : null;
                                    const paneTop = paneRect ? paneRect.top : 0;
                                    const maxTop = paneRect ? Math.max(48, paneRect.height - 165) : 400;
                                    const relTop = Math.min(maxTop, Math.max(48, btnRect.bottom - paneTop + 4));
                                    setSelectedBlame({ line: blame, top: relTop });
                                  }}
                                  className="mo-hover flex h-full min-w-0 flex-1 cursor-pointer items-center gap-1.5 pl-2 text-left"
                                  title={`${blame.shortOid} · ${blame.author} · ${formatShortDate(blame.authorTime)}\n${blame.summary}`}
                                >
                                  <span className="max-w-[68px] shrink-0 truncate font-medium" style={{ color: 'var(--mo-fg-secondary)' }}>
                                    {blame.author}
                                  </span>
                                  <span className="shrink-0 opacity-75">
                                    {formatShortDate(blame.authorTime)}
                                  </span>
                                  <span className="min-w-0 flex-1 truncate opacity-70">
                                    · {blame.summary}
                                  </span>
                                </button>
                              )
                            ) : (
                              <span className="block pl-2 opacity-20">&nbsp;</span>
                            )}
                          </div>
                        )}
                        <span
                          onClick={(e) => handleLineClick(ln, e.shiftKey)}
                          className="w-12 shrink-0 cursor-pointer select-none border-r px-2 text-right text-[10.5px]"
                          style={{
                            borderColor: 'var(--mo-border-default)',
                            color: inSelection ? '#2563eb' : 'var(--mo-fg-muted)',
                          }}
                        >
                          {ln}
                        </span>
                        <span
                          className="px-3 whitespace-pre"
                          style={{ color: 'var(--mo-fg-primary)' }}
                          dangerouslySetInnerHTML={{ __html: html || ' ' }}
                        />
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Instant Blame Commit Popover Card (anchored inside code pane, never overlaps file tree!) */}
        {selectedBlame && activeTab && (
          <div
            data-testid="blame-commit-popover"
            className="absolute left-3 z-40 w-[340px] max-w-[calc(100%-24px)] space-y-2.5 rounded-xl border p-3.5 shadow-2xl"
            style={{
              top: `${Math.max(48, selectedBlame.top)}px`,
              backgroundColor: 'var(--mo-bg-canvas)',
              borderColor: 'var(--mo-border-default)',
              boxShadow: '0 18px 42px rgba(0,0,0,0.28)',
            }}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 font-mono text-[10.5px]" style={{ color: 'var(--mo-fg-muted)' }}>
                  <span className="rounded px-1.5 py-0.5 font-semibold" style={{ backgroundColor: 'var(--mo-bg-elevated)', color: 'var(--mo-fg-primary)' }}>
                    {selectedBlame.line.shortOid}
                  </span>
                  <span>{selectedBlame.line.author}</span>
                  <span>·</span>
                  <span>{formatShortDate(selectedBlame.line.authorTime)}</span>
                </div>
                <div className="mt-1.5 text-xs font-medium leading-snug" style={{ color: 'var(--mo-fg-primary)' }}>
                  {selectedBlame.line.summary}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedBlame(null)}
                className="mo-hover inline-flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center rounded"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
              <button
                type="button"
                data-testid="blame-popover-view-diff"
                onClick={() => {
                  const oid = selectedBlame.line.oid;
                  const path = activeTab.path;
                  setSelectedBlame(null);
                  onJumpToCommit(oid, path);
                }}
                className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-md px-2.5 text-[11px] font-semibold"
                style={{ backgroundColor: 'var(--mo-send-bg)', color: 'var(--mo-send-fg)' }}
              >
                <span>{t('gitStudio.reader.viewFileDiffInLog')}</span>
                <ArrowRight className="h-3 w-3" />
              </button>
              <button
                type="button"
                onClick={async () => {
                  await copyTextToClipboard(selectedBlame.line.oid);
                  onNotify(t('gitStudio.log.copiedOid', { oid: selectedBlame.line.shortOid }));
                }}
                className="mo-hover inline-flex h-7 cursor-pointer items-center gap-1 rounded-md border px-2 text-[11px]"
                style={{ borderColor: 'var(--mo-border-default)', color: 'var(--mo-fg-secondary)' }}
              >
                <Copy className="h-3 w-3" />
                <span>{t('gitStudio.log.copyOid')}</span>
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Cmd+P Quick Open Overlay */}
      {quickOpenOpen && (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center bg-black/35 pt-20"
          onClick={() => setQuickOpenOpen(false)}
        >
          <div
            className="w-full max-w-lg overflow-hidden rounded-xl border shadow-2xl"
            style={{
              backgroundColor: 'var(--mo-bg-canvas)',
              borderColor: 'var(--mo-border-default)',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-2 border-b px-3 py-2" style={{ borderColor: 'var(--mo-border-default)' }}>
              <Search className="h-4 w-4 shrink-0" style={{ color: 'var(--mo-fg-muted)' }} />
              <input
                value={quickOpenQuery}
                onChange={(e) => setQuickOpenQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') setQuickOpenOpen(false);
                  if (e.key === 'Enter' && quickOpenResults.length > 0) {
                    void openFile(quickOpenResults[0]);
                    setQuickOpenOpen(false);
                  }
                }}
                placeholder={t('gitStudio.reader.quickOpenPlaceholder')}
                autoFocus
                className="w-full bg-transparent text-xs outline-none"
                style={{ color: 'var(--mo-fg-primary)' }}
              />
            </div>
            <div className="max-h-72 overflow-y-auto py-1">
              {indexLoading && quickOpenResults.length === 0 ? (
                <div className="flex items-center justify-center gap-1.5 py-6 text-xs" style={{ color: 'var(--mo-fg-muted)' }}>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  <span>{t('gitStudio.common.loading')}</span>
                </div>
              ) : (
                quickOpenResults.map((p) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => {
                      void openFile(p);
                      setQuickOpenOpen(false);
                    }}
                    className="mo-hover flex w-full cursor-pointer items-center gap-2 px-3 py-1.5 text-left font-mono text-[11.5px]"
                    style={{ color: 'var(--mo-fg-primary)' }}
                  >
                    <FileCode2 className="h-3.5 w-3.5 shrink-0 opacity-65" />
                    <span className="truncate">{p}</span>
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
