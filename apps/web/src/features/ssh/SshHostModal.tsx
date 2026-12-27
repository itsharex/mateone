import { useEffect, useState } from 'react';
import { UiInput, UiModal, UiSelect, UiTextarea } from '../../components/ui';
import { useI18n } from '../../i18n';
import type { AuthMethod, SshHostAsset, UpsertHostRequest } from './sshTypes';

export interface SshHostModalProps {
  open: boolean;
  editing: SshHostAsset | null;
  allHosts: SshHostAsset[];
  onClose: () => void;
  onSave: (req: UpsertHostRequest) => Promise<void>;
}

export function SshHostModal({ open, editing, allHosts, onClose, onSave }: SshHostModalProps) {
  const { t } = useI18n();
  const [name, setName] = useState('');
  const [group, setGroup] = useState('Default');
  const [hostname, setHostname] = useState('');
  const [port, setPort] = useState('22');
  const [username, setUsername] = useState('root');
  const [authMethod, setAuthMethod] = useState<AuthMethod>('private-key');
  const [identityFile, setIdentityFile] = useState('');
  const [passwordSecret, setPasswordSecret] = useState('');
  const [passphraseSecret, setPassphraseSecret] = useState('');
  const [jumpHostId, setJumpHostId] = useState('');
  const [strictHostKey, setStrictHostKey] = useState(true);
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setName(editing?.name ?? '');
    setGroup(editing?.group ?? 'Default');
    setHostname(editing?.hostname ?? '');
    setPort(String(editing?.port ?? 22));
    setUsername(editing?.username ?? 'root');
    setAuthMethod(editing?.authMethod ?? 'private-key');
    setIdentityFile(editing?.identityFile ?? '');
    setPasswordSecret('');
    setPassphraseSecret('');
    setJumpHostId(editing?.jumpHostId ?? '');
    setStrictHostKey(editing?.strictHostKey ?? true);
    setNotes(editing?.notes ?? '');
    setErrMsg(null);
  }, [open, editing]);

  const jumpOptions = [
    { value: '', label: t('ssh.hosts.jumpNone') },
    ...allHosts
      .filter((h) => h.id !== editing?.id)
      .map((h) => ({ value: h.id, label: `${h.name} (${h.hostname})` })),
  ];

  const handleSubmit = async () => {
    if (!name.trim() || !hostname.trim() || saving) return;
    setSaving(true);
    setErrMsg(null);
    try {
      await onSave({
        id: editing?.id,
        name: name.trim(),
        group: group.trim() || 'Default',
        hostname: hostname.trim(),
        port: Number(port) || 22,
        username: username.trim() || 'root',
        authMethod,
        identityFile: identityFile.trim() || undefined,
        passwordSecret: passwordSecret || undefined,
        passphraseSecret: passphraseSecret || undefined,
        jumpHostId: jumpHostId || '',
        strictHostKey,
        notes: notes.trim(),
      });
      onClose();
    } catch (e) {
      setErrMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <UiModal
      open={open}
      onClose={onClose}
      size="lg"
      title={editing ? t('ssh.hosts.modalEdit') : t('ssh.hosts.modalAdd')}
      footer={
        <>
          <button
            type="button"
            onClick={onClose}
            className="mo-hover h-8 cursor-pointer rounded-full border px-3.5 text-xs font-medium"
            style={{ borderColor: 'var(--mo-border-default)', color: 'var(--mo-fg-secondary)' }}
          >
            {t('common.cancel')}
          </button>
          <button
            type="button"
            data-testid="ssh-host-save-btn"
            disabled={!name.trim() || !hostname.trim() || saving}
            onClick={() => void handleSubmit()}
            className="h-8 cursor-pointer rounded-full px-4 text-xs font-medium disabled:opacity-50"
            style={{ backgroundColor: 'var(--mo-send-bg)', color: 'var(--mo-send-fg)' }}
          >
            {t('ssh.hosts.save')}
          </button>
        </>
      }
    >
      <div className="space-y-3 text-xs">
        {errMsg && (
          <div className="rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-red-400">
            {errMsg}
          </div>
        )}
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block space-y-1">
            <span style={{ color: 'var(--mo-fg-secondary)' }}>
              {t('ssh.hosts.name')} <span className="text-red-500">*</span>
            </span>
            <UiInput value={name} onChange={(e) => setName(e.target.value)} placeholder="prod-web-01" />
          </label>
          <label className="block space-y-1">
            <span style={{ color: 'var(--mo-fg-secondary)' }}>{t('ssh.hosts.group')}</span>
            <UiInput value={group} onChange={(e) => setGroup(e.target.value)} placeholder="Production" />
          </label>
        </div>
        <div className="grid gap-3 sm:grid-cols-[1fr_100px_140px]">
          <label className="block space-y-1">
            <span style={{ color: 'var(--mo-fg-secondary)' }}>
              {t('ssh.hosts.hostname')} <span className="text-red-500">*</span>
            </span>
            <UiInput value={hostname} onChange={(e) => setHostname(e.target.value)} placeholder="10.0.1.12" className="font-mono" />
          </label>
          <label className="block space-y-1">
            <span style={{ color: 'var(--mo-fg-secondary)' }}>{t('ssh.hosts.port')}</span>
            <UiInput value={port} onChange={(e) => setPort(e.target.value)} className="font-mono" />
          </label>
          <label className="block space-y-1">
            <span style={{ color: 'var(--mo-fg-secondary)' }}>{t('ssh.hosts.username')}</span>
            <UiInput value={username} onChange={(e) => setUsername(e.target.value)} className="font-mono" />
          </label>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block space-y-1">
            <span style={{ color: 'var(--mo-fg-secondary)' }}>{t('ssh.hosts.authMethod')}</span>
            <UiSelect
              variant="field"
              ariaLabel={t('ssh.hosts.authMethod')}
              value={authMethod}
              onChange={(v) => setAuthMethod(v as AuthMethod)}
              options={[
                { value: 'private-key', label: t('ssh.hosts.authKey') },
                { value: 'password', label: t('ssh.hosts.authPassword') },
                { value: 'agent', label: t('ssh.hosts.authAgent') },
              ]}
            />
          </label>
          <label className="block space-y-1">
            <span style={{ color: 'var(--mo-fg-secondary)' }}>{t('ssh.hosts.jumpHost')}</span>
            <UiSelect
              variant="field"
              ariaLabel={t('ssh.hosts.jumpHost')}
              value={jumpHostId}
              onChange={setJumpHostId}
              options={jumpOptions}
            />
          </label>
        </div>
        {authMethod === 'password' ? (
          <label className="block space-y-1">
            <span style={{ color: 'var(--mo-fg-secondary)' }}>{t('ssh.hosts.passwordSecret')}</span>
            <UiInput type="password" value={passwordSecret} onChange={(e) => setPasswordSecret(e.target.value)} placeholder="••••••••" />
          </label>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block space-y-1">
              <span style={{ color: 'var(--mo-fg-secondary)' }}>{t('ssh.hosts.identityFile')}</span>
              <UiInput value={identityFile} onChange={(e) => setIdentityFile(e.target.value)} placeholder="~/.ssh/id_ed25519" className="font-mono" />
            </label>
            <label className="block space-y-1">
              <span style={{ color: 'var(--mo-fg-secondary)' }}>{t('ssh.hosts.passphraseSecret')}</span>
              <UiInput type="password" value={passphraseSecret} onChange={(e) => setPassphraseSecret(e.target.value)} placeholder="••••••••" />
            </label>
          </div>
        )}
        <label className="flex cursor-pointer items-center gap-2">
          <input type="checkbox" checked={strictHostKey} onChange={(e) => setStrictHostKey(e.target.checked)} />
          <span style={{ color: 'var(--mo-fg-secondary)' }}>{t('ssh.hosts.strictHostKey')}</span>
        </label>
        <label className="block space-y-1">
          <span style={{ color: 'var(--mo-fg-secondary)' }}>{t('ssh.hosts.notes')}</span>
          <UiTextarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </label>
      </div>
    </UiModal>
  );
}
