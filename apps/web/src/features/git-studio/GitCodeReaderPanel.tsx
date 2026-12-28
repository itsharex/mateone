import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Edit3,
  Eye,
  FileCode2,
  Folder,
  FolderOpen,
  History,
  MessageSquarePlus,
  Save,
  Search,
  UserCheck,
  X,
} from 'lucide-react';
import { useI18n } from '../../i18n';
import {
  fetchCodeFile,
  fetchProjectTree,
  formatRelativeDate,
  saveCodeFile,
  searchProjectCode,
  statusBadgeColor,
  type BlameLine,
  type CodeFileResponse,
  type FileTreeNode,
  type SearchMatchItem,
} from './gitStudioApi';
import { highlightCodeLines, inferLanguageFromPath } from './syntaxHighlight';

interface OpenTab {
  path: string;
  data: CodeFileResponse | null;
  loading: boolean;
  error: string | null;
  dirty: boolean;
  draft: string;
}

export interface GitCodeReaderPanelProps {
  rootPath: string;
  initialFilePath?: string | null;
  onOpenFileHistory: (path: string) => void;
  onJumpToCommit: (oid: string) => void;
  onSendToChat?: (prompt: string) => void;
  onNotify: (msg: string, isError?: boolean) => void;
}

function flattenFiles(nodes: FileTreeNode[], out: string[] = []): string[] {
  for (const n of nodes) {
    if (n.isDir) {
      if (n.children) flattenFiles(n.children, out);
    } else {
      out.push(n.path);
    }
  }
  return out;
}

