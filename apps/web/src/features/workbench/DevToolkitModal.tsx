import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import {
  ArrowLeftRight,
  Check,
  Clock,
  Copy,
  Maximize2,
  Minimize2,
  Minus,
  PanelLeft,
  RefreshCw,
  Trash2,
  Wrench,
  X,
} from 'lucide-react';
import { DesktopWindowControls } from '../../components/DesktopWindowControls';
import { copyTextToClipboard } from '../../lib/clipboard';
import { getMainHeaderLeftPaddingClass, useDesktopChrome } from '../../lib/desktopChrome';
import {
  decodeJwtToken,
  describeCronAndNextRuns,
  diffJsonObjects,
  killListeningPort,
  listListeningPorts,
  type ListeningPortEntry,
} from './workbenchApi';
import {
  clampDragOffset,
  decodeBase64Utf8,
  decodeHexUtf8,
  decodeUrlSafe,
  encodeBase64UrlUtf8,
  encodeBase64Utf8,
  encodeHexUtf8,
  encodeUrlSafe,
  escapeJsonString,
  escapeUnicode,
  evaluateRegexMatches,
  parseTimestampOrDate,
  readDevToolkitPrefs,
  resolveNextEscapeAction,
  unescapeJsonString,
  unescapeUnicode,
  writeDevToolkitPrefs,
  type ToolkitTab,
  type ToolkitWindowMode,
} from './devToolkitHelpers';

export const OPEN_DEV_TOOLKIT_EVENT = 'mateone:open-dev-toolkit';

const TOOLKIT_TABS: readonly { id: ToolkitTab; label: string; shortLabel: string }[] = [
  { id: 'jwt', label: 'JWT 解析', shortLabel: 'JWT' },
  { id: 'cron', label: 'Cron 预览', shortLabel: 'Cron' },
  { id: 'json', label: 'JSON Diff', shortLabel: 'JSON' },
  { id: 'regex', label: '正则测试', shortLabel: '正则' },
  { id: 'codec', label: '编解码 / 时间戳', shortLabel: '编解码' },
  { id: 'ports', label: '本机端口', shortLabel: '端口' },
];

const CRON_PRESETS = [
  '*/5 * * * *',
  '0 * * * *',
  '0 9 * * 1-5',
  '0 0 * * *',
  '0 9 * * 1',
] as const;

const SAMPLE_JWT =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJtYXRlX3VzZXJfMSIsIm5hbWUiOiJNYXRlT25lIERldiIsInJvbGUiOiJhZG1pbiIsImlhdCI6MTc2NzAwMDAwMCwiZXhwIjo0MTAyNDQ0ODAwfQ.demo_signature';

function CopyChip({
  value,
  label = '复制',
  className = '',
}: {
  value: string;
  label?: string;
  className?: string;
}) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    if (!value) return;
    await copyTextToClipboard(value);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1500);
  };

  return (
    <button
      type="button"
      onClick={() => void handleCopy()}
      disabled={!value}
      className={`inline-flex cursor-pointer items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] transition-colors hover:bg-[var(--mo-bg-hover)] disabled:cursor-not-allowed disabled:opacity-45 ${className}`}
      style={{ borderColor: 'var(--mo-border-default)', color: 'var(--mo-fg-secondary)' }}
    >
      {copied ? <Check className="h-3 w-3 text-emerald-500" /> : <Copy className="h-3 w-3" />}
      <span>{copied ? '已复制' : label}</span>
    </button>
  );
}

