import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronDown,
  GitBranch,
  Loader2,
  Plus,
  Search,
} from 'lucide-react';
import { useI18n } from '../../i18n';
import { UiProcessLoader } from '../../components/ui';
import {
  checkoutGitBranch,
  fetchGitBranches,
  isAbortError,
  type BranchEntry,
} from './gitStudioApi';

export interface GitBranchPickerProps {
  rootPath: string;
  currentBranch?: string;
  headOid?: string;
  detached?: boolean;
  ahead?: number;
  behind?: number;
  onSwitched: () => Promise<void> | void;
  onNotify: (msg: string, isError?: boolean) => void;
}

export function GitBranchPicker({
  rootPath,
  currentBranch,
  headOid,
  detached = false,
  ahead = 0,
  behind = 0,
  onSwitched,
  onNotify,
}: GitBranchPickerProps) {
  const { t } = useI18n();
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);
  const createInputRef = useRef<HTMLInputElement | null>(null);

  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [switching, setSwitching] = useState<string | null>(null);
  const [branches, setBranches] = useState<BranchEntry[]>([]);
  const [query, setQuery] = useState('');
  const [creatingOpen, setCreatingOpen] = useState(false);
  const [newBranchName, setNewBranchName] = useState('');
  const [coords, setCoords] = useState<{ top: number; left: number; width: number }>({
    top: 56,
    left: 16,
    width: 268,
  });

  useEffect(() => {
    if (!open || !rootPath) return;
    const ctrl = new AbortController();
    setQuery('');
    setCreatingOpen(false);
    setNewBranchName('');
    setLoading(true);
    fetchGitBranches(rootPath, { localOnly: true, signal: ctrl.signal })
      .then((res) => {
        if (!ctrl.signal.aborted) setBranches(res.localBranches);
      })
      .catch((err) => {
        if (!ctrl.signal.aborted && !isAbortError(err)) {
          onNotify(err instanceof Error ? err.message : String(err), true);
        }
      })
      .finally(() => {
        if (!ctrl.signal.aborted) setLoading(false);
      });
    requestAnimationFrame(() => searchRef.current?.focus());
    return () => ctrl.abort();
  }, [open, rootPath, onNotify]);

  useEffect(() => {
    if (creatingOpen) {
      requestAnimationFrame(() => createInputRef.current?.focus());
    }
  }, [creatingOpen]);

  useLayoutEffect(() => {
    if (!open) return;
    const reposition = () => {
      const anchor = triggerRef.current;
      if (!anchor) return;
      const vw = window.innerWidth;
      const width = Math.min(276, Math.max(220, vw - 24));
      const rect = anchor.getBoundingClientRect();
      const left = Math.max(12, Math.min(vw - width - 12, rect.left));
      setCoords({ top: rect.bottom + 6, left, width });
    };
    reposition();
    window.addEventListener('resize', reposition);
    window.addEventListener('scroll', reposition, true);
    return () => {
      window.removeEventListener('resize', reposition);
      window.removeEventListener('scroll', reposition, true);
    };
  }, [open, branches.length, creatingOpen]);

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
      if (creatingOpen) setCreatingOpen(false);
      else setOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown, true);
    };
  }, [open, creatingOpen]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return branches;
    return branches.filter((b) => b.name.toLowerCase().includes(q));
  }, [branches, query]);

  const handleCheckout = async (name: string, create = false) => {
    if (!rootPath || switching) return;
    setSwitching(name);
    try {
      await checkoutGitBranch(rootPath, name, create);
      onNotify(
        create
          ? t('gitStudio.log.branchCreated', { name })
          : t('gitStudio.log.checkedOut', { name }),
      );
      setOpen(false);
      await onSwitched();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), true);
    } finally {
      setSwitching(null);
    }
  };

  const label = detached ? headOid?.slice(0, 8) ?? 'HEAD' : currentBranch ?? 'HEAD';

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        data-testid="git-branch-picker-trigger"
        onClick={() => setOpen((v) => !v)}
        className="mo-hover hidden h-8 max-w-[190px] shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 font-mono text-[11.5px] transition-colors sm:inline-flex"
        style={{
          backgroundColor: open ? 'var(--mo-bg-elevated)' : 'var(--mo-bg-surface)',
          borderColor: 'var(--mo-border-default)',
          color: 'var(--mo-fg-secondary)',
        }}
        title={t('gitStudio.branchPicker.switchBranch')}
        aria-expanded={open}
      >
        <GitBranch className="h-3.5 w-3.5 shrink-0 opacity-75" />
        <span className="min-w-0 truncate font-medium" style={{ color: 'var(--mo-fg-primary)' }}>
          {label}
        </span>
        {ahead > 0 && (
          <span className="inline-flex shrink-0 items-center gap-0.5 text-[10px] text-emerald-500">
            <ArrowUp className="h-2.5 w-2.5" />
            {ahead}
          </span>
        )}
        {behind > 0 && (
          <span className="inline-flex shrink-0 items-center gap-0.5 text-[10px] text-amber-500">
            <ArrowDown className="h-2.5 w-2.5" />
            {behind}
          </span>
        )}
        <ChevronDown
          className={`h-3 w-3 shrink-0 opacity-55 transition-transform ${open ? 'rotate-180' : ''}`}
        />
      </button>

      {open &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={popoverRef}
            data-testid="git-branch-picker-popover"
            className="fixed z-50 flex flex-col overflow-hidden rounded-xl border shadow-2xl"
            style={{
              top: `${coords.top}px`,
              left: `${coords.left}px`,
              width: `${coords.width}px`,
              maxHeight: '360px',
              backgroundColor: 'var(--mo-bg-canvas)',
              borderColor: 'var(--mo-border-default)',
              boxShadow: '0 20px 50px rgba(0, 0, 0, 0.36)',
            }}
          >
            <div className="shrink-0 p-2 pb-1.5">
              <div
                className="flex h-7 items-center gap-1.5 rounded-lg border px-2 transition-colors focus-within:border-emerald-500/60"
                style={{
                  backgroundColor: 'var(--mo-bg-surface)',
                  borderColor: 'var(--mo-border-default)',
                }}
              >
                <Search className="h-3 w-3 shrink-0" style={{ color: 'var(--mo-fg-muted)' }} />
                <input
                  ref={searchRef}
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={t('gitStudio.branchPicker.searchPlaceholder')}
                  className="min-w-0 flex-1 bg-transparent text-[11.5px] outline-none"
                  style={{ color: 'var(--mo-fg-primary)' }}
                />
              </div>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto px-1.5 pb-1.5">
              {loading ? (
                <div className="flex items-center justify-center py-6">
                  <UiProcessLoader variant="inline" title={t('gitStudio.common.loading')} />
                </div>
              ) : filtered.length === 0 ? (
                <div className="py-5 text-center text-[11.5px]" style={{ color: 'var(--mo-fg-muted)' }}>
                  {t('gitStudio.branchPicker.empty')}
                </div>
              ) : (
                filtered.map((b) => (
                  <button
                    key={b.fullRef}
                    type="button"
                    disabled={Boolean(switching)}
                    onClick={() => {
                      if (b.isCurrent) setOpen(false);
                      else void handleCheckout(b.name, false);
                    }}
                    className="mo-hover flex w-full cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs disabled:opacity-55"
                    style={{
                      backgroundColor: b.isCurrent ? 'rgba(16, 185, 129, 0.08)' : 'transparent',
                      color: 'var(--mo-fg-primary)',
                    }}
                  >
                    <GitBranch
                      className="h-3.5 w-3.5 shrink-0"
                      style={{ color: b.isCurrent ? '#10b981' : 'var(--mo-fg-muted)' }}
                    />
                    <span className="min-w-0 flex-1 truncate font-mono text-[11.5px]">
                      {b.name}
                    </span>
                    {switching === b.name ? (
                      <Loader2 className="h-3 w-3 shrink-0 animate-spin" />
                    ) : b.isCurrent ? (
                      <Check className="h-3.5 w-3.5 shrink-0 text-emerald-500" />
                    ) : null}
                  </button>
                ))
              )}
            </div>

            <div
              className="shrink-0 border-t p-1.5"
              style={{
                borderColor: 'var(--mo-border-default)',
                backgroundColor: 'var(--mo-bg-surface)',
              }}
            >
              {creatingOpen ? (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const name = newBranchName.trim();
                    if (name) void handleCheckout(name, true);
                  }}
                  className="flex items-center gap-1.5 px-0.5"
                >
                  <input
                    ref={createInputRef}
                    value={newBranchName}
                    onChange={(e) => setNewBranchName(e.target.value)}
                    placeholder="feat/new-branch"
                    className="h-7 min-w-0 flex-1 rounded-md border bg-transparent px-2 font-mono text-[11px] outline-none"
                    style={{ borderColor: 'var(--mo-border-default)', color: 'var(--mo-fg-primary)' }}
                  />
                  <button
                    type="submit"
                    disabled={!newBranchName.trim() || Boolean(switching)}
                    className="h-7 cursor-pointer rounded-md px-2 text-[11px] font-semibold disabled:opacity-45"
                    style={{ backgroundColor: 'var(--mo-send-bg)', color: 'var(--mo-send-fg)' }}
                  >
                    {t('gitStudio.common.open')}
                  </button>
                </form>
              ) : (
                <button
                  type="button"
                  onClick={() => setCreatingOpen(true)}
                  className="mo-hover flex w-full cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs font-medium"
                  style={{ color: 'var(--mo-fg-primary)' }}
                >
                  <Plus className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--mo-fg-secondary)' }} />
                  <span>{t('gitStudio.log.newBranch')}</span>
                </button>
              )}
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
