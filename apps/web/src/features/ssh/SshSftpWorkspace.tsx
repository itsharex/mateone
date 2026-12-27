import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowUp,
  Download,
  FileCode2,
  Folder,
  FolderPlus,
  Pencil,
  RefreshCw,
  Save,
  ShieldAlert,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import { UiInput } from '../../components/ui';
import { useI18n } from '../../i18n';
import { LARGE_SFTP_FILE_BYTES } from './sshPerfUtils';
import { sshTransport } from './sshTransport';
import type { LineEnding, RemoteFileEntry, ReviewProposal } from './sshTypes';

export interface SshSftpWorkspaceProps {
  hostId: string;
  loopback?: boolean;
  onProposeReview: (title: string, script: string) => Promise<ReviewProposal | void> | void;
}

function buildDraftScript(prompt: string): string {
  const clean = prompt.trim();
  const lower = clean.toLowerCase();
  const lines = [
    '#!/bin/sh',
    'set -eu',
    `# Auto-drafted ops script: ${clean || 'health check'}`,
  ];
  if (lower.includes('disk') || clean.includes('磁盘')) {
    lines.push("df -hP | awk 'NR==1 || +$5 >= 80 {print}'");
  }
  if (lower.includes('nginx')) {
    lines.push('systemctl status nginx --no-pager || true');
  }
  if (lower.includes('docker') || clean.includes('容器')) {
    lines.push('docker ps --format "table {{.Names}}\\t{{.Status}}\\t{{.Ports}}" || true');
  }
  if (lower.includes('mem') || clean.includes('内存')) {
    lines.push('free -m || vm_stat || true');
  }
  if (lines.length === 3) {
    lines.push('hostname && uptime');
    lines.push('df -hP | head -n 10');
  }
  return `${lines.join('\n')}\n`;
}

function parentPosix(path: string): string {
  const norm = path.replace(/\/+$/, '') || '/';
  if (norm === '/') return '/';
  const idx = norm.lastIndexOf('/');
  return idx <= 0 ? '/' : norm.slice(0, idx);
}