export function DevToolkitModal({
  open,
  restoreNonce = 0,
  desktopSidebarCollapsed = false,
  onToggleDesktopSidebar,
  navigationKey = '',
  onClose,
}: {
  open: boolean;
  restoreNonce?: number;
  desktopSidebarCollapsed?: boolean;
  onToggleDesktopSidebar?: () => void;
  navigationKey?: string;
  onClose: () => void;
}) {
  const chrome = useDesktopChrome();
  const initialPrefs = useMemo(() => readDevToolkitPrefs(), []);
  const [tab, setTab] = useState<ToolkitTab>(initialPrefs.tab);
  const [windowMode, setWindowMode] = useState<ToolkitWindowMode>(initialPrefs.lastExpandedMode);
  const [lastExpandedMode, setLastExpandedMode] = useState<'normal' | 'fullscreen'>(
    initialPrefs.lastExpandedMode,
  );
  const [dragOffset, setDragOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState(false);
  const dragStateRef = useRef<{
    startX: number;
    startY: number;
    originX: number;
    originY: number;
    moved: boolean;
  } | null>(null);
  const suppressBackdropClickRef = useRef(false);
  const prevOpenRef = useRef(open);
  const prevRestoreNonceRef = useRef(restoreNonce);
  const prevNavKeyRef = useRef(navigationKey);

  // JWT
  const [jwtInput, setJwtInput] = useState('');
  // Cron
  const [cronExpr, setCronExpr] = useState('*/15 9-18 * * 1-5');
  // JSON
  const [jsonA, setJsonA] = useState('{\n  "version": "1.0",\n  "enabled": true\n}');
  const [jsonB, setJsonB] = useState(
    '{\n  "version": "1.1",\n  "enabled": false,\n  "owner": "mate"\n}',
  );
  const [jsonActionError, setJsonActionError] = useState<string | null>(null);
  // Regex
  const [regexPat, setRegexPat] = useState('([a-z0-9_]+)=(\\d+)');
  const [regexFlags, setRegexFlags] = useState('gi');
  const [regexText, setRegexText] = useState('user_id=42 order_id=99');
  // Codec / Timestamp
  const [codecInput, setCodecInput] = useState('hello mateone');
  const [codecOut, setCodecOut] = useState('');
  const [codecError, setCodecError] = useState<string | null>(null);
  const [tsInput, setTsInput] = useState(() => String(Math.floor(Date.now() / 1000)));
  // Ports
  const [ports, setPorts] = useState<ListeningPortEntry[]>([]);
  const [portFilter, setPortFilter] = useState('');
  const [portBusy, setPortBusy] = useState(false);
  const [portMsg, setPortMsg] = useState<string | null>(null);
  const [confirmKill, setConfirmKill] = useState<string | null>(null);

  useEffect(() => {
    writeDevToolkitPrefs({ tab, lastExpandedMode });
  }, [tab, lastExpandedMode]);

  useEffect(() => {
    const justOpened = open && !prevOpenRef.current;
    const restoredByTrigger = open && restoreNonce !== prevRestoreNonceRef.current;
    if (justOpened || (restoredByTrigger && windowMode === 'minimized')) {
      setWindowMode(lastExpandedMode);
      setDragOffset((prev) =>
        clampDragOffset(prev.x, prev.y, window.innerWidth, window.innerHeight),
      );
    }
    prevOpenRef.current = open;
    prevRestoreNonceRef.current = restoreNonce;
  }, [open, restoreNonce, lastExpandedMode, windowMode]);

  // When embedded fullscreen inside the right workbench, clicking a sidebar item
  // automatically minimizes the toolkit into the dock pill so the new view is visible.
  useEffect(() => {
    const navChanged = navigationKey !== prevNavKeyRef.current;
    prevNavKeyRef.current = navigationKey;
    if (navChanged && open && windowMode === 'fullscreen') {
      setLastExpandedMode('fullscreen');
      setWindowMode('minimized');
    }
  }, [navigationKey, open, windowMode]);

  const toggleFullscreen = useCallback(() => {
    setDragOffset({ x: 0, y: 0 });
    setWindowMode((prev) => {
      if (prev === 'fullscreen') {
        setLastExpandedMode('normal');
        return 'normal';
      }
      setLastExpandedMode('fullscreen');
      return 'fullscreen';
    });
  }, []);

  const handleMinimize = useCallback(() => {
    setWindowMode((prev) => {
      if (prev === 'normal' || prev === 'fullscreen') {
        setLastExpandedMode(prev);
      }
      return 'minimized';
    });
  }, []);

  const handleRestore = useCallback(() => {
    setWindowMode(lastExpandedMode);
  }, [lastExpandedMode]);

  const handleHeaderPointerDown = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      if (windowMode !== 'normal' || e.button !== 0) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest('button, input, textarea, select, a')) return;
      e.preventDefault();
      dragStateRef.current = {
        startX: e.clientX,
        startY: e.clientY,
        originX: dragOffset.x,
        originY: dragOffset.y,
        moved: false,
      };
      setIsDragging(true);
    },
    [windowMode, dragOffset.x, dragOffset.y],
  );

  useEffect(() => {
    if (!isDragging) return;
    const onMove = (e: PointerEvent) => {
      const st = dragStateRef.current;
      if (!st) return;
      const dx = e.clientX - st.startX;
      const dy = e.clientY - st.startY;
      if (Math.abs(dx) > 3 || Math.abs(dy) > 3) st.moved = true;
      setDragOffset(
        clampDragOffset(st.originX + dx, st.originY + dy, window.innerWidth, window.innerHeight),
      );
    };
    const onUp = () => {
      if (dragStateRef.current?.moved) {
        suppressBackdropClickRef.current = true;
        window.setTimeout(() => {
          suppressBackdropClickRef.current = false;
        }, 120);
      }
      dragStateRef.current = null;
      setIsDragging(false);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
  }, [isDragging]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        const action = resolveNextEscapeAction(windowMode);
        if (action === 'restore-normal') {
          e.preventDefault();
          e.stopPropagation();
          setDragOffset({ x: 0, y: 0 });
          setLastExpandedMode('normal');
          setWindowMode('normal');
        } else if (action === 'close') {
          e.preventDefault();
          onClose();
        }
        return;
      }
      if (windowMode !== 'minimized' && (e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey) {
        const idx = Number(e.key) - 1;
        if (Number.isInteger(idx) && idx >= 0 && idx < TOOLKIT_TABS.length) {
          e.preventDefault();
          setTab(TOOLKIT_TABS[idx].id);
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, windowMode, onClose]);

  const loadPorts = useCallback(async () => {
    setPortBusy(true);
    setPortMsg(null);
    try {
      const res = await listListeningPorts();
      setPorts(res.ports);
    } catch (e) {
      setPortMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setPortBusy(false);
    }
  }, []);

  useEffect(() => {
    if (open && windowMode !== 'minimized' && tab === 'ports') void loadPorts();
  }, [open, windowMode, tab, loadPorts]);

  const jwtParsed = useMemo(() => {
    if (!jwtInput.trim()) return null;
    try {
      return { ok: true as const, data: decodeJwtToken(jwtInput) };
    } catch (e) {
      return { ok: false as const, err: e instanceof Error ? e.message : String(e) };
    }
  }, [jwtInput]);

  const cronInfo = useMemo(() => describeCronAndNextRuns(cronExpr), [cronExpr]);

  const jsonDiff = useMemo(() => {
    try {
      const a = JSON.parse(jsonA);
      const b = JSON.parse(jsonB);
      return { ok: true as const, lines: diffJsonObjects(a, b) };
    } catch (e) {
      return { ok: false as const, err: e instanceof Error ? e.message : String(e) };
    }
  }, [jsonA, jsonB]);

  const jsonDiffSummary = useMemo(() => {
    if (!jsonDiff.ok) return { added: 0, removed: 0, changed: 0, text: '' };
    let added = 0;
    let removed = 0;
    let changed = 0;
    const rows: string[] = [];
    for (const l of jsonDiff.lines) {
      if (l.kind === 'added') added += 1;
      else if (l.kind === 'removed') removed += 1;
      else changed += 1;
      rows.push(
        `${l.kind.toUpperCase()} ${l.path}: ${l.before !== undefined ? JSON.stringify(l.before) : ''}${
          l.kind === 'changed' ? ' -> ' : ''
        }${l.after !== undefined ? JSON.stringify(l.after) : ''}`,
      );
    }
    return { added, removed, changed, text: rows.join('\n') };
  }, [jsonDiff]);

  const regexResult = useMemo(
    () => evaluateRegexMatches(regexPat, regexFlags, regexText, 100),
    [regexPat, regexFlags, regexText],
  );

  const tsParsed = useMemo(() => parseTimestampOrDate(tsInput), [tsInput]);

  const filteredPorts = useMemo(() => {
    const q = portFilter.trim().toLowerCase();
    if (!q) return ports;
    return ports.filter(
      (p) =>
        String(p.port).includes(q) ||
        p.processName.toLowerCase().includes(q) ||
        p.command.toLowerCase().includes(q),
    );
  }, [ports, portFilter]);

  const applyCodecAction = (
    fn: () => string | { ok: true; value: string } | { ok: false; error: string },
  ) => {
    try {
      const res = fn();
      if (typeof res === 'string') {
        setCodecError(null);
        setCodecOut(res);
      } else if (res.ok) {
        setCodecError(null);
        setCodecOut(res.value);
      } else {
        setCodecError(res.error);
      }
    } catch (e) {
      setCodecError(e instanceof Error ? e.message : String(e));
    }
  };

  const toggleRegexFlag = (flag: string) => {
    setRegexFlags((prev) =>
      prev.includes(flag) ? prev.replaceAll(flag, '') : `${prev}${flag}`,
    );
  };

  const formatJsonSide = (side: 'a' | 'b', indent: number | undefined) => {
    try {
      const raw = side === 'a' ? jsonA : jsonB;
      const formatted = JSON.stringify(JSON.parse(raw), null, indent);
      setJsonActionError(null);
      if (side === 'a') setJsonA(formatted);
      else setJsonB(formatted);
    } catch (e) {
      setJsonActionError(
        `${side.toUpperCase()} JSON 解析失败：${e instanceof Error ? e.message : String(e)}`,
      );
    }
  };

  if (!open) return null;

  const activeTabMeta = TOOLKIT_TABS.find((item) => item.id === tab) ?? TOOLKIT_TABS[0];

  // Minimized non-blocking floating dock pill
  if (windowMode === 'minimized') {
    return (
      <div
        data-testid="dev-toolkit-dock"
        className="fixed bottom-5 right-5 z-50 flex items-center gap-2 rounded-full border px-3 py-1.5 shadow-xl"
        style={{
          backgroundColor: 'var(--mo-bg-elevated)',
          borderColor: 'var(--mo-border-default)',
          boxShadow: 'var(--mo-popover-shadow)',
        }}
      >
        <button
          type="button"
          data-testid="dev-toolkit-restore"
          onClick={handleRestore}
          title="还原极客工具箱"
          className="flex cursor-pointer items-center gap-2 rounded-full py-0.5 pr-1 text-xs font-medium"
          style={{ color: 'var(--mo-fg-primary)' }}
        >
          <Wrench className="h-3.5 w-3.5" style={{ color: 'var(--mo-accent-primary)' }} />
          <span>极客工具箱</span>
          <span
            className="rounded-full px-1.5 py-0.5 text-[10px] font-normal"
            style={{ backgroundColor: 'var(--mo-bg-surface)', color: 'var(--mo-fg-secondary)' }}
          >
            {activeTabMeta.shortLabel}
          </span>
        </button>
        <div className="h-3.5 w-px" style={{ backgroundColor: 'var(--mo-border-default)' }} />
        <button
          type="button"
          data-testid="dev-toolkit-dock-fullscreen"
          onClick={() => {
            setDragOffset({ x: 0, y: 0 });
            setLastExpandedMode('fullscreen');
            setWindowMode('fullscreen');
          }}
          title="全屏展开"
          aria-label="全屏展开"
          className="cursor-pointer rounded-full p-1 hover:bg-[var(--mo-bg-hover)]"
          style={{ color: 'var(--mo-fg-secondary)' }}
        >
          <Maximize2 className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          data-testid="dev-toolkit-dock-close"
          onClick={onClose}
          title="关闭极客工具箱"
          aria-label="关闭极客工具箱"
          className="cursor-pointer rounded-full p-1 hover:bg-[var(--mo-bg-hover)]"
          style={{ color: 'var(--mo-fg-muted)' }}
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
    );
  }

  const isFullscreen = windowMode === 'fullscreen';

  const headerAndControls = (
    <>
      <div className="flex min-w-0 items-center gap-2">
        {isFullscreen && desktopSidebarCollapsed && onToggleDesktopSidebar && (
          <button
            type="button"
            data-tauri-drag-region="false"
            onClick={onToggleDesktopSidebar}
            className="mo-hover mr-0.5 hidden h-7 w-7 cursor-pointer items-center justify-center rounded-lg border lg:inline-flex"
            style={{ borderColor: 'var(--mo-border-default)', color: 'var(--mo-fg-secondary)' }}
            title="展开侧边栏"
            aria-label="展开侧边栏"
          >
            <PanelLeft className="h-4 w-4" />
          </button>
        )}
        <Wrench className="h-4 w-4 shrink-0" style={{ color: 'var(--mo-accent-primary)' }} />
        <span className="truncate text-sm font-semibold" style={{ color: 'var(--mo-fg-primary)' }}>
          极客离线工具箱
        </span>
        <span
          className="hidden rounded-full px-2 py-0.5 text-[10px] sm:inline-block"
          style={{
            backgroundColor: isFullscreen ? 'var(--mo-bg-surface)' : 'var(--mo-bg-canvas)',
            color: 'var(--mo-fg-muted)',
            border: '1px solid var(--mo-border-default)',
          }}
        >
          {isFullscreen ? '已嵌入工作台 · Esc 切回浮窗' : '双击标题栏嵌入工作台 · ⌘1-6 切工具'}
        </span>
      </div>
      <div data-tauri-drag-region="false" className="flex shrink-0 items-center gap-1">
        <button
          type="button"
          data-testid="dev-toolkit-minimize"
          onClick={handleMinimize}
          title="缩小到右下角悬浮"
          aria-label="缩小到右下角悬浮"
          className="cursor-pointer rounded-lg p-1.5 hover:bg-[var(--mo-bg-hover)]"
          style={{ color: 'var(--mo-fg-secondary)' }}
        >
          <Minus className="h-4 w-4" />
        </button>
        <button
          type="button"
          data-testid="dev-toolkit-fullscreen"
          onClick={toggleFullscreen}
          title={isFullscreen ? '切回浮窗模式' : '嵌入工作台全屏显示'}
          aria-label={isFullscreen ? '切回浮窗模式' : '嵌入工作台全屏显示'}
          className="cursor-pointer rounded-lg p-1.5 hover:bg-[var(--mo-bg-hover)]"
          style={{ color: 'var(--mo-fg-secondary)' }}
        >
          {isFullscreen ? (
            <Minimize2 className="h-4 w-4" />
          ) : (
            <Maximize2 className="h-4 w-4" />
          )}
        </button>
        <button
          type="button"
          data-testid="dev-toolkit-close"
          onClick={onClose}
          title="关闭 (Esc)"
          aria-label="关闭"
          className="cursor-pointer rounded-lg p-1.5 hover:bg-[var(--mo-bg-hover)]"
          style={{ color: 'var(--mo-fg-muted)' }}
        >
          <X className="h-4 w-4" />
        </button>
        {isFullscreen && <DesktopWindowControls chrome={chrome} />}
      </div>
    </>
  );

  const tabsBar = (
    <div
      className={`flex shrink-0 flex-wrap gap-1 border-b pt-2 text-xs ${
        isFullscreen ? 'px-6' : 'px-4'
      }`}
      style={{
        borderColor: 'var(--mo-border-default)',
        backgroundColor: isFullscreen ? 'var(--mo-bg-canvas)' : 'var(--mo-bg-surface)',
      }}
    >
      {TOOLKIT_TABS.map((item, idx) => (
        <button
          key={item.id}
          type="button"
          onClick={() => setTab(item.id)}
          className="cursor-pointer border-b-2 px-3 pb-2 font-medium transition-colors"
          style={{
            borderColor: tab === item.id ? 'var(--mo-accent-primary)' : 'transparent',
            color: tab === item.id ? 'var(--mo-fg-primary)' : 'var(--mo-fg-muted)',
          }}
        >
          <span>{item.label}</span>
          <span className="ml-1 hidden text-[10px] opacity-45 md:inline">{idx + 1}</span>
        </button>
      ))}
    </div>
  );

  const modalShellClass = isFullscreen
    ? 'absolute inset-0 z-30 flex flex-col overflow-hidden'
    : 'h-[80vh] max-h-[840px] w-full max-w-4xl rounded-2xl flex flex-col overflow-hidden border shadow-2xl';

  const outerWrapperClass = isFullscreen
    ? 'contents'
    : 'fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-4 backdrop-blur-[1px] transition-colors';

  return (
    <div
      className={outerWrapperClass}
      onClick={(e) => {
        if (isFullscreen || suppressBackdropClickRef.current) return;
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        data-testid="dev-toolkit-modal"
        data-window-mode={windowMode}
        role={isFullscreen ? 'region' : 'dialog'}
        aria-label="极客离线工具箱"
        className={modalShellClass}
        style={{
          backgroundColor: 'var(--mo-bg-canvas)',
          borderColor: 'var(--mo-border-default)',
          boxShadow: isFullscreen ? undefined : 'var(--mo-popover-shadow)',
          transform: isFullscreen
            ? undefined
            : `translate3d(${dragOffset.x}px, ${dragOffset.y}px, 0)`,
          transition: isDragging ? 'none' : 'transform 160ms ease, width 180ms ease, height 180ms ease',
        }}
      >
        {/* Header: native h-12 workbench bar when embedded fullscreen, draggable when floating */}
        {isFullscreen ? (
          <header
            data-tauri-drag-region={chrome.dragRegion}
            onDoubleClick={(e) => {
              const target = e.target as HTMLElement | null;
              if (target?.closest('button')) return;
              toggleFullscreen();
            }}
            className={`flex h-12 shrink-0 select-none items-center justify-between border-b pr-4 ${getMainHeaderLeftPaddingClass(chrome.isMacOverlay, desktopSidebarCollapsed)}`}
            style={{
              backgroundColor: 'var(--mo-bg-canvas)',
              borderColor: 'var(--mo-border-default)',
            }}
          >
            {headerAndControls}
          </header>
        ) : (
          <div
            onPointerDown={handleHeaderPointerDown}
            onDoubleClick={(e) => {
              const target = e.target as HTMLElement | null;
              if (target?.closest('button')) return;
              toggleFullscreen();
            }}
            className={`flex shrink-0 select-none items-center justify-between border-b px-4 py-2.5 ${
              isDragging ? 'cursor-grabbing' : 'cursor-grab'
            }`}
            style={{
              borderColor: 'var(--mo-border-default)',
              backgroundColor: 'var(--mo-bg-surface)',
            }}
          >
            {headerAndControls}
          </div>
        )}

        {tabsBar}

        {/* Body */}
        <div
          className={`flex min-h-0 flex-1 flex-col overflow-y-auto text-xs ${
            isFullscreen ? 'px-6 py-5' : 'p-4'
          }`}
        >
          <div
            className={`flex min-h-0 flex-1 flex-col ${
              isFullscreen ? 'mx-auto w-full max-w-6xl' : ''
            }`}
          >
          {tab === 'jwt' && (
            <div className="flex min-h-0 flex-1 flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span style={{ color: 'var(--mo-fg-secondary)' }}>
                  纯本地解析 JWT，自动剔除 Bearer 前缀，不发送任何网络请求
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setJwtInput(SAMPLE_JWT)}
                    className="cursor-pointer rounded-md border px-2 py-0.5 text-[11px] hover:bg-[var(--mo-bg-hover)]"
                    style={{ borderColor: 'var(--mo-border-default)' }}
                  >
                    填入示例
                  </button>
                  <button
                    type="button"
                    onClick={() => setJwtInput('')}
                    className="cursor-pointer rounded-md border px-2 py-0.5 text-[11px] hover:bg-[var(--mo-bg-hover)]"
                    style={{ borderColor: 'var(--mo-border-default)', color: 'var(--mo-fg-muted)' }}
                  >
                    清空
                  </button>
                </div>
              </div>
              <textarea
                rows={isFullscreen ? 5 : 4}
                value={jwtInput}
                onChange={(e) => setJwtInput(e.target.value)}
                placeholder="粘贴 JWT Token..."
                className="w-full rounded-xl border p-2.5 font-mono text-[11px] outline-none"
                style={{
                  borderColor: 'var(--mo-border-default)',
                  backgroundColor: 'var(--mo-bg-surface)',
                  color: 'var(--mo-fg-primary)',
                }}
              />
              {jwtParsed && !jwtParsed.ok && (
                <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-red-500">
                  {jwtParsed.err}
                </div>
              )}
              {jwtParsed?.ok && (
                <div className="grid min-h-0 flex-1 grid-cols-1 gap-3 md:grid-cols-2">
                  <div className="flex min-h-0 flex-col">
                    <div className="mb-1.5 flex items-center justify-between font-semibold">
                      <span>Header</span>
                      <CopyChip value={JSON.stringify(jwtParsed.data.header, null, 2)} />
                    </div>
                    <pre
                      className="min-h-[160px] flex-1 overflow-auto rounded-xl border p-3 font-mono text-[11px]"
                      style={{
                        borderColor: 'var(--mo-border-default)',
                        backgroundColor: 'var(--mo-bg-surface)',
                        color: 'var(--mo-fg-primary)',
                      }}
                    >
                      {JSON.stringify(jwtParsed.data.header, null, 2)}
                    </pre>
                  </div>
                  <div className="flex min-h-0 flex-col">
                    <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 font-semibold">
                      <div className="flex items-center gap-2">
                        <span>Payload</span>
                        {jwtParsed.data.expired !== null && (
                          <span
                            className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                              jwtParsed.data.expired
                                ? 'bg-red-500/15 text-red-500'
                                : 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                            }`}
                          >
                            {jwtParsed.data.expired ? '已过期' : '有效'} · {jwtParsed.data.expiresAtIso}
                          </span>
                        )}
                      </div>
                      <CopyChip value={JSON.stringify(jwtParsed.data.payload, null, 2)} />
                    </div>
                    <pre
                      className="min-h-[160px] flex-1 overflow-auto rounded-xl border p-3 font-mono text-[11px]"
                      style={{
                        borderColor: 'var(--mo-border-default)',
                        backgroundColor: 'var(--mo-bg-surface)',
                        color: 'var(--mo-fg-primary)',
                      }}
                    >
                      {JSON.stringify(jwtParsed.data.payload, null, 2)}
                    </pre>
                  </div>
                </div>
              )}
            </div>
          )}

          {tab === 'cron' && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="mr-1 text-[11px]" style={{ color: 'var(--mo-fg-muted)' }}>
                  常用模板：
                </span>
                {CRON_PRESETS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setCronExpr(preset)}
                    className="cursor-pointer rounded-md border px-2 py-0.5 font-mono text-[11px] hover:bg-[var(--mo-bg-hover)]"
                    style={{
                      borderColor:
                        cronExpr.trim() === preset
                          ? 'var(--mo-accent-primary)'
                          : 'var(--mo-border-default)',
                      color:
                        cronExpr.trim() === preset
                          ? 'var(--mo-fg-primary)'
                          : 'var(--mo-fg-secondary)',
                    }}
                  >
                    {preset}
                  </button>
                ))}
              </div>
              <input
                value={cronExpr}
                onChange={(e) => setCronExpr(e.target.value)}
                className="w-full rounded-xl border px-3 py-2 font-mono text-sm outline-none"
                style={{
                  borderColor: 'var(--mo-border-default)',
                  backgroundColor: 'var(--mo-bg-surface)',
                  color: 'var(--mo-fg-primary)',
                }}
              />
              <div style={{ color: cronInfo.valid ? 'var(--mo-fg-secondary)' : '#ef4444' }}>
                {cronInfo.description}
              </div>
              {cronInfo.nextRuns.length > 0 && (
                <div className="space-y-1.5">
                  <div className="font-semibold">接下来 {cronInfo.nextRuns.length} 次触发时间</div>
                  {cronInfo.nextRuns.map((iso) => {
                    const localStr = new Date(iso).toLocaleString();
                    return (
                      <div
                        key={iso}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 font-mono text-[11px]"
                        style={{
                          borderColor: 'var(--mo-border-default)',
                          backgroundColor: 'var(--mo-bg-surface)',
                        }}
                      >
                        <div className="flex flex-wrap items-center gap-3">
                          <span style={{ color: 'var(--mo-fg-primary)' }}>{iso}</span>
                          <span style={{ color: 'var(--mo-fg-muted)' }}>{localStr}</span>
                        </div>
                        <CopyChip value={iso} />
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {tab === 'json' && (
            <div className="flex min-h-0 flex-1 flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      formatJsonSide('a', 2);
                      formatJsonSide('b', 2);
                    }}
                    className="cursor-pointer rounded-md border px-2 py-1 hover:bg-[var(--mo-bg-hover)]"
                    style={{ borderColor: 'var(--mo-border-default)' }}
                  >
                    格式化
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      formatJsonSide('a', undefined);
                      formatJsonSide('b', undefined);
                    }}
                    className="cursor-pointer rounded-md border px-2 py-1 hover:bg-[var(--mo-bg-hover)]"
                    style={{ borderColor: 'var(--mo-border-default)' }}
                  >
                    压缩
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const prevA = jsonA;
                      setJsonA(jsonB);
                      setJsonB(prevA);
                      setJsonActionError(null);
                    }}
                    className="inline-flex cursor-pointer items-center gap-1 rounded-md border px-2 py-1 hover:bg-[var(--mo-bg-hover)]"
                    style={{ borderColor: 'var(--mo-border-default)' }}
                  >
                    <ArrowLeftRight className="h-3 w-3" /> 交换 A/B
                  </button>
                </div>
                {jsonDiff.ok && (
                  <div className="flex items-center gap-2 font-mono text-[11px]">
                    <span className="text-emerald-500">+{jsonDiffSummary.added}</span>
                    <span className="text-red-500">-{jsonDiffSummary.removed}</span>
                    <span className="text-amber-500">~{jsonDiffSummary.changed}</span>
                    {jsonDiffSummary.text && <CopyChip value={jsonDiffSummary.text} label="复制差异" />}
                  </div>
                )}
              </div>
              {jsonActionError && (
                <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-1.5 text-red-500">
                  {jsonActionError}
                </div>
              )}
              <div className="grid min-h-0 flex-1 grid-cols-1 gap-3 md:grid-cols-2">
                <textarea
                  rows={isFullscreen ? 12 : 8}
                  value={jsonA}
                  onChange={(e) => setJsonA(e.target.value)}
                  placeholder="左侧 JSON (A)"
                  className="min-h-[160px] flex-1 resize-y rounded-xl border p-2.5 font-mono text-[11px] outline-none"
                  style={{
                    borderColor: 'var(--mo-border-default)',
                    backgroundColor: 'var(--mo-bg-surface)',
                    color: 'var(--mo-fg-primary)',
                  }}
                />
                <textarea
                  rows={isFullscreen ? 12 : 8}
                  value={jsonB}
                  onChange={(e) => setJsonB(e.target.value)}
                  placeholder="右侧 JSON (B)"
                  className="min-h-[160px] flex-1 resize-y rounded-xl border p-2.5 font-mono text-[11px] outline-none"
                  style={{
                    borderColor: 'var(--mo-border-default)',
                    backgroundColor: 'var(--mo-bg-surface)',
                    color: 'var(--mo-fg-primary)',
                  }}
                />
              </div>
              {!jsonDiff.ok ? (
                <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-red-500">
                  {jsonDiff.err}
                </div>
              ) : jsonDiff.lines.length === 0 ? (
                <div className="text-emerald-500">结构完全一致，无差异。</div>
              ) : (
                <div className="max-h-60 space-y-1 overflow-y-auto font-mono text-[11px]">
                  {jsonDiff.lines.map((l, i) => (
                    <div
                      key={i}
                      className="rounded-md border px-2.5 py-1"
                      style={{
                        borderColor: 'var(--mo-border-default)',
                        backgroundColor: 'var(--mo-bg-surface)',
                      }}
                    >
                      <span
                        className={`mr-2 font-semibold uppercase ${
                          l.kind === 'added'
                            ? 'text-emerald-500'
                            : l.kind === 'removed'
                              ? 'text-red-500'
                              : 'text-amber-500'
                        }`}
                      >
                        {l.kind}
                      </span>
                      <span>{l.path}: </span>
                      <span className="opacity-75">
                        {l.before !== undefined ? JSON.stringify(l.before) : ''}{' '}
                        {l.kind === 'changed' ? '→ ' : ''}
                        {l.after !== undefined ? JSON.stringify(l.after) : ''}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {tab === 'regex' && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <input
                  value={regexPat}
                  onChange={(e) => setRegexPat(e.target.value)}
                  placeholder="正则表达式..."
                  className="min-w-[200px] flex-1 rounded-lg border px-2.5 py-1.5 font-mono outline-none"
                  style={{
                    borderColor: 'var(--mo-border-default)',
                    backgroundColor: 'var(--mo-bg-surface)',
                    color: 'var(--mo-fg-primary)',
                  }}
                />
                <div className="flex items-center gap-1">
                  {(['g', 'i', 'm', 's'] as const).map((flag) => {
                    const active = regexFlags.includes(flag);
                    return (
                      <button
                        key={flag}
                        type="button"
                        onClick={() => toggleRegexFlag(flag)}
                        className="h-7 w-7 cursor-pointer rounded-md border font-mono text-[11px] font-semibold"
                        style={{
                          borderColor: active
                            ? 'var(--mo-accent-primary)'
                            : 'var(--mo-border-default)',
                          backgroundColor: active
                            ? 'var(--mo-bg-surface)'
                            : 'transparent',
                          color: active ? 'var(--mo-accent-primary)' : 'var(--mo-fg-muted)',
                        }}
                      >
                        {flag}
                      </button>
                    );
                  })}
                </div>
              </div>
              <textarea
                rows={isFullscreen ? 6 : 4}
                value={regexText}
                onChange={(e) => setRegexText(e.target.value)}
                placeholder="测试文本..."
                className="w-full rounded-xl border p-2.5 font-mono text-[11px] outline-none"
                style={{
                  borderColor: 'var(--mo-border-default)',
                  backgroundColor: 'var(--mo-bg-surface)',
                  color: 'var(--mo-fg-primary)',
                }}
              />
              {!regexResult.ok ? (
                <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-red-500">
                  正则语法错误：{regexResult.error}
                </div>
              ) : (
                <>
                  <div className="space-y-1">
                    <div className="font-semibold" style={{ color: 'var(--mo-fg-secondary)' }}>
                      高亮预览
                    </div>
                    <div
                      className="min-h-[44px] whitespace-pre-wrap break-all rounded-xl border p-2.5 font-mono text-[11px] leading-relaxed"
                      style={{
                        borderColor: 'var(--mo-border-default)',
                        backgroundColor: 'var(--mo-bg-surface)',
                        color: 'var(--mo-fg-primary)',
                      }}
                    >
                      {regexResult.segments.length === 0 ? (
                        <span style={{ color: 'var(--mo-fg-muted)' }}>（空文本）</span>
                      ) : (
                        regexResult.segments.map((seg, i) =>
                          seg.matched ? (
                            <mark
                              key={i}
                              className="rounded px-0.5"
                              style={{
                                backgroundColor: 'rgba(245, 158, 11, 0.35)',
                                color: 'var(--mo-fg-primary)',
                              }}
                            >
                              {seg.text}
                            </mark>
                          ) : (
                            <span key={i}>{seg.text}</span>
                          ),
                        )
                      )}
                    </div>
                  </div>
                  <div className="space-y-1 font-mono text-[11px]">
                    <div className="font-semibold">
                      匹配结果（{regexResult.matches.length}
                      {regexResult.truncated ? '，已截断至 100 条' : ''}）
                    </div>
                    {regexResult.matches.map((m, i) => (
                      <div
                        key={i}
                        className="rounded-md border px-2 py-1"
                        style={{
                          borderColor: 'var(--mo-border-default)',
                          backgroundColor: 'var(--mo-bg-surface)',
                        }}
                      >
                        #{i + 1} @{m.index}: <b>{m.text}</b>
                        {m.groups.length > 0 ? ` · groups: ${JSON.stringify(m.groups)}` : ''}
                      </div>
                    ))}
                  </div>
                </>
              )}
            </div>
          )}

          {tab === 'codec' && (
            <div className="flex min-h-0 flex-1 flex-col gap-3">
              <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
                <div className="flex flex-col gap-1.5">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold" style={{ color: 'var(--mo-fg-secondary)' }}>
                      输入
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setCodecInput('');
                        setCodecOut('');
                        setCodecError(null);
                      }}
                      className="cursor-pointer text-[11px] hover:underline"
                      style={{ color: 'var(--mo-fg-muted)' }}
                    >
                      清空
                    </button>
                  </div>
                  <textarea
                    rows={isFullscreen ? 8 : 4}
                    value={codecInput}
                    onChange={(e) => setCodecInput(e.target.value)}
                    placeholder="输入待编解码的文本（UTF-8 安全，支持中文与 Emoji）"
                    className="w-full rounded-xl border p-2.5 font-mono text-[11px] outline-none"
                    style={{
                      borderColor: 'var(--mo-border-default)',
                      backgroundColor: 'var(--mo-bg-surface)',
                      color: 'var(--mo-fg-primary)',
                    }}
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold" style={{ color: 'var(--mo-fg-secondary)' }}>
                      输出
                    </span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={!codecOut}
                        onClick={() => {
                          setCodecInput(codecOut);
                          setCodecOut('');
                          setCodecError(null);
                        }}
                        className="inline-flex cursor-pointer items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] hover:bg-[var(--mo-bg-hover)] disabled:opacity-40"
                        style={{
                          borderColor: 'var(--mo-border-default)',
                          color: 'var(--mo-fg-secondary)',
                        }}
                      >
                        <ArrowLeftRight className="h-3 w-3" /> 填回输入
                      </button>
                      <CopyChip value={codecOut} />
                    </div>
                  </div>
                  <textarea
                    rows={isFullscreen ? 8 : 4}
                    readOnly
                    value={codecOut}
                    placeholder="执行编解码后结果将显示在这里..."
                    className="w-full rounded-xl border p-2.5 font-mono text-[11px] outline-none"
                    style={{
                      borderColor: 'var(--mo-border-default)',
                      backgroundColor: 'var(--mo-bg-surface)',
                      color: 'var(--mo-fg-primary)',
                    }}
                  />
                </div>
              </div>

              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => applyCodecAction(() => encodeBase64Utf8(codecInput))}
                  className="cursor-pointer rounded-md border px-2.5 py-1 hover:bg-[var(--mo-bg-hover)]"
                  style={{ borderColor: 'var(--mo-border-default)' }}
                >
                  Base64 编码
                </button>
                <button
                  type="button"
                  onClick={() => applyCodecAction(() => decodeBase64Utf8(codecInput))}
                  className="cursor-pointer rounded-md border px-2.5 py-1 hover:bg-[var(--mo-bg-hover)]"
                  style={{ borderColor: 'var(--mo-border-default)' }}
                >
                  Base64 解码
                </button>
                <button
                  type="button"
                  onClick={() => applyCodecAction(() => encodeBase64UrlUtf8(codecInput))}
                  className="cursor-pointer rounded-md border px-2.5 py-1 hover:bg-[var(--mo-bg-hover)]"
                  style={{ borderColor: 'var(--mo-border-default)' }}
                >
                  Base64URL 编码
                </button>
                <button
                  type="button"
                  onClick={() => applyCodecAction(() => encodeUrlSafe(codecInput))}
                  className="cursor-pointer rounded-md border px-2.5 py-1 hover:bg-[var(--mo-bg-hover)]"
                  style={{ borderColor: 'var(--mo-border-default)' }}
                >
                  URL 编码
                </button>
                <button
                  type="button"
                  onClick={() => applyCodecAction(() => decodeUrlSafe(codecInput))}
                  className="cursor-pointer rounded-md border px-2.5 py-1 hover:bg-[var(--mo-bg-hover)]"
                  style={{ borderColor: 'var(--mo-border-default)' }}
                >
                  URL 解码
                </button>
                <button
                  type="button"
                  onClick={() => applyCodecAction(() => escapeUnicode(codecInput))}
                  className="cursor-pointer rounded-md border px-2.5 py-1 hover:bg-[var(--mo-bg-hover)]"
                  style={{ borderColor: 'var(--mo-border-default)' }}
                >
                  Unicode 编码
                </button>
                <button
                  type="button"
                  onClick={() => applyCodecAction(() => unescapeUnicode(codecInput))}
                  className="cursor-pointer rounded-md border px-2.5 py-1 hover:bg-[var(--mo-bg-hover)]"
                  style={{ borderColor: 'var(--mo-border-default)' }}
                >
                  Unicode 解码
                </button>
                <button
                  type="button"
                  onClick={() => applyCodecAction(() => escapeJsonString(codecInput))}
                  className="cursor-pointer rounded-md border px-2.5 py-1 hover:bg-[var(--mo-bg-hover)]"
                  style={{ borderColor: 'var(--mo-border-default)' }}
                >
                  JSON 转义
                </button>
                <button
                  type="button"
                  onClick={() => applyCodecAction(() => unescapeJsonString(codecInput))}
                  className="cursor-pointer rounded-md border px-2.5 py-1 hover:bg-[var(--mo-bg-hover)]"
                  style={{ borderColor: 'var(--mo-border-default)' }}
                >
                  JSON 反转义
                </button>
                <button
                  type="button"
                  onClick={() => applyCodecAction(() => encodeHexUtf8(codecInput))}
                  className="cursor-pointer rounded-md border px-2.5 py-1 hover:bg-[var(--mo-bg-hover)]"
                  style={{ borderColor: 'var(--mo-border-default)' }}
                >
                  Hex 编码
                </button>
                <button
                  type="button"
                  onClick={() => applyCodecAction(() => decodeHexUtf8(codecInput))}
                  className="cursor-pointer rounded-md border px-2.5 py-1 hover:bg-[var(--mo-bg-hover)]"
                  style={{ borderColor: 'var(--mo-border-default)' }}
                >
                  Hex 解码
                </button>
              </div>

              {codecError && (
                <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-1.5 text-red-500">
                  {codecError}
                </div>
              )}

              <div
                className="space-y-2.5 border-t pt-3"
                style={{ borderColor: 'var(--mo-border-default)' }}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 font-semibold">
                    <Clock className="h-3.5 w-3.5" style={{ color: 'var(--mo-accent-primary)' }} />
                    <span>Unix 时间戳与日期双向互转（自动识别秒 / 毫秒 / ISO 日期）</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setTsInput(String(Math.floor(Date.now() / 1000)))}
                    className="cursor-pointer rounded-md border px-2 py-0.5 text-[11px] hover:bg-[var(--mo-bg-hover)]"
                    style={{ borderColor: 'var(--mo-border-default)' }}
                  >
                    当前时间
                  </button>
                </div>
                <input
                  value={tsInput}
                  onChange={(e) => setTsInput(e.target.value)}
                  placeholder="输入 10/13 位时间戳或日期字符串，如 2026-12-29 08:26:51"
                  className="w-full max-w-md rounded-lg border px-2.5 py-1.5 font-mono outline-none"
                  style={{
                    borderColor: 'var(--mo-border-default)',
                    backgroundColor: 'var(--mo-bg-surface)',
                    color: 'var(--mo-fg-primary)',
                  }}
                />
                {!tsParsed.ok ? (
                  <div className="text-red-500">{tsParsed.error}</div>
                ) : (
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
                    {[
                      { label: 'Unix 秒 (s)', val: String(tsParsed.seconds) },
                      { label: 'Unix 毫秒 (ms)', val: String(tsParsed.millis) },
                      { label: 'UTC ISO', val: tsParsed.iso },
                      { label: '本地时间', val: tsParsed.local },
                    ].map((row) => (
                      <div
                        key={row.label}
                        className="flex flex-col gap-1 rounded-lg border px-2.5 py-2"
                        style={{
                          borderColor: 'var(--mo-border-default)',
                          backgroundColor: 'var(--mo-bg-surface)',
                        }}
                      >
                        <div className="flex items-center justify-between text-[10px]" style={{ color: 'var(--mo-fg-muted)' }}>
                          <span>{row.label}</span>
                          <CopyChip value={row.val} className="px-1.5 py-0 text-[10px]" />
                        </div>
                        <div className="truncate font-mono text-[11px]" style={{ color: 'var(--mo-fg-primary)' }}>
                          {row.val}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {tab === 'ports' && (
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <input
                  value={portFilter}
                  onChange={(e) => setPortFilter(e.target.value)}
                  placeholder="筛选端口、进程名或命令..."
                  className="min-w-[200px] flex-1 rounded-lg border px-2.5 py-1.5 outline-none"
                  style={{
                    borderColor: 'var(--mo-border-default)',
                    backgroundColor: 'var(--mo-bg-surface)',
                    color: 'var(--mo-fg-primary)',
                  }}
                />
                <span
                  className="rounded-full border px-2 py-1 text-[11px]"
                  style={{
                    borderColor: 'var(--mo-border-default)',
                    color: 'var(--mo-fg-muted)',
                  }}
                >
                  共 {filteredPorts.length} 项
                </span>
                <button
                  type="button"
                  onClick={() => void loadPorts()}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-lg border px-2.5 py-1.5 hover:bg-[var(--mo-bg-hover)]"
                  style={{ borderColor: 'var(--mo-border-default)' }}
                >
                  <RefreshCw className={`h-3 w-3 ${portBusy ? 'animate-spin' : ''}`} /> 刷新
                </button>
              </div>
              {portMsg && <div className="text-amber-500">{portMsg}</div>}
              <div className="space-y-1">
                {filteredPorts.map((p) => {
                  const key = `${p.pid}:${p.port}`;
                  const armed = confirmKill === key;
                  return (
                    <div
                      key={key}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 font-mono text-[11px]"
                      style={{
                        borderColor: 'var(--mo-border-default)',
                        backgroundColor: 'var(--mo-bg-surface)',
                      }}
                    >
                      <div className="min-w-0 flex-1 truncate">
                        <span className="mr-2 font-semibold text-blue-500">:{p.port}</span>
                        <span>{p.processName}</span>
                        <span className="ml-2 opacity-60">PID {p.pid}</span>
                        {p.isMateone && (
                          <span className="ml-2 rounded bg-emerald-500/15 px-1.5 py-0.5 text-[9.5px] text-emerald-500">
                            MateOne
                          </span>
                        )}
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <CopyChip value={`http://127.0.0.1:${p.port}`} label="复制地址" />
                        {!p.isMateone && (
                          <button
                            type="button"
                            onClick={async () => {
                              if (!armed) {
                                setConfirmKill(key);
                                return;
                              }
                              setConfirmKill(null);
                              try {
                                const r = await killListeningPort(p.pid, p.port, true);
                                setPortMsg(r.message);
                                await loadPorts();
                              } catch (e) {
                                setPortMsg(e instanceof Error ? e.message : String(e));
                              }
                            }}
                            className={`inline-flex cursor-pointer items-center gap-1 rounded px-2 py-0.5 text-[10.5px] ${
                              armed
                                ? 'bg-red-600 text-white'
                                : 'border border-red-500/40 text-red-500'
                            }`}
                          >
                            <Trash2 className="h-3 w-3" /> {armed ? '确认终止' : '释放'}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
          </div>
        </div>
      </div>
    </div>
  );
}
