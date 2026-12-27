import { useEffect, useRef, useState } from 'react';
import { FitAddon } from '@xterm/addon-fit';
import { SearchAddon } from '@xterm/addon-search';
import { WebglAddon } from '@xterm/addon-webgl';
import { Terminal as XTerm } from '@xterm/xterm';
import '@xterm/xterm/css/xterm.css';
import { ChevronDown, ChevronUp, FolderTree, Search, ShieldAlert, X } from 'lucide-react';
import { useI18n } from '../../i18n';
import {
  MAX_BYTES_PER_FRAME,
  MAX_PENDING_RENDER_BYTES,
  trimPendingByteQueue,
} from './sshPerfUtils';
import { base64ToBytes, sshTransport } from './sshTransport';
import { detectClientShortcuts } from './sshTypes';

export interface SshTerminalPaneProps {
  hostId: string;
  hostLabel: string;
  loopback?: boolean;
  onToggleSftp?: () => void;
  onProposeReview: (command: string) => void;
}

export function SshTerminalPane({
  hostId,
  hostLabel,
  loopback = false,
  onToggleSftp,
  onProposeReview,
}: SshTerminalPaneProps) {
  const { t } = useI18n();
  const mountRef = useRef<HTMLDivElement>(null);
  const searchAddonRef = useRef<SearchAddon | null>(null);
  const webglRef = useRef<WebglAddon | null>(null);
  const ptyRef = useRef<{
    sendInput: (text: string) => void;
    resize: (cols: number, rows: number) => void;
    close: () => void;
  } | null>(null);

  const [autoCopy, setAutoCopy] = useState(true);
  const autoCopyRef = useRef(true);
  autoCopyRef.current = autoCopy;

  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [quickCmd, setQuickCmd] = useState('');
  const [rendererMode, setRendererMode] = useState<'webgl' | 'canvas'>('canvas');
  const [droppedCount, setDroppedCount] = useState(0);
  const shortcuts = detectClientShortcuts();

  useEffect(() => {
    const el = mountRef.current;
    if (!el) return;

    const styles = getComputedStyle(document.documentElement);
    const bg = styles.getPropertyValue('--mo-bg-canvas').trim() || '#101214';
    const fg = styles.getPropertyValue('--mo-fg-primary').trim() || '#e6e8ec';
    const isLight = bg.toLowerCase().startsWith('#f') || bg.toLowerCase().startsWith('rgb(25') || bg.toLowerCase().startsWith('rgb(24');

    const term = new XTerm({
      cursorBlink: true,
      fontSize: 13,
      fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
      theme: {
        background: isLight ? '#18181b' : bg,
        foreground: isLight ? '#f4f4f5' : fg,
        cursor: '#10b981',
        selectionBackground: 'rgba(16, 185, 129, 0.3)',
      },
      scrollback: 5000,
    });

    const fitAddon = new FitAddon();
    const searchAddon = new SearchAddon();
    searchAddonRef.current = searchAddon;
    term.loadAddon(fitAddon);
    term.loadAddon(searchAddon);
    term.open(el);

    try {
      const webgl = new WebglAddon();
      webgl.onContextLoss(() => {
        try {
          webgl.dispose();
        } catch {
          // ignore already disposed context
        }
        if (webglRef.current === webgl) {
          webglRef.current = null;
        }
        setRendererMode('canvas');
      });
      term.loadAddon(webgl);
      webglRef.current = webgl;
      setRendererMode('webgl');
    } catch {
      webglRef.current = null;
      setRendererMode('canvas');
    }

    try {
      fitAddon.fit();
    } catch {
      // wait for ResizeObserver
    }

    let cancelled = false;
    const decoder = new TextDecoder('utf-8', { fatal: false });
    const pendingChunks: Uint8Array[] = [];
    let pendingBytes = 0;
    let rafId: number | null = null;
    let localDropped = 0;
    let lastReportedDropped = 0;

    const flushFrame = () => {
      rafId = null;
      if (cancelled || pendingChunks.length === 0) return;

      const textParts: string[] = [];
      let drained = 0;
      while (pendingChunks.length > 0 && drained < MAX_BYTES_PER_FRAME) {
        const chunk = pendingChunks[0];
        if (drained > 0 && drained + chunk.byteLength > MAX_BYTES_PER_FRAME) {
          break;
        }
        pendingChunks.shift();
        pendingBytes -= chunk.byteLength;
        drained += chunk.byteLength;
        textParts.push(decoder.decode(chunk, { stream: true }));
      }
      if (textParts.length > 0) {
        term.write(textParts.join(''));
      }
      if (pendingChunks.length > 0) {
        rafId = window.requestAnimationFrame(flushFrame);
      }
    };

    const enqueueChunk = (bytes: Uint8Array, backendDropped = 0) => {
      pendingChunks.push(bytes);
      pendingBytes += bytes.byteLength;
      if (pendingBytes > MAX_PENDING_RENDER_BYTES) {
        const trimmed = trimPendingByteQueue(pendingChunks, pendingBytes, MAX_PENDING_RENDER_BYTES);
        pendingBytes = trimmed.totalBytes;
        localDropped += trimmed.droppedChunks;
      }
      const totalDropped = localDropped + backendDropped;
      if (totalDropped !== lastReportedDropped) {
        lastReportedDropped = totalDropped;
        setDroppedCount(totalDropped);
      }
      if (rafId === null) {
        rafId = window.requestAnimationFrame(flushFrame);
      }
    };

    void sshTransport
      .openPtyStream({
        hostId,
        cols: term.cols || 100,
        rows: term.rows || 30,
        loopback,
        onBatch: (batch) => {
          if (cancelled) return;
          try {
            const raw = base64ToBytes(batch.dataBase64);
            enqueueChunk(raw, batch.droppedChunks ?? 0);
          } catch {
            // ignore bad base64 chunk
          }
        },
        onClose: () => {
          if (!cancelled) {
            term.writeln('\r\n\x1b[33m[session closed]\x1b[0m');
          }
        },
      })
      .then((handle) => {
        if (cancelled) {
          handle.close();
          return;
        }
        ptyRef.current = handle;
      })
      .catch((err) => {
        if (!cancelled) {
          term.writeln(`\x1b[31m[connection error] ${String(err)}\x1b[0m`);
        }
      });

    const dataSub = term.onData((data) => {
      ptyRef.current?.sendInput(data);
    });

    const selSub = term.onSelectionChange(() => {
      if (!autoCopyRef.current) return;
      const sel = term.getSelection();
      if (sel && navigator.clipboard?.writeText) {
        void navigator.clipboard.writeText(sel).catch(() => undefined);
      }
    });

    const handleContextMenu = (e: MouseEvent) => {
      e.preventDefault();
      if (navigator.clipboard?.readText) {
        void navigator.clipboard
          .readText()
          .then((txt) => {
            if (txt) ptyRef.current?.sendInput(txt);
          })
          .catch(() => undefined);
      }
    };
    el.addEventListener('contextmenu', handleContextMenu);

    const handleKeyDown = (e: KeyboardEvent) => {
      const mod = shortcuts.isMac ? e.metaKey : e.ctrlKey && e.shiftKey;
      if (mod && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        setSearchOpen(true);
      }
    };
    el.addEventListener('keydown', handleKeyDown);

    let resizeTimer: number | null = null;
    const ro = new ResizeObserver(() => {
      if (resizeTimer !== null) window.clearTimeout(resizeTimer);
      resizeTimer = window.setTimeout(() => {
        try {
          fitAddon.fit();
          ptyRef.current?.resize(term.cols, term.rows);
        } catch {
          // ignore transient hidden container resize
        }
      }, 50);
    });
    ro.observe(el);

    return () => {
      cancelled = true;
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      pendingChunks.length = 0;
      pendingBytes = 0;
      if (resizeTimer !== null) window.clearTimeout(resizeTimer);
      ro.disconnect();
      el.removeEventListener('contextmenu', handleContextMenu);
      el.removeEventListener('keydown', handleKeyDown);
      dataSub.dispose();
      selSub.dispose();
      ptyRef.current?.close();
      ptyRef.current = null;
      searchAddonRef.current = null;
      if (webglRef.current) {
        try {
          webglRef.current.dispose();
        } catch {
          // ignore
        }
        webglRef.current = null;
      }
      term.dispose();
    };
  }, [hostId, loopback, shortcuts.isMac]);

  const handleSubmitQuick = () => {
    const cmd = quickCmd.trim();
    if (!cmd) return;
    onProposeReview(cmd);
    setQuickCmd('');
  };

  return (
    <div
      data-testid="ssh-terminal-pane"
      className="flex h-full min-h-0 flex-1 flex-col overflow-hidden rounded-xl border"
      style={{ borderColor: 'var(--mo-border-default)', backgroundColor: '#18181b' }}
    >
      {/* Terminal Header Bar */}
      <div
        className="flex items-center justify-between gap-2 border-b px-3 py-1.5 text-[11px]"
        style={{
          borderColor: 'rgba(255,255,255,0.08)',
          backgroundColor: 'rgba(255,255,255,0.03)',
          color: '#d4d4d8',
        }}
      >
        <div className="flex min-w-0 flex-1 items-center gap-2 overflow-hidden">
          <span className="h-2 w-2 shrink-0 rounded-full bg-emerald-400" />
          <span className="truncate font-mono font-medium">{hostLabel}</span>
          <span className="hidden shrink-0 rounded bg-white/10 px-1.5 py-0.5 text-[10px] uppercase opacity-75 sm:inline-flex">
            {rendererMode}
          </span>
          {loopback && (
            <span className="hidden shrink-0 rounded bg-sky-500/20 px-1.5 py-0.5 text-[10px] text-sky-300 md:inline-flex">
              loopback
            </span>
          )}
          {droppedCount > 0 && (
            <span className="shrink-0 rounded bg-amber-500/20 px-1.5 py-0.5 font-mono text-[10px] text-amber-300">
              -{droppedCount}
            </span>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-2 whitespace-nowrap">
          <label className="hidden shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap sm:inline-flex">
            <input
              type="checkbox"
              checked={autoCopy}
              onChange={(e) => setAutoCopy(e.target.checked)}
            />
            <span>{t('ssh.term.selectCopy')}</span>
          </label>
          <button
            type="button"
            onClick={() => setSearchOpen((v) => !v)}
            className="inline-flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded hover:bg-white/10"
            title={t('ssh.term.search')}
          >
            <Search className="h-3.5 w-3.5" />
          </button>
          {onToggleSftp && (
            <button
              type="button"
              onClick={onToggleSftp}
              className="inline-flex h-6 shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded border border-white/15 px-2 hover:bg-white/10"
            >
              <FolderTree className="h-3 w-3 shrink-0" />
              <span>{t('ssh.term.sftpToggle')}</span>
            </button>
          )}
        </div>
      </div>

      {/* Floating Search Bar */}
      {searchOpen && (
        <div className="flex items-center gap-1.5 border-b border-white/10 bg-zinc-900 px-3 py-1.5 text-xs text-zinc-200">
          <Search className="h-3.5 w-3.5 opacity-60" />
          <input
            autoFocus
            value={searchQuery}
            onChange={(e) => {
              setSearchQuery(e.target.value);
              if (e.target.value) searchAddonRef.current?.findNext(e.target.value);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                if (e.shiftKey) searchAddonRef.current?.findPrevious(searchQuery);
                else searchAddonRef.current?.findNext(searchQuery);
              } else if (e.key === 'Escape') {
                setSearchOpen(false);
              }
            }}
            placeholder={t('ssh.term.search')}
            className="min-w-0 flex-1 bg-transparent outline-none"
          />
          <button
            type="button"
            onClick={() => searchAddonRef.current?.findPrevious(searchQuery)}
            className="cursor-pointer rounded p-0.5 hover:bg-white/10"
          >
            <ChevronUp className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => searchAddonRef.current?.findNext(searchQuery)}
            className="cursor-pointer rounded p-0.5 hover:bg-white/10"
          >
            <ChevronDown className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setSearchOpen(false)}
            className="cursor-pointer rounded p-0.5 hover:bg-white/10"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* xterm.js Canvas */}
      <div ref={mountRef} className="min-h-0 flex-1 p-1.5" />

      {/* Guarded Command Submission Bar */}
      <div className="flex items-center gap-2 border-t border-white/10 bg-zinc-900/90 px-3 py-2 text-xs">
        <ShieldAlert className="h-3.5 w-3.5 shrink-0 text-amber-400" />
        <input
          value={quickCmd}
          onChange={(e) => setQuickCmd(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') handleSubmitQuick();
          }}
          placeholder={t('ssh.term.quickCmd')}
          className="min-w-0 flex-1 bg-transparent font-mono text-zinc-100 outline-none placeholder:text-zinc-500"
        />
        <button
          type="button"
          disabled={!quickCmd.trim()}
          onClick={handleSubmitQuick}
          className="inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-full bg-amber-500/20 px-3 text-[11px] font-medium text-amber-300 hover:bg-amber-500/30 disabled:opacity-40"
        >
          <span>{t('ssh.term.reviewRun')}</span>
        </button>
      </div>
    </div>
  );
}