export function SshSftpWorkspace({ hostId, loopback = false, onProposeReview }: SshSftpWorkspaceProps) {
  const { t } = useI18n();
  const [dirPath, setDirPath] = useState('/tmp');
  const [entries, setEntries] = useState<RemoteFileEntry[]>([]);
  const [activeFile, setActiveFile] = useState<string>('/tmp/ops-check.sh');
  const [content, setContent] = useState<string>(buildDraftScript('disk & uptime health check'));
  const [lineEnding, setLineEnding] = useState<LineEnding>('lf');
  const [aiPrompt, setAiPrompt] = useState('');
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [largeFileBytes, setLargeFileBytes] = useState<number | null>(null);
  const uploadInputRef = useRef<HTMLInputElement>(null);

  const handleUploadFile = async (file: File) => {
    try {
      const buf = new Uint8Array(await file.arrayBuffer());
      const target = `${dirPath.replace(/\/+$/, '')}/${file.name}`;
      await sshTransport.sftpUploadBytes(hostId, target, buf);
      setStatusMsg(`${file.name} (${buf.byteLength} B)`);
      await loadDir(dirPath);
    } catch (e) {
      setStatusMsg(e instanceof Error ? e.message : String(e));
    }
  };

  const handleDownload = async (entry: RemoteFileEntry) => {
    try {
      const bytes = await sshTransport.sftpDownloadBytes(hostId, entry.path);
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      const blob = new Blob([copy], { type: 'application/octet-stream' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = entry.name;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      setStatusMsg(e instanceof Error ? e.message : String(e));
    }
  };

  const handleRename = async (entry: RemoteFileEntry) => {
    const nextName = window.prompt(t('ssh.sftp.rename'), entry.name);
    if (!nextName?.trim() || nextName.trim() === entry.name) return;
    try {
      const nextPath = `${parentPosix(entry.path).replace(/\/+$/, '')}/${nextName.trim()}`;
      await sshTransport.sftpRename(hostId, entry.path, nextPath);
      await loadDir(dirPath);
    } catch (e) {
      setStatusMsg(e instanceof Error ? e.message : String(e));
    }
  };

  const loadDir = useCallback(
    async (target: string) => {
      setLoading(true);
      setStatusMsg(null);
      try {
        const list = await sshTransport.sftpList(hostId, target);
        setEntries(list);
        setDirPath(target);
      } catch (e) {
        setEntries([]);
        setStatusMsg(e instanceof Error ? e.message : String(e));
      } finally {
        setLoading(false);
      }
    },
    [hostId],
  );

  useEffect(() => {
    if (loopback || hostId === 'local-preview') {
      setEntries([]);
      setStatusMsg(null);
      return;
    }
    void loadDir('/tmp');
  }, [hostId, loopback, loadDir, t]);

  const handleOpenFile = async (entry: RemoteFileEntry) => {
    if (entry.isDir) {
      await loadDir(entry.path);
      return;
    }
    try {
      const file = await sshTransport.sftpRead(hostId, entry.path);
      setActiveFile(file.path);
      setContent(file.content);
      setLineEnding(file.lineEnding);
      setLargeFileBytes(file.sizeBytes > LARGE_SFTP_FILE_BYTES ? file.sizeBytes : null);
      setStatusMsg(null);
    } catch (e) {
      setStatusMsg(e instanceof Error ? e.message : String(e));
    }
  };

  const handleSave = async () => {
    try {
      const saveAsLf = lineEnding !== 'crlf';
      await sshTransport.sftpWrite(hostId, activeFile, content, saveAsLf);
      setStatusMsg(t('ssh.sftp.saved'));
      await loadDir(dirPath);
    } catch (e) {
      setStatusMsg(e instanceof Error ? e.message : String(e));
    }
  };

  const handleMkdir = async () => {
    const name = window.prompt(t('ssh.sftp.newFolder'), 'ops-scripts');
    if (!name?.trim()) return;
    try {
      const next = `${dirPath.replace(/\/+$/, '')}/${name.trim()}`;
      await sshTransport.sftpMkdir(hostId, next);
      await loadDir(dirPath);
    } catch (e) {
      setStatusMsg(e instanceof Error ? e.message : String(e));
    }
  };

  const handleRemove = async (entry: RemoteFileEntry) => {
    try {
      await sshTransport.sftpRemove(hostId, entry.path, entry.isDir);
      await loadDir(dirPath);
    } catch (e) {
      setStatusMsg(e instanceof Error ? e.message : String(e));
    }
  };

  const handleToggleLineEnding = () => {
    if (lineEnding === 'crlf') {
      setContent((prev) => prev.replace(/\r\n/g, '\n').replace(/\r/g, '\n'));
      setLineEnding('lf');
    } else {
      setContent((prev) => prev.replace(/\r\n/g, '\n').replace(/\r/g, '\n').replace(/\n/g, '\r\n'));
      setLineEnding('crlf');
    }
  };

  const handleAiDraft = () => {
    setContent(buildDraftScript(aiPrompt));
    setLineEnding('lf');
    if (!activeFile.endsWith('.sh')) {
      setActiveFile(`${dirPath.replace(/\/+$/, '')}/ops-draft.sh`);
    }
  };

  return (
    <div
      data-testid="ssh-sftp-workspace"
      className="flex h-full min-h-0 flex-col overflow-hidden rounded-xl border text-xs"
      style={{
        backgroundColor: 'var(--mo-bg-surface)',
        borderColor: 'var(--mo-border-default)',
      }}
    >
      {/* Header */}
      <div
        className="flex flex-wrap items-center justify-between gap-2 border-b px-3 py-2"
        style={{ borderColor: 'var(--mo-border-default)' }}
      >
        <span className="font-semibold" style={{ color: 'var(--mo-fg-primary)' }}>
          {t('ssh.sftp.title')}
        </span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => void loadDir(parentPosix(dirPath))}
            title={t('ssh.sftp.parentDir')}
            aria-label={t('ssh.sftp.parentDir')}
            className="mo-hover inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded border"
            style={{ borderColor: 'var(--mo-border-default)', color: 'var(--mo-fg-secondary)' }}
          >
            <ArrowUp className="h-3 w-3" />
          </button>
          <input
            ref={uploadInputRef}
            type="file"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void handleUploadFile(f);
              e.target.value = '';
            }}
          />
          <button
            type="button"
            onClick={() => uploadInputRef.current?.click()}
            className="mo-hover inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded border"
            style={{ borderColor: 'var(--mo-border-default)', color: 'var(--mo-fg-secondary)' }}
            title={t('ssh.sftp.upload')}
            aria-label={t('ssh.sftp.upload')}
          >
            <Upload className="h-3 w-3" />
          </button>
          <button
            type="button"
            onClick={() => void handleMkdir()}
            className="mo-hover inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded border"
            style={{ borderColor: 'var(--mo-border-default)', color: 'var(--mo-fg-secondary)' }}
            title={t('ssh.sftp.newFolder')}
          >
            <FolderPlus className="h-3 w-3" />
          </button>
          <button
            type="button"
            onClick={() => void loadDir(dirPath)}
            className="mo-hover inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded border"
            style={{ borderColor: 'var(--mo-border-default)', color: 'var(--mo-fg-secondary)' }}
            title={t('ssh.sftp.refresh')}
          >
            <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Path input */}
      <div className="border-b px-2.5 py-1.5" style={{ borderColor: 'var(--mo-border-default)' }}>
        <UiInput
          value={dirPath}
          onChange={(e) => setDirPath(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void loadDir(dirPath);
          }}
          placeholder={t('ssh.sftp.path')}
          className="h-7 font-mono text-[11px]"
        />
      </div>

      {/* Directory entries */}
      <div className="max-h-40 overflow-y-auto border-b p-1.5" style={{ borderColor: 'var(--mo-border-default)' }}>
        {entries.length === 0 ? (
          <div className="px-2 py-4 text-center text-[11px]" style={{ color: 'var(--mo-fg-muted)' }}>
            {t('ssh.sftp.emptyDir')}
          </div>
        ) : (
          entries.map((entry) => (
            <div
              key={entry.path}
              className="mo-hover flex items-center justify-between gap-2 rounded-lg px-2 py-1"
            >
              <button
                type="button"
                onClick={() => void handleOpenFile(entry)}
                className="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 text-left"
              >
                {entry.isDir ? (
                  <Folder className="h-3.5 w-3.5 shrink-0 text-amber-500" />
                ) : (
                  <FileCode2 className="h-3.5 w-3.5 shrink-0 text-sky-500" />
                )}
                <span className="truncate font-mono text-[11px]" style={{ color: 'var(--mo-fg-primary)' }}>
                  {entry.name}
                </span>
              </button>
              <span className="shrink-0 font-mono text-[10px]" style={{ color: 'var(--mo-fg-muted)' }}>
                {entry.permissions}
              </span>
              {!entry.isDir && (
                <button
                  type="button"
                  onClick={() => void handleDownload(entry)}
                  title={t('ssh.sftp.download')}
                  aria-label={`${t('ssh.sftp.download')} ${entry.name}`}
                  className="mo-hover cursor-pointer rounded p-0.5"
                  style={{ color: 'var(--mo-fg-secondary)' }}
                >
                  <Download className="h-3 w-3" />
                </button>
              )}
              <button
                type="button"
                onClick={() => void handleRename(entry)}
                title={t('ssh.sftp.rename')}
                aria-label={`${t('ssh.sftp.rename')} ${entry.name}`}
                className="mo-hover cursor-pointer rounded p-0.5"
                style={{ color: 'var(--mo-fg-secondary)' }}
              >
                <Pencil className="h-3 w-3" />
              </button>
              <button
                type="button"
                onClick={() => void handleRemove(entry)}
                title={t('ssh.hosts.delete')}
                aria-label={`${t('ssh.hosts.delete')} ${entry.name}`}
                className="cursor-pointer rounded p-0.5 text-red-500/70 hover:bg-red-500/10"
              >
                <Trash2 className="h-3 w-3" />
              </button>
            </div>
          ))
        )}
      </div>

      {/* AI Draft Bar */}
      <div className="flex items-center gap-1.5 border-b px-2.5 py-2" style={{ borderColor: 'var(--mo-border-default)' }}>
        <UiInput
          value={aiPrompt}
          onChange={(e) => setAiPrompt(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') handleAiDraft();
          }}
          placeholder={t('ssh.sftp.aiPromptPlaceholder')}
          className="h-7 min-w-0 flex-1 text-[11px]"
        />
        <button
          type="button"
          onClick={handleAiDraft}
          className="mo-hover inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-lg border px-2 text-[11px] font-medium"
          style={{ borderColor: 'var(--mo-border-default)', color: 'var(--mo-accent-primary)' }}
        >
          <Sparkles className="h-3 w-3" />
          <span>{t('ssh.sftp.aiDraft')}</span>
        </button>
      </div>

      {/* Editor header */}
      <div className="flex items-center justify-between gap-2 px-2.5 py-1.5">
        <input
          value={activeFile}
          onChange={(e) => setActiveFile(e.target.value)}
          className="min-w-0 flex-1 bg-transparent font-mono text-[11px] outline-none"
          style={{ color: 'var(--mo-fg-secondary)' }}
        />
        <button
          type="button"
          onClick={handleToggleLineEnding}
          className="cursor-pointer rounded border px-1.5 py-0.5 font-mono text-[10px] uppercase"
          style={{ borderColor: 'var(--mo-border-default)', color: 'var(--mo-fg-muted)' }}
          title={t('ssh.sftp.normalizeLf')}
        >
          {lineEnding}
        </button>
      </div>

      {largeFileBytes !== null && (
        <div className="flex items-center gap-1.5 border-b border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-[10.5px] text-amber-600 dark:text-amber-300">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
          <span className="truncate">
            {(largeFileBytes / 1024).toFixed(0)} KiB
          </span>
        </div>
      )}

      {/* Script editor */}
      <textarea
        value={content}
        onChange={(e) => setContent(e.target.value)}
        onKeyDown={(e) => {
          if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
            e.preventDefault();
            void handleSave();
          }
        }}
        className="min-h-0 flex-1 resize-none border-y p-2.5 font-mono text-[11.5px] leading-relaxed outline-none"
        style={{
          backgroundColor: 'var(--mo-bg-canvas)',
          borderColor: 'var(--mo-border-default)',
          color: 'var(--mo-fg-primary)',
        }}
      />

      {statusMsg && (
        <div className="truncate px-2.5 py-1 text-[10.5px]" style={{ color: 'var(--mo-fg-muted)' }}>
          {statusMsg}
        </div>
      )}

      {/* Closed-loop actions */}
      <div className="flex flex-wrap items-center justify-between gap-2 p-2.5">
        <button
          type="button"
          onClick={() => void handleSave()}
          className="mo-hover inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-full border px-3 text-[11px] font-medium"
          style={{ borderColor: 'var(--mo-border-default)', color: 'var(--mo-fg-primary)' }}
        >
          <Save className="h-3 w-3 shrink-0" />
          <span>{t('ssh.sftp.save')}</span>
        </button>
        <button
          type="button"
          onClick={() => {
            void Promise.resolve(onProposeReview(`Script: ${activeFile}`, content))
              .then((created) => {
                if (created) {
                  setStatusMsg(
                    created.status === 'approved'
                      ? t('ssh.review.noticeAutoApproved', { id: created.id })
                      : created.blockedByPolicy
                        ? t('ssh.review.noticeBlocked', { id: created.id })
                        : t('ssh.review.noticePending', { id: created.id }),
                  );
                } else {
                  setStatusMsg(t('ssh.sftp.sentToReview'));
                }
              })
              .catch((e) => setStatusMsg(e instanceof Error ? e.message : String(e)));
          }}
          className="inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-full bg-amber-500/20 px-3 text-[11px] font-medium text-amber-600 hover:bg-amber-500/30 dark:text-amber-300"
        >
          <ShieldAlert className="h-3 w-3 shrink-0" />
          <span>{t('ssh.sftp.sendReview')}</span>
        </button>
      </div>
    </div>
  );
}
