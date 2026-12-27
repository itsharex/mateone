import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Camera,
  Moon,
  Power,
  RefreshCw,
  RotateCw,
  Send,
  Terminal,
  Zap,
} from 'lucide-react';
import { useI18n } from '../../i18n';
import { UiInput, UiModal } from '../../components/ui';
import {
  remoteAccessApi,
  remoteTerminalWsUrl,
  type DesktopSnapshot,
  type PowerChallenge,
} from './remoteAccessApi';

function stripAnsi(text: string): string {
  // Strip OSC (]2;...\x07 or ST) and CSI ([?1h, [32m, etc.) control sequences
  return text
    .replace(/\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)/g, '')
    .replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, '')
    .replace(/\u001b[=>]/g, '');
}

export function RemoteTerminalModal({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const [lines, setLines] = useState('');
  const [cmd, setCmd] = useState('');
  const [status, setStatus] = useState<'connecting' | 'connected' | 'closed' | 'error'>('connecting');
  const wsRef = useRef<WebSocket | null>(null);
  const preRef = useRef<HTMLPreElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setLines('');
    setStatus('connecting');
    const ws = new WebSocket(remoteTerminalWsUrl());
    wsRef.current = ws;

    ws.onopen = () => setStatus('connected');
    ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(String(ev.data)) as {
          type?: string;
          data?: string;
          shell?: string;
          reason?: string;
        };
        if (msg.type === 'ready') {
          setLines((prev) => `${prev}[Connected: ${msg.shell ?? 'shell'}]\n`);
        } else if (msg.type === 'output' && msg.data) {
          const clean = stripAnsi(msg.data);
          if (clean) {
            setLines((prev) => (prev + clean).slice(-60000));
          }
        } else if (msg.type === 'closed') {
          setStatus('closed');
          setLines((prev) => `${prev}\n[${t('remote.terminal.closedByHost')}]\n`);
        } else if (msg.type === 'error' && msg.data) {
          setStatus('error');
          setLines((prev) => `${prev}\n${stripAnsi(msg.data ?? '')}\n`);
        }
      } catch {
        setLines((prev) => (prev + stripAnsi(String(ev.data))).slice(-60000));
      }
    };
    ws.onerror = () => setStatus('error');
    ws.onclose = () => setStatus((cur) => (cur === 'error' ? 'error' : 'closed'));

    return () => {
      ws.close();
      wsRef.current = null;
    };
  }, [open, t]);

  useEffect(() => {
    if (preRef.current) {
      preRef.current.scrollTop = preRef.current.scrollHeight;
    }
  }, [lines]);

  const sendCommand = (e: React.FormEvent) => {
    e.preventDefault();
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    ws.send(JSON.stringify({ type: 'input', data: `${cmd}\n` }));
    setCmd('');
  };

  return (
    <UiModal
      open={open}
      onClose={onClose}
      title={t('remote.terminal.title')}
      size="lg"
    >
      <div data-testid="remote-terminal-modal" className="space-y-3 text-xs">
        <div className="flex items-center justify-between">
          <span className="inline-flex items-center gap-1.5" style={{ color: 'var(--mo-fg-muted)' }}>
            <Terminal className="h-3.5 w-3.5" />
            {status === 'connected'
              ? t('remote.terminal.connected')
              : status === 'connecting'
                ? t('remote.terminal.connecting')
                : t('remote.terminal.disconnected')}
          </span>
        </div>
        <pre
          ref={preRef}
          data-testid="remote-terminal-output"
          className="h-80 overflow-auto whitespace-pre-wrap break-all rounded-xl border bg-neutral-950 p-3 font-mono text-[11px] text-emerald-300"
          style={{ borderColor: 'var(--mo-border-default)' }}
        >
          {lines || t('remote.terminal.waitingOutput')}
        </pre>
        <form onSubmit={sendCommand} className="flex gap-2">
          <UiInput
            data-testid="remote-terminal-input"
            value={cmd}
            onChange={(e) => setCmd(e.target.value)}
            placeholder={t('remote.terminal.inputPlaceholder')}
            className="flex-1 font-mono text-xs"
            autoFocus
          />
          <button
            data-testid="remote-terminal-send"
            type="submit"
            disabled={status !== 'connected'}
            className="inline-flex h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg px-3.5 text-xs font-medium disabled:opacity-50"
            style={{ backgroundColor: 'var(--mo-send-bg)', color: 'var(--mo-send-fg)' }}
          >
            <Send className="h-3.5 w-3.5" />
            {t('remote.terminal.run')}
          </button>
        </form>
      </div>
    </UiModal>
  );
}