function filterTree(nodes: FileTreeNode[], q: string): FileTreeNode[] {
  if (!q) return nodes;
  const lower = q.toLowerCase();
  const res: FileTreeNode[] = [];
  for (const n of nodes) {
    if (n.isDir) {
      const children = n.children ? filterTree(n.children, q) : [];
      if (children.length > 0 || n.name.toLowerCase().includes(lower)) {
        res.push({ ...n, children });
      }
    } else if (n.path.toLowerCase().includes(lower)) {
      res.push(n);
    }
  }
  return res;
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
  const [treeNodes, setTreeNodes] = useState<FileTreeNode[]>([]);
  const [treeLoading, setTreeLoading] = useState(false);
  const [treeFilter, setTreeFilter] = useState('');
  const [expandedDirs, setExpandedDirs] = useState<Set<string>>(() => new Set());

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
  const [showBlame, setShowBlame] = useState(true);
  const blameAttemptedRef = useRef<Set<string>>(new Set());
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [highlightLine, setHighlightLine] = useState<number | null>(null);
  const [selStart, setSelStart] = useState<number | null>(null);
  const [selEnd, setSelEnd] = useState<number | null>(null);

  const loadTree = useCallback(async () => {
    if (!rootPath) return;
    setTreeLoading(true);
    try {
      const res = await fetchProjectTree(rootPath);
      setTreeNodes(res.nodes);
      // Auto-expand top-level dirs if repo is small
      setExpandedDirs((prev) => {
        if (prev.size > 0) return prev;
        const next = new Set<string>();
        for (const n of res.nodes.slice(0, 8)) {
          if (n.isDir) next.add(n.path);
        }
        return next;
      });
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), true);
    } finally {
      setTreeLoading(false);
    }
  }, [rootPath, onNotify]);

  useEffect(() => {
    setTabs([]);
    setActivePath(null);
    setTreeNodes([]);
    setExpandedDirs(new Set());
    blameAttemptedRef.current.clear();
    void loadTree();
  }, [loadTree]);

  const openFile = useCallback(
    async (path: string, targetLine?: number, forceBlame?: boolean) => {
      const useBlame = forceBlame ?? showBlame;
      setActivePath(path);
      setEditing(false);
      setSelStart(null);
      setSelEnd(null);
      if (targetLine) setHighlightLine(targetLine);
      else setHighlightLine(null);

      setTabs((prev) => {
        const exists = prev.find((tb) => tb.path === path);
        if (exists) return prev;
        return [...prev, { path, data: null, loading: true, error: null, dirty: false, draft: '' }];
      });

      try {
        if (useBlame) blameAttemptedRef.current.add(path);
        const data = await fetchCodeFile(rootPath, path, useBlame);
        setTabs((prev) =>
          prev.map((tb) =>
            tb.path === path
              ? { ...tb, data, loading: false, error: null, draft: tb.dirty ? tb.draft : data.content }
              : tb,
          ),
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        setTabs((prev) =>
          prev.map((tb) => (tb.path === path ? { ...tb, loading: false, error: msg } : tb)),
        );
      }
    },
    [rootPath, showBlame],
  );

  useEffect(() => {
    if (initialFilePath) {
      void openFile(initialFilePath);
    }
  }, [initialFilePath, openFile]);

  // Refetch blame on active tab when toggled on and blame was not yet fetched for this path.
  useEffect(() => {
    if (!activePath || !showBlame) return;
    if (blameAttemptedRef.current.has(activePath)) return;
    const tb = tabs.find((item) => item.path === activePath);
    if (tb?.data && !tb.loading && !tb.data.binary && tb.data.blame.length === 0 && !tb.data.blameError) {
      blameAttemptedRef.current.add(activePath);
      void openFile(activePath, highlightLine ?? undefined, true);
    }
  }, [showBlame, activePath, tabs, openFile, highlightLine]);

  const activeTab = useMemo(
    () => tabs.find((tb) => tb.path === activePath) ?? null,
    [tabs, activePath],
  );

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
                data: tb.data ? { ...tb.data, content: tb.draft, blame: [] } : null,
              }
            : tb,
        ),
      );
      onNotify(t('gitStudio.reader.saved', { path: activeTab.path }));
      if (showBlame) {
        void openFile(activeTab.path, undefined, true);
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), true);
    } finally {
      setSaving(false);
    }
  }, [activeTab, rootPath, saving, onNotify, t, showBlame, openFile]);

  // Keyboard shortcuts: Cmd+P quick open, Cmd+Shift+F search, Cmd+S save
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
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
  }, [editing, activeTab, handleSave]);

  const closeTab = (path: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setTabs((prev) => {
      const idx = prev.findIndex((tb) => tb.path === path);
      const next = prev.filter((tb) => tb.path !== path);
      if (activePath === path) {
        const fallback = next[Math.min(idx, next.length - 1)]?.path ?? null;
        setActivePath(fallback);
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
      const msg = err instanceof Error ? err.message : String(err);
      setSearchError(msg);
      setSearchMatches([]);
      onNotify(msg, true);
    } finally {
      setSearching(false);
    }
  };

  const allFlatFiles = useMemo(() => flattenFiles(treeNodes), [treeNodes]);
  const quickOpenResults = useMemo(() => {
    const q = quickOpenQuery.trim().toLowerCase();
    if (!q) return allFlatFiles.slice(0, 40);
    return allFlatFiles.filter((p) => p.toLowerCase().includes(q)).slice(0, 40);
  }, [allFlatFiles, quickOpenQuery]);

  const visibleTree = useMemo(
    () => filterTree(treeNodes, treeFilter.trim()),
    [treeNodes, treeFilter],
  );

  const codeContent = activeTab?.data?.content ?? '';
  const codeLang = activeTab?.data?.language || inferLanguageFromPath(activeTab?.path);
  const highlightedLines = useMemo(
    () => (activeTab?.data && !activeTab.data.binary ? highlightCodeLines(codeContent, codeLang) : []),
    [activeTab?.data, codeContent, codeLang],
  );

  const blameByLine = useMemo(() => {
    const map = new Map<number, BlameLine>();
    for (const b of activeTab?.data?.blame ?? []) {
      map.set(b.line, b);
    }
    return map;
  }, [activeTab?.data?.blame]);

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
    const rawLines = activeTab.data.content.split('\n');
    const start = normalizedRange ? normalizedRange.start : 1;
    const end = normalizedRange ? normalizedRange.end : Math.min(rawLines.length, 60);
    const snippet = rawLines.slice(start - 1, end).join('\n');
    const langTag = codeLang ?? '';
    const prompt = isZh
      ? `请帮我分析文件 \`${activeTab.path}\`（第 ${start}-${end} 行）：\n\n\`\`\`${langTag}\n${snippet}\n\`\`\``
      : `Please review \`${activeTab.path}\` (lines ${start}-${end}):\n\n\`\`\`${langTag}\n${snippet}\n\`\`\``;
    onSendToChat(prompt);
  };

  const renderTreeNodes = (nodes: FileTreeNode[], depth = 0) =>
    nodes.map((node) => {
      const isExpanded = Boolean(treeFilter.trim()) || expandedDirs.has(node.path);
      const isActive = !node.isDir && activePath === node.path;
      const stColor = node.gitStatus ? statusBadgeColor(node.gitStatus) : undefined;
      return (
        <div key={node.path}>
          <button
            type="button"
            onClick={() => {
              if (node.isDir) {
                setExpandedDirs((prev) => {
                  const next = new Set(prev);
                  if (next.has(node.path)) next.delete(node.path);
                  else next.add(node.path);
                  return next;
                });
              } else {
                void openFile(node.path);
              }
            }}
            className="mo-hover flex w-full cursor-pointer items-center gap-1 py-[3px] pr-2 text-left text-[11.5px]"
            style={{
              paddingLeft: `${8 + depth * 12}px`,
              backgroundColor: isActive ? 'var(--mo-bg-elevated)' : 'transparent',
              color: stColor ?? (isActive ? 'var(--mo-fg-primary)' : 'var(--mo-fg-secondary)'),
            }}
          >
            {node.isDir ? (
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
            <span className="min-w-0 flex-1 truncate">{node.name}</span>
            {node.gitStatus && (
              <span className="shrink-0 font-mono text-[9.5px] font-bold" style={{ color: stColor }}>
                {node.isDir ? '•' : node.gitStatus}
              </span>
            )}
          </button>
          {node.isDir && isExpanded && node.children && node.children.length > 0 && (
            <div>{renderTreeNodes(node.children, depth + 1)}</div>
          )}
        </div>
      );
    });

  return (
    <div className="relative flex h-full min-h-0 flex-1 overflow-hidden" data-testid="git-code-reader">
      {/* Left Sidebar: File Tree / Search */}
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
                  className="h-7 w-full rounded-md border bg-transparent pl-7 pr-2 text-[11px] outline-none"
                  style={{ borderColor: 'var(--mo-border-default)' }}
                />
              </div>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto pb-2">
              {treeLoading ? (
                <div className="p-4 text-xs" style={{ color: 'var(--mo-fg-muted)' }}>
                  {t('gitStudio.common.loading')}
                </div>
              ) : (
                renderTreeNodes(visibleTree)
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

      {/* Right: Multi-tab Editor / Reader with Toggleable Blame Gutter */}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {/* Open File Tabs */}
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
                onClick={() => setShowBlame((v) => !v)}
                className="mo-hover inline-flex h-6 cursor-pointer items-center gap-1 rounded border px-2 font-medium"
                style={{
                  borderColor: 'var(--mo-border-default)',
                  backgroundColor: showBlame ? 'var(--mo-bg-elevated)' : 'transparent',
                  color: showBlame ? 'var(--mo-fg-primary)' : 'var(--mo-fg-muted)',
                }}
              >
                <UserCheck className="h-3 w-3" />
                <span>{t('gitStudio.reader.blame')}</span>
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
                    onClick={() => setEditing((v) => !v)}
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

        {/* Code Surface */}
        <div className="min-h-0 flex-1 overflow-auto font-mono text-[12px] leading-[1.6]">
          {!activeTab ? (
            <div className="flex h-full flex-col items-center justify-center gap-2 p-8 text-xs" style={{ color: 'var(--mo-fg-muted)' }}>
              <FileCode2 className="h-8 w-8 opacity-35" />
              <span>{t('gitStudio.reader.selectFileHint')}</span>
            </div>
          ) : activeTab.loading ? (
            <div className="flex h-full items-center justify-center text-xs" style={{ color: 'var(--mo-fg-muted)' }}>
              {t('gitStudio.common.loading')}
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
            <div className="min-w-full">
              {activeTab.data?.truncated && (
                <div className="bg-amber-500/10 px-3 py-1 text-[11px] text-amber-700 dark:text-amber-300">
                  {t('gitStudio.reader.truncated')}
                </div>
              )}
              <table className="w-full border-collapse">
                <tbody>
                  {highlightedLines.map((html, idx) => {
                    const ln = idx + 1;
                    const hasBlameData = showBlame && Boolean(activeTab?.data?.blame?.length);
                    const blame = hasBlameData ? blameByLine.get(ln) : undefined;
                    const prevBlame = hasBlameData && ln > 1 ? blameByLine.get(ln - 1) : undefined;
                    const sameAsPrev = Boolean(blame && prevBlame && blame.oid === prevBlame.oid);
                    const isHighlighted = highlightLine === ln;
                    const inSelection =
                      normalizedRange !== null && ln >= normalizedRange.start && ln <= normalizedRange.end;
                    return (
                      <tr
                        key={ln}
                        style={{
                          backgroundColor: isHighlighted
                            ? 'rgba(245, 158, 11, 0.16)'
                            : inSelection
                              ? 'rgba(59, 130, 246, 0.12)'
                              : 'transparent',
                        }}
                      >
                        {hasBlameData && (
                          <td
                            className="w-[190px] max-w-[190px] select-none border-r px-2 py-0 text-[10px] align-top"
                            style={{
                              borderColor: 'var(--mo-border-default)',
                              color: blame?.isUncommitted ? '#d97706' : 'var(--mo-fg-muted)',
                            }}
                          >
                            {blame && !sameAsPrev ? (
                              blame.isUncommitted ? (
                                <span className="block truncate italic">{blame.author}</span>
                              ) : (
                                <button
                                  type="button"
                                  data-testid={`blame-jump-${ln}`}
                                  onClick={() => onJumpToCommit(blame.oid)}
                                  className="mo-hover flex w-full cursor-pointer items-center justify-between gap-1 truncate text-left"
                                  title={`${blame.shortOid} · ${blame.author}\n${blame.summary}`}
                                >
                                  <span className="truncate">{blame.author}</span>
                                  <span className="shrink-0 opacity-75">
                                    {formatRelativeDate(blame.authorTime, isZh)}
                                  </span>
                                </button>
                              )
                            ) : (
                              <span className="block opacity-30">&nbsp;</span>
                            )}
                          </td>
                        )}
                        <td
                          onClick={(e) => handleLineClick(ln, e.shiftKey)}
                          className="w-12 cursor-pointer select-none border-r px-2 py-0 text-right text-[10.5px] align-top"
                          style={{
                            borderColor: 'var(--mo-border-default)',
                            color: inSelection ? '#2563eb' : 'var(--mo-fg-muted)',
                          }}
                        >
                          {ln}
                        </td>
                        <td
                          className="px-3 py-0 whitespace-pre align-top"
                          style={{ color: 'var(--mo-fg-primary)' }}
                          dangerouslySetInnerHTML={{ __html: html || ' ' }}
                        />
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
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
              {quickOpenResults.map((p) => (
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
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
