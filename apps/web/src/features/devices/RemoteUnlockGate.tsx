import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { KeyRound, Laptop, LogOut, PauseCircle, RefreshCw, ShieldCheck } from 'lucide-react';
import { getRemoteGatewayHint, isRemoteGatewaySession } from '../../lib/connection';
import { normalizeSupportedLocale, useI18n } from '../../i18n';
import { UiInput } from '../../components/ui';

interface GwAuthStatus {
  authenticated: boolean;
  remoteControlEnabled: boolean;
  deviceId: string;
  deviceName: string;
  peerId?: string | null;
  peerName?: string | null;
}

function inferBrowserPeerName(): string {
  if (typeof navigator === 'undefined') return 'Remote-Browser';
  const ua = navigator.userAgent;
  if (/iPhone/i.test(ua)) return 'iPhone-Browser';
  if (/iPad/i.test(ua)) return 'iPad-Browser';
  if (/Android/i.test(ua)) return 'Android-Browser';
  if (/Mac/i.test(ua)) return 'Mac-Browser';
  if (/Windows/i.test(ua)) return 'Windows-Browser';
  return 'Remote-Browser';
}

export function RemoteUnlockGate({ children }: { children: ReactNode }) {
  const { t, setLocale } = useI18n();
  const isGateway = isRemoteGatewaySession();
  const hint = getRemoteGatewayHint();

  const [status, setStatus] = useState<GwAuthStatus | null>(null);
  const [loading, setLoading] = useState(isGateway);
  const [mode, setMode] = useState<'code' | 'token'>('code');
  const [code, setCode] = useState(() => {
    if (typeof window === 'undefined') return '';
    const pair = new URLSearchParams(window.location.search).get('pair');
    return pair ? pair.replace(/\D/g, '').slice(0, 6) : '';
  });
  const [token, setToken] = useState('');
  const [deviceName, setDeviceName] = useState(() => inferBrowserPeerName());
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const checkStatus = useCallback(async () => {
    if (!isGateway) return;
    setLoading(true);
    try {
      const res = await fetch('/_gw/auth/status');
      const data = (await res.json()) as GwAuthStatus;
      setStatus(data);
    } catch {
      setError(t('remote.gate.unreachable'));
    } finally {
      setLoading(false);
    }
  }, [isGateway, t]);

  useEffect(() => {
    if (!isGateway) return;
    void checkStatus();
  }, [isGateway, checkStatus]);

  if (!isGateway) return <>{children}</>;

  const handleClaim = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const payload =
        mode === 'code'
          ? { code: code.replace(/\s+/g, ''), deviceName: deviceName.trim(), platform: 'web' }
          : { accessToken: token.trim(), deviceName: deviceName.trim(), platform: 'web' };
      const res = await fetch('/_gw/auth/claim', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: string };
        setError(
          res.status === 429 || err.error === 'RATE_LIMITED'
            ? t('remote.gate.rateLimited')
            : err.error === 'INVALID_OR_EXPIRED_PAIR_CODE'
              ? t('remote.gate.invalidCode')
              : t('remote.gate.invalidToken'),
        );
        return;
      }
      // Sync host locale immediately so the unlocked workspace matches the home computer
      try {
        const appRes = await fetch('/_gw/runtime/v1/local-store/appearance');
        if (appRes.ok) {
          const prefs = (await appRes.json()) as { locale?: string | null };
          const hostLocale = normalizeSupportedLocale(prefs?.locale);
          if (hostLocale) {
            setLocale(hostLocale);
          }
        }
      } catch {
        // non-fatal
      }
      await checkStatus();
    } catch {
      setError(t('remote.gate.unreachable'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleLogout = async () => {
    await fetch('/_gw/auth/logout', { method: 'POST' }).catch(() => undefined);
    setCode('');
    setToken('');
    await checkStatus();
  };

  if (loading && !status) {
    return (
      <div
        className="flex min-h-screen items-center justify-center text-xs"
        style={{ backgroundColor: 'var(--mo-bg-canvas)', color: 'var(--mo-fg-muted)' }}
      >
        {t('remote.gate.checking')}
      </div>
    );
  }

  if (status?.authenticated && !status.remoteControlEnabled) {
    return (
      <div
        className="flex min-h-screen items-center justify-center p-6"
        style={{ backgroundColor: 'var(--mo-bg-canvas)' }}
      >
        <div
          className="w-full max-w-md space-y-4 rounded-2xl border p-6 text-center"
          style={{
            backgroundColor: 'var(--mo-composer-bg)',
            borderColor: 'var(--mo-border-default)',
          }}
        >
          <PauseCircle className="mx-auto h-9 w-9 text-amber-500" />
          <div className="text-base font-semibold">{t('remote.gate.pausedTitle')}</div>
          <p className="text-xs" style={{ color: 'var(--mo-fg-muted)' }}>
            {t('remote.gate.pausedDesc', { name: status.deviceName || hint?.deviceName || 'Home' })}
          </p>
          <div className="flex items-center justify-center gap-2 pt-2">
            <button
              type="button"
              onClick={() => void checkStatus()}
              className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full px-4 text-xs font-medium"
              style={{ backgroundColor: 'var(--mo-send-bg)', color: 'var(--mo-send-fg)' }}
            >
              <RefreshCw className="h-3.5 w-3.5" />
              {t('remote.gate.retry')}
            </button>
            <button
              type="button"
              onClick={() => void handleLogout()}
              className="mo-hover inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border px-4 text-xs font-medium"
              style={{ borderColor: 'var(--mo-border-default)' }}
            >
              <LogOut className="h-3.5 w-3.5" />
              {t('remote.gate.disconnect')}
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (status?.authenticated && status.remoteControlEnabled) {
    return (
      <div className="relative flex h-screen flex-col">
        <div
          data-testid="remote-connected-pill"
          className="flex items-center justify-between border-b px-4 py-1 text-[11px]"
          style={{
            backgroundColor: 'rgba(16, 185, 129, 0.08)',
            borderColor: 'var(--mo-border-default)',
            color: 'var(--mo-fg-secondary)',
          }}
        >
          <span className="inline-flex items-center gap-1.5">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
            {t('remote.gate.connectedBanner', {
              name: status.deviceName || hint?.deviceName || 'Host',
            })}
          </span>
          <button
            type="button"
            onClick={() => void handleLogout()}
            className="inline-flex cursor-pointer items-center gap-1 rounded-full px-2 py-0.5 text-[11px] hover:bg-black/5 dark:hover:bg-white/10"
          >
            <LogOut className="h-3 w-3" />
            {t('remote.gate.disconnect')}
          </button>
        </div>
        <div className="min-h-0 flex-1">{children}</div>
      </div>
    );
  }

  return (
    <div
      data-testid="remote-unlock-gate"
      className="flex min-h-screen items-center justify-center p-6"
      style={{ backgroundColor: 'var(--mo-bg-canvas)' }}
    >
      <form
        onSubmit={(e) => void handleClaim(e)}
        className="w-full max-w-md space-y-5 rounded-3xl border p-7"
        style={{
          backgroundColor: 'var(--mo-composer-bg)',
          borderColor: 'var(--mo-border-default)',
        }}
      >
        <div className="space-y-2 text-center">
          <div
            className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl border"
            style={{
              backgroundColor: 'var(--mo-bg-surface)',
              borderColor: 'var(--mo-border-default)',
            }}
          >
            <Laptop className="h-6 w-6" />
          </div>
          <h1 className="text-lg font-semibold">{t('remote.gate.title')}</h1>
          <p className="text-xs" style={{ color: 'var(--mo-fg-muted)' }}>
            {t('remote.gate.subtitle', {
              name: status?.deviceName || hint?.deviceName || 'MateOne Host',
            })}
          </p>
        </div>

        <div className="flex rounded-xl border p-0.5 text-xs" style={{ borderColor: 'var(--mo-border-default)' }}>
          <button
            type="button"
            onClick={() => setMode('code')}
            className="flex-1 cursor-pointer rounded-lg py-1.5 font-medium transition-colors"
            style={{
              backgroundColor: mode === 'code' ? 'var(--mo-send-bg)' : 'transparent',
              color: mode === 'code' ? 'var(--mo-send-fg)' : 'var(--mo-fg-secondary)',
            }}
          >
            {t('remote.gate.usePairCode')}
          </button>
          <button
            type="button"
            onClick={() => setMode('token')}
            className="flex-1 cursor-pointer rounded-lg py-1.5 font-medium transition-colors"
            style={{
              backgroundColor: mode === 'token' ? 'var(--mo-send-bg)' : 'transparent',
              color: mode === 'token' ? 'var(--mo-send-fg)' : 'var(--mo-fg-secondary)',
            }}
          >
            {t('remote.gate.useToken')}
          </button>
        </div>

        <div className="space-y-3 text-xs">
          {mode === 'code' ? (
            <label className="block space-y-1">
              <span className="font-medium" style={{ color: 'var(--mo-fg-secondary)' }}>
                {t('remote.gate.pairCodeLabel')}
              </span>
              <UiInput
                data-testid="remote-gate-code-input"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                placeholder="123456"
                inputMode="numeric"
                autoFocus
                className="text-center font-mono text-base tracking-[0.28em]"
              />
            </label>
          ) : (
            <label className="block space-y-1">
              <span className="font-medium" style={{ color: 'var(--mo-fg-secondary)' }}>
                {t('remote.gate.tokenLabel')}
              </span>
              <UiInput
                data-testid="remote-gate-token-input"
                type="password"
                value={token}
                onChange={(e) => setToken(e.target.value)}
                placeholder={t('remote.gate.tokenPlaceholder')}
                autoFocus
              />
            </label>
          )}

          <label className="block space-y-1">
            <span className="font-medium" style={{ color: 'var(--mo-fg-secondary)' }}>
              {t('remote.gate.deviceNameLabel')}
            </span>
            <UiInput
              data-testid="remote-gate-name-input"
              value={deviceName}
              onChange={(e) => setDeviceName(e.target.value)}
              placeholder="Office-Mac"
            />
          </label>
        </div>

        {error && (
          <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-600 dark:text-red-400">
            {error}
          </div>
        )}

        <button
          data-testid="remote-gate-submit"
          type="submit"
          disabled={submitting || (mode === 'code' ? code.trim().length < 6 : !token.trim())}
          className="inline-flex h-10 w-full cursor-pointer items-center justify-center gap-2 rounded-full text-sm font-medium transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
          style={{ backgroundColor: 'var(--mo-send-bg)', color: 'var(--mo-send-fg)' }}
        >
          {mode === 'code' ? <ShieldCheck className="h-4 w-4" /> : <KeyRound className="h-4 w-4" />}
          {submitting ? t('remote.gate.connecting') : t('remote.gate.connectBtn')}
        </button>
      </form>
    </div>
  );
}