export function RemoteDesktopModal({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const [snap, setSnap] = useState<DesktopSnapshot | null>(null);
  const [busy, setBusy] = useState(false);
  const [autoRefresh, setAutoRefresh] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const capture = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      const next = await remoteAccessApi.desktopSnapshot();
      setSnap(next);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setError(
        msg.includes('SCREEN_RECORDING_PERMISSION')
          ? t('remote.desktop.permissionHint')
          : msg,
      );
    } finally {
      setBusy(false);
    }
  }, [t]);

  useEffect(() => {
    if (!open) return;
    void capture();
  }, [open, capture]);

  useEffect(() => {
    if (!open || !autoRefresh) return;
    const id = window.setInterval(() => void capture(), 3000);
    return () => window.clearInterval(id);
  }, [open, autoRefresh, capture]);

  return (
    <UiModal
      open={open}
      onClose={onClose}
      title={t('remote.desktop.title')}
      size="lg"
    >
      <div className="space-y-3 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label className="inline-flex cursor-pointer items-center gap-2">
            <input
              type="checkbox"
              checked={autoRefresh}
              onChange={(e) => setAutoRefresh(e.target.checked)}
            />
            <span>{t('remote.desktop.autoRefresh')}</span>
          </label>
          <button
            type="button"
            disabled={busy}
            onClick={() => void capture()}
            className="mo-hover inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border px-3 text-xs font-medium disabled:opacity-50"
            style={{ borderColor: 'var(--mo-border-default)' }}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${busy ? 'animate-spin' : ''}`} />
            {t('remote.desktop.captureNow')}
          </button>
        </div>

        {error && (
          <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-700 dark:text-amber-300">
            {error}
          </div>
        )}

        <div
          className="flex min-h-[260px] items-center justify-center overflow-hidden rounded-2xl border p-2"
          style={{ backgroundColor: 'var(--mo-bg-surface)', borderColor: 'var(--mo-border-default)' }}
        >
          {snap ? (
            <img
              src={`data:${snap.mimeType};base64,${snap.base64Data}`}
              alt={t('remote.desktop.title')}
              className="max-h-[420px] w-full rounded-xl object-contain"
            />
          ) : (
            <div className="flex flex-col items-center gap-2 text-center" style={{ color: 'var(--mo-fg-muted)' }}>
              <Camera className="h-7 w-7 opacity-60" />
              <span>{busy ? t('remote.desktop.capturing') : t('remote.desktop.empty')}</span>
            </div>
          )}
        </div>
      </div>
    </UiModal>
  );
}

export function RemotePowerWolModal({
  open,
  powerAllowed,
  onClose,
}: {
  open: boolean;
  powerAllowed: boolean;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const [mac, setMac] = useState('');
  const [broadcast, setBroadcast] = useState('255.255.255.255');
  const [challenge, setChallenge] = useState<PowerChallenge | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const handleWol = async () => {
    if (!mac.trim()) return;
    setBusy(true);
    setNotice(null);
    try {
      const res = await remoteAccessApi.sendWol(mac.trim(), broadcast.trim());
      setNotice(t('remote.power.wolSent', { target: res.target }));
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const requestAction = async (action: 'sleep' | 'restart' | 'shutdown') => {
    setBusy(true);
    setNotice(null);
    try {
      const ch = await remoteAccessApi.powerChallenge(action);
      setChallenge(ch);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const confirmAction = async (dryRun: boolean) => {
    if (!challenge) return;
    setBusy(true);
    setNotice(null);
    try {
      const res = await remoteAccessApi.powerExecute(challenge.challengeId, challenge.action, dryRun);
      setChallenge(null);
      setNotice(res.message);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <UiModal
      open={open}
      onClose={() => {
        setChallenge(null);
        onClose();
      }}
      title={t('remote.power.modalTitle')}
      size="md"
    >
      <div className="space-y-4 text-xs">
        {/* Wake-on-LAN (always available) */}
        <div
          className="space-y-2.5 rounded-2xl border p-4"
          style={{ backgroundColor: 'var(--mo-bg-surface)', borderColor: 'var(--mo-border-default)' }}
        >
          <div className="flex items-center gap-1.5 font-semibold">
            <Zap className="h-4 w-4 text-amber-500" />
            {t('remote.power.wolTitle')}
          </div>
          <p className="text-[11px]" style={{ color: 'var(--mo-fg-muted)' }}>
            {t('remote.power.wolDesc')}
          </p>
          <div className="grid gap-2 sm:grid-cols-2">
            <UiInput
              value={mac}
              onChange={(e) => setMac(e.target.value)}
              placeholder="AA:BB:CC:DD:EE:FF"
              className="font-mono"
            />
            <UiInput
              value={broadcast}
              onChange={(e) => setBroadcast(e.target.value)}
              placeholder="255.255.255.255"
              className="font-mono"
            />
          </div>
          <button
            type="button"
            disabled={busy || !mac.trim()}
            onClick={() => void handleWol()}
            className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full px-4 text-xs font-medium disabled:opacity-50"
            style={{ backgroundColor: 'var(--mo-send-bg)', color: 'var(--mo-send-fg)' }}
          >
            <Zap className="h-3.5 w-3.5" />
            {t('remote.power.sendWolBtn')}
          </button>
        </div>

        {/* Power Control (requires toggle + 2-step confirmation) */}
        <div
          className="space-y-3 rounded-2xl border p-4"
          style={{ backgroundColor: 'var(--mo-bg-surface)', borderColor: 'var(--mo-border-default)' }}
        >
          <div className="font-semibold">{t('remote.power.controlTitle')}</div>
          {!powerAllowed ? (
            <p className="text-[11px]" style={{ color: 'var(--mo-fg-muted)' }}>
              {t('remote.power.toggleRequired')}
            </p>
          ) : (
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => void requestAction('sleep')}
                className="mo-hover inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border px-3.5 text-xs font-medium"
                style={{ borderColor: 'var(--mo-border-default)' }}
              >
                <Moon className="h-3.5 w-3.5" />
                {t('remote.power.sleep')}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void requestAction('restart')}
                className="mo-hover inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border px-3.5 text-xs font-medium text-amber-600 dark:text-amber-400"
                style={{ borderColor: 'var(--mo-border-default)' }}
              >
                <RotateCw className="h-3.5 w-3.5" />
                {t('remote.power.restart')}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void requestAction('shutdown')}
                className="mo-hover inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border px-3.5 text-xs font-medium text-red-500"
                style={{ borderColor: 'var(--mo-border-default)' }}
              >
                <Power className="h-3.5 w-3.5" />
                {t('remote.power.shutdown')}
              </button>
            </div>
          )}

          {challenge && (
            <div className="space-y-2 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3">
              <div className="font-medium text-amber-700 dark:text-amber-300">
                {t('remote.power.confirmPrompt', { action: challenge.action })}
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void confirmAction(true)}
                  className="mo-hover h-7 cursor-pointer rounded-full border px-3 text-[11px]"
                  style={{ borderColor: 'var(--mo-border-default)' }}
                >
                  {t('remote.power.dryRunBtn')}
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void confirmAction(false)}
                  className="h-7 cursor-pointer rounded-full bg-red-600 px-3 text-[11px] font-medium text-white hover:bg-red-700"
                >
                  {t('remote.power.confirmExecuteBtn')}
                </button>
                <button
                  type="button"
                  onClick={() => setChallenge(null)}
                  className="h-7 cursor-pointer rounded-full px-2.5 text-[11px] opacity-70"
                >
                  {t('common.cancel')}
                </button>
              </div>
            </div>
          )}
        </div>

        {notice && (
          <div
            className="rounded-xl border px-3 py-2 text-[11px]"
            style={{ backgroundColor: 'var(--mo-bg-surface)', borderColor: 'var(--mo-border-default)' }}
          >
            {notice}
          </div>
        )}
      </div>
    </UiModal>
  );
}
