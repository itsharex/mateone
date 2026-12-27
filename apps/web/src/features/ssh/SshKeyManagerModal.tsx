import { useCallback, useEffect, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Circle,
  Copy,
  KeyRound,
  Lock,
  Plus,
  RefreshCw,
} from 'lucide-react';
import { UiInput, UiModal } from '../../components/ui';
import { useI18n } from '../../i18n';
import { sshTransport } from './sshTransport';
import type { LocalSshKeyInfo, LocalSshKeysSnapshot } from './sshTypes';

export interface SshKeyManagerModalProps {
  open: boolean;
  onClose: () => void;
  /** When provided, shows a Select button on each key row. */
  onPickKey?: (key: LocalSshKeyInfo) => void;
  /** Optional target host to render a tailored ssh-copy-id install command. */
  targetHost?: { username: string; hostname: string; port: number } | null;
}

export function SshKeyManagerModal({
  open,
  onClose,
  onPickKey,
  targetHost,
}: SshKeyManagerModalProps) {
  const { t } = useI18n();
  const [snapshot, setSnapshot] = useState<LocalSshKeysSnapshot | null>(null);
  const [loading, setLoading] = useState(false);
  const [errMsg, setErrMsg] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [showGen, setShowGen] = useState(false);
  const [genName, setGenName] = useState('mateone_ed25519');
  const [genPass, setGenPass] = useState('');
  const [generating, setGenerating] = useState(false);
  const [selectedKey, setSelectedKey] = useState<LocalSshKeyInfo | null>(null);

  const loadKeys = useCallback(async () => {
    setLoading(true);
    setErrMsg(null);
    try {
      const snap = await sshTransport.listLocalKeys();
      setSnapshot(snap);
    } catch (e) {
      setErrMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    setShowGen(false);
    setSelectedKey(null);
    void loadKeys();
  }, [open, loadKeys]);

  const copyText = (id: string, text: string) => {
    if (navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(text).catch(() => undefined);
    }
    setCopiedId(id);
    window.setTimeout(() => {
      setCopiedId((cur) => (cur === id ? null : cur));
    }, 1500);
  };

  const handleGenerate = async () => {
    if (generating) return;
    setGenerating(true);
    setErrMsg(null);
    try {
      const created = await sshTransport.generateLocalKey(genName.trim(), genPass);
      setShowGen(false);
      setGenPass('');
      setSelectedKey(created);
      await loadKeys();
    } catch (e) {
      setErrMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setGenerating(false);
    }
  };

  const installCmd = (key: LocalSshKeyInfo) => {
    const pub = key.pubkeyPath ?? `${key.privateKeyPath}.pub`;
    const user = targetHost?.username || 'root';
    const host = targetHost?.hostname || '<host>';
    const portArg = targetHost && targetHost.port !== 22 ? `-p ${targetHost.port} ` : '';
    return `ssh-copy-id -i "${pub}" ${portArg}${user}@${host}`;
  };

  return (
    <UiModal
      open={open}
      onClose={onClose}
      size="lg"
      title={t('ssh.keys.title')}
      subtitle={snapshot?.sshDir || '~/.ssh'}
      footer={
        <>
          <button
            type="button"
            onClick={() => void loadKeys()}
            className="mo-hover inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border px-3.5 text-xs"
            style={{ borderColor: 'var(--mo-border-default)', color: 'var(--mo-fg-secondary)' }}
          >
            <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} />
            <span>{t('ssh.keys.refresh')}</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            className="h-8 cursor-pointer rounded-full px-4 text-xs font-medium"
            style={{ backgroundColor: 'var(--mo-send-bg)', color: 'var(--mo-send-fg)' }}
          >
            {t('ssh.keys.done')}
          </button>
        </>
      }
    >
      <div data-testid="ssh-key-manager-modal" className="space-y-3 text-xs">
        {/* Agent Status + Generate toggle */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div
            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] ${
              snapshot?.agentAvailable
                ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                : 'border-amber-500/35 bg-amber-500/10 text-amber-700 dark:text-amber-300'
            }`}
          >
            {snapshot?.agentAvailable ? (
              <CheckCircle2 className="h-3.5 w-3.5" />
            ) : (
              <Circle className="h-3.5 w-3.5" />
            )}
            <span>
              {snapshot?.agentAvailable
                ? t('ssh.keys.agentReady', { count: snapshot.agentKeyCount })
                : t('ssh.keys.agentUnavailable')}
            </span>
          </div>
          <button
            type="button"
            data-testid="ssh-keys-toggle-gen-btn"
            onClick={() => setShowGen((v) => !v)}
            className="mo-hover inline-flex h-7 cursor-pointer items-center gap-1 rounded-full border px-3 text-[11px] font-medium"
            style={{ borderColor: 'var(--mo-border-default)', color: 'var(--mo-fg-primary)' }}
          >
            <Plus className="h-3 w-3" />
            <span>{showGen ? t('common.cancel') : t('ssh.keys.generate')}</span>
          </button>
        </div>

        {errMsg && (
          <div className="rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-red-500">
            {errMsg}
          </div>
        )}

        {/* Inline Generate Key Form */}
        {showGen && (
          <div
            className="space-y-2.5 rounded-xl border p-3"
            style={{ borderColor: 'var(--mo-border-default)', backgroundColor: 'var(--mo-bg-canvas)' }}
          >
            <div className="grid gap-2.5 sm:grid-cols-2">
              <label className="block space-y-1">
                <span style={{ color: 'var(--mo-fg-secondary)' }}>{t('ssh.keys.nameLabel')}</span>
                <UiInput
                  value={genName}
                  onChange={(e) => setGenName(e.target.value)}
                  placeholder="mateone_ed25519"
                  className="h-8 font-mono"
                />
              </label>
              <label className="block space-y-1">
                <span style={{ color: 'var(--mo-fg-secondary)' }}>{t('ssh.keys.passphraseLabel')}</span>
                <UiInput
                  type="password"
                  value={genPass}
                  onChange={(e) => setGenPass(e.target.value)}
                  placeholder={t('ssh.keys.optional')}
                  className="h-8"
                />
              </label>
            </div>
            <div className="flex justify-end">
              <button
                type="button"
                disabled={generating}
                onClick={() => void handleGenerate()}
                className="h-7 cursor-pointer rounded-full px-3.5 text-[11px] font-medium disabled:opacity-45"
                style={{ backgroundColor: 'var(--mo-send-bg)', color: 'var(--mo-send-fg)' }}
              >
                {t('ssh.keys.createEd25519')}
              </button>
            </div>
          </div>
        )}

        {/* Key List */}
        <div
          className="max-h-[300px] divide-y overflow-y-auto rounded-xl border"
          style={{ borderColor: 'var(--mo-border-default)', backgroundColor: 'var(--mo-bg-surface)' }}
        >
          {!snapshot || snapshot.keys.length === 0 ? (
            <div className="py-8 text-center text-[11.5px]" style={{ color: 'var(--mo-fg-muted)' }}>
              {loading ? t('ssh.keys.loading') : t('ssh.keys.empty')}
            </div>
          ) : (
            snapshot.keys.map((key) => {
              const isSelected = selectedKey?.privateKeyPath === key.privateKeyPath;
              return (
                <div
                  key={key.privateKeyPath}
                  className={`flex flex-wrap items-center justify-between gap-2.5 px-3.5 py-2.5 ${
                    isSelected ? 'bg-amber-500/5' : ''
                  }`}
                  style={{ borderColor: 'var(--mo-border-default)' }}
                >
                  <button
                    type="button"
                    onClick={() => setSelectedKey(key)}
                    className="flex min-w-0 flex-1 cursor-pointer items-start gap-2.5 text-left"
                  >
                    <div
                      className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border"
                      style={{
                        borderColor: 'var(--mo-border-default)',
                        backgroundColor: 'var(--mo-bg-canvas)',
                        color: 'var(--mo-fg-secondary)',
                      }}
                    >
                      <KeyRound className="h-3.5 w-3.5" />
                    </div>
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="truncate font-semibold" style={{ color: 'var(--mo-fg-primary)' }}>
                          {key.name}
                        </span>
                        <span className="rounded px-1.5 py-px font-mono text-[10px]" style={{ backgroundColor: 'var(--mo-pill-bg)', color: 'var(--mo-fg-secondary)' }}>
                          {key.algorithm}
                        </span>
                        {key.encrypted && (
                          <span className="inline-flex items-center gap-0.5 rounded px-1.5 py-px text-[10px]" style={{ backgroundColor: 'var(--mo-pill-bg)', color: 'var(--mo-fg-muted)' }}>
                            <Lock className="h-2.5 w-2.5" />
                            encrypted
                          </span>
                        )}
                        <span
                          className={`rounded-full px-1.5 py-px text-[10px] ${
                            key.inAgent
                              ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                              : 'bg-zinc-500/10 text-zinc-500'
                          }`}
                        >
                          {key.inAgent ? t('ssh.keys.inAgent') : t('ssh.keys.notInAgent')}
                        </span>
                      </div>
                      <div className="truncate font-mono text-[10.5px]" style={{ color: 'var(--mo-fg-muted)' }}>
                        {key.fingerprintSha256}
                      </div>
                    </div>
                  </button>
                  <div className="flex shrink-0 items-center gap-1.5">
                    {key.pubkeyContent && (
                      <button
                        type="button"
                        onClick={() => copyText(`pub:${key.name}`, key.pubkeyContent ?? '')}
                        className="mo-hover inline-flex h-7 cursor-pointer items-center gap-1 rounded-full border px-2.5 text-[10.5px]"
                        style={{ borderColor: 'var(--mo-border-default)', color: 'var(--mo-fg-primary)' }}
                      >
                        {copiedId === `pub:${key.name}` ? (
                          <Check className="h-3 w-3 text-emerald-500" />
                        ) : (
                          <Copy className="h-3 w-3" />
                        )}
                        <span>{t('ssh.keys.copyPub')}</span>
                      </button>
                    )}
                    {onPickKey && (
                      <button
                        type="button"
                        onClick={() => {
                          onPickKey(key);
                          onClose();
                        }}
                        className="h-7 cursor-pointer rounded-full px-3 text-[10.5px] font-medium"
                        style={{ backgroundColor: 'var(--mo-send-bg)', color: 'var(--mo-send-fg)' }}
                      >
                        {t('ssh.keys.useKey')}
                      </button>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Selected Key Install Command */}
        {selectedKey && (
          <div
            className="space-y-1.5 rounded-xl border p-3"
            style={{ borderColor: 'var(--mo-border-default)', backgroundColor: 'var(--mo-bg-canvas)' }}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-medium" style={{ color: 'var(--mo-fg-secondary)' }}>
                {t('ssh.keys.installTitle')}
              </span>
              <button
                type="button"
                onClick={() => copyText('cmd', installCmd(selectedKey))}
                className="mo-hover inline-flex h-6 cursor-pointer items-center gap-1 rounded-full border px-2 text-[10px]"
                style={{ borderColor: 'var(--mo-border-default)', color: 'var(--mo-fg-primary)' }}
              >
                {copiedId === 'cmd' ? <Check className="h-2.5 w-2.5 text-emerald-500" /> : <Copy className="h-2.5 w-2.5" />}
                <span>{t('ssh.keys.copyCmd')}</span>
              </button>
            </div>
            <pre className="overflow-x-auto font-mono text-[10.5px]" style={{ color: 'var(--mo-fg-primary)' }}>
              {installCmd(selectedKey)}
            </pre>
          </div>
        )}
      </div>
    </UiModal>
  );
}
