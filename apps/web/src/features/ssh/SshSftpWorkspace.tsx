import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowUp,
  CheckCircle2,
  ChevronRight,
  Download,
  FileCode2,
  Folder,
  FolderPlus,
  Pencil,
  Plug,
  RefreshCw,
  Save,
  ShieldAlert,
  Sparkles,
  Trash2,
  Upload,
  X,
  XCircle,
} from 'lucide-react';
import { UiInput } from '../../components/ui';
import { useI18n } from '../../i18n';
import { LARGE_SFTP_FILE_BYTES } from './sshPerfUtils';
import { sshTransport } from './sshTransport';
import type { LineEnding, RemoteFileEntry, ReviewProposal } from './sshTypes';

const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;

interface UploadQueueItem {
  id: string;
  name: string;
  sizeBytes: number;
  status: 'uploading' | 'done' | 'error';
  progress: number;
  error?: string;
}

export interface SshSftpWorkspaceProps {
  hostId: string;
  loopback?: boolean;
  mode?: 'drawer' | 'full';
  hostConnected?: boolean;
  onConnectHost?: () => Promise<void>;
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

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function buildBreadcrumbs(path: string): Array<{ label: string; path: string }> {
  const norm = path.replace(/\/+$/, '') || '/';
  const crumbs: Array<{ label: string; path: string }> = [{ label: '/', path: '/' }];
  if (norm === '/') return crumbs;
  const parts = norm.split('/').filter(Boolean);
  let acc = '';
  for (const part of parts) {
    acc += `/${part}`;
    crumbs.push({ label: part, path: acc });
  }
  return crumbs;
}

export function SshSftpWorkspace({
  hostId,
  loopback = false,
  mode = 'drawer',
  hostConnected,
  onConnectHost,
  onProposeReview,
}: SshSftpWorkspaceProps) {
  const { t } = useI18n();
  const isFull = mode === 'full';
  const [dirPath, setDirPath] = useState('/tmp');
  const [entries, setEntries] = useState<RemoteFileEntry[]>([]);
  const [activeFile, setActiveFile] = useState<string>('/tmp/ops-check.sh');
  const [content, setContent] = useState<string>(buildDraftScript('disk & uptime health check'));
  const [lineEnding, setLineEnding] = useState<LineEnding>('lf');
  const [aiPrompt, setAiPrompt] = useState('');
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [largeFileBytes, setLargeFileBytes] = useState<number | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [uploads, setUploads] = useState<UploadQueueItem[]>([]);
  const [connecting, setConnecting] = useState(false);
  const uploadInputRef = useRef<HTMLInputElement>(null);
  const dragDepthRef = useRef(0);

  const loadDir = useCallback(
    async (target: string) => {
      if (!hostId || hostId === 'local-preview') return;
      setLoading(true);
      setStatusMsg(null);
      try {
        const list = await sshTransport.sftpList(hostId, target);
        setEntries(list);
        if (target === '~' || target === '.') {
          // Infer resolved directory from returned entries when available
          if (list.length > 0) {
            setDirPath(parentPosix(list[0].path));
          } else {
            setDirPath('/');
          }
        } else {
          setDirPath(target);
        }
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
    if (loopback || !hostId || hostId === 'local-preview') {
      setEntries([]);
      setStatusMsg(null);
      return;
    }
    if (hostConnected === false) {
      setEntries([]);
      return;
    }
    void loadDir('~');
  }, [hostId, loopback, hostConnected, loadDir]);

  const handleUploadFiles = async (files: FileList | File[]) => {
    const arr = Array.from(files);
    if (arr.length === 0 || !hostId || hostId === 'local-preview') return;
    const targetDir = dirPath === '~' ? '/tmp' : dirPath.replace(/\/+$/, '') || '/';

    for (const file of arr) {
      const id = `up_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      if (file.size > MAX_UPLOAD_BYTES) {
        setUploads((prev) => [
          {
            id,
            name: file.name,
            sizeBytes: file.size,
            status: 'error',
            progress: 0,
            error: t('ssh.sftp.fileTooLarge'),
          },
          ...prev,
        ]);
        continue;
      }

      setUploads((prev) => [
        { id, name: file.name, sizeBytes: file.size, status: 'uploading', progress: 35 },
        ...prev,
      ]);

      try {
        const buf = new Uint8Array(await file.arrayBuffer());
        setUploads((prev) =>
          prev.map((it) => (it.id === id ? { ...it, progress: 70 } : it)),
        );
        const dest = `${targetDir}/${file.name}`;
        await sshTransport.sftpUploadBytes(hostId, dest, buf);
        setUploads((prev) =>
          prev.map((it) => (it.id === id ? { ...it, status: 'done', progress: 100 } : it)),
        );
      } catch (e) {
        setUploads((prev) =>
          prev.map((it) =>
            it.id === id
              ? {
                  ...it,
                  status: 'error',
                  progress: 0,
                  error: e instanceof Error ? e.message : String(e),
                }
              : it,
          ),
        );
      }
    }
    await loadDir(targetDir);
  };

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

  const breadcrumbs = useMemo(() => buildBreadcrumbs(dirPath), [dirPath]);

  const onDragEnter = (e: React.DragEvent) => {
    e.preventDefault();
    dragDepthRef.current += 1;
    setDragActive(true);
  };
  const onDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  };
  const onDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) setDragActive(false);
  };
  const onDrop = (e: React.DragEvent) => {
    e.preventDefault();
    dragDepthRef.current = 0;
    setDragActive(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      void handleUploadFiles(e.dataTransfer.files);
    }
  };

  if (isFull && hostConnected === false && onConnectHost) {
    return (
      <div
        data-testid="ssh-sftp-workspace"
        className="flex h-full flex-col items-center justify-center gap-3 rounded-xl border p-8 text-center text-xs"
        style={{
          backgroundColor: 'var(--mo-bg-surface)',
          borderColor: 'var(--mo-border-default)',
          color: 'var(--mo-fg-muted)',
        }}
      >
        <Folder className="h-8 w-8 opacity-50" />
        <span>{t('ssh.sftp.emptyDir')}</span>
        <button
          type="button"
          disabled={connecting}
          onClick={() => {
            setConnecting(true);
            void onConnectHost().finally(() => setConnecting(false));
          }}
          className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full px-4 text-xs font-medium disabled:opacity-50"
          style={{ backgroundColor: 'var(--mo-send-bg)', color: 'var(--mo-send-fg)' }}
        >
          <Plug className="h-3.5 w-3.5" />
          <span>{t('ssh.sftp.connectAndBrowse')}</span>
        </button>
      </div>
    );
  }

  return (
    <div
      data-testid="ssh-sftp-workspace"
      onDragEnter={onDragEnter}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
      className={`relative flex h-full min-h-0 overflow-hidden rounded-xl border text-xs ${
        isFull ? 'flex-col lg:grid lg:grid-cols-[minmax(320px,1.05fr)_minmax(0,1fr)]' : 'flex-col'
      }`}
      style={{
        backgroundColor: 'var(--mo-bg-surface)',
        borderColor: dragActive ? 'var(--mo-accent-primary)' : 'var(--mo-border-default)',
      }}
    >
      {/* Drag-and-Drop Overlay */}
      {dragActive && (
        <div
          data-testid="ssh-sftp-drop-overlay"
          className="pointer-events-none absolute inset-0 z-30 flex flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-emerald-500 bg-emerald-500/10 backdrop-blur-[1px]"
        >
          <Upload className="h-7 w-7 text-emerald-500" />
          <span className="text-xs font-semibold text-emerald-700 dark:text-emerald-300">
            {t('ssh.sftp.dropHint', { path: dirPath })}
          </span>
        </div>
      )}

      {/* Hidden Multi-File Input */}
      <input
        ref={uploadInputRef}
        data-testid="ssh-sftp-file-input"
        type="file"
        multiple
        className="hidden"
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            void handleUploadFiles(e.target.files);
          }
          e.target.value = '';
        }}
      />

      {/* Left Column (or Top in Drawer): Browser + Upload Queue */}
      <div
        className={`flex min-h-0 flex-col overflow-hidden ${isFull ? 'lg:border-r' : ''}`}
        style={{ borderColor: 'var(--mo-border-default)' }}
      >
        {/* Header */}
        <div
          className="flex flex-wrap items-center justify-between gap-2 border-b px-3 py-2"
          style={{ borderColor: 'var(--mo-border-default)' }}
        >
          <span className="font-semibold" style={{ color: 'var(--mo-fg-primary)' }}>
            {t('ssh.sftp.title')}
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              data-testid="ssh-sftp-upload-btn"
              onClick={() => uploadInputRef.current?.click()}
              className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-full px-2.5 text-[11px] font-medium"
              style={{ backgroundColor: 'var(--mo-send-bg)', color: 'var(--mo-send-fg)' }}
              title={t('ssh.sftp.upload')}
              aria-label={t('ssh.sftp.upload')}
            >
              <Upload className="h-3 w-3" />
              <span>{t('ssh.sftp.upload')}</span>
            </button>
            <button
              type="button"
              onClick={() => void loadDir(parentPosix(dirPath))}
              title={t('ssh.sftp.parentDir')}
              aria-label={t('ssh.sftp.parentDir')}
              className="mo-hover inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg border"
              style={{ borderColor: 'var(--mo-border-default)', color: 'var(--mo-fg-secondary)' }}
            >
              <ArrowUp className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => void handleMkdir()}
              className="mo-hover inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg border"
              style={{ borderColor: 'var(--mo-border-default)', color: 'var(--mo-fg-secondary)' }}
              title={t('ssh.sftp.newFolder')}
            >
              <FolderPlus className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => void loadDir(dirPath)}
              className="mo-hover inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg border"
              style={{ borderColor: 'var(--mo-border-default)', color: 'var(--mo-fg-secondary)' }}
              title={t('ssh.sftp.refresh')}
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        {/* Breadcrumbs + Path input */}
        <div className="space-y-1.5 border-b px-2.5 py-2" style={{ borderColor: 'var(--mo-border-default)' }}>
          <div className="flex items-center gap-0.5 overflow-x-auto text-[10.5px]" style={{ color: 'var(--mo-fg-muted)' }}>
            {breadcrumbs.map((c, idx) => (
              <span key={c.path} className="inline-flex shrink-0 items-center">
                {idx > 0 && <ChevronRight className="mx-0.5 h-3 w-3 opacity-50" />}
                <button
                  type="button"
                  onClick={() => void loadDir(c.path)}
                  className="mo-hover cursor-pointer rounded px-1 py-0.5 font-mono hover:text-[var(--mo-fg-primary)]"
                >
                  {c.label}
                </button>
              </span>
            ))}
          </div>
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

        {/* Live Upload Queue */}
        {uploads.length > 0 && (
          <div
            data-testid="ssh-sftp-upload-queue"
            className="max-h-32 space-y-1.5 overflow-y-auto border-b px-2.5 py-2"
            style={{ borderColor: 'var(--mo-border-default)', backgroundColor: 'var(--mo-bg-canvas)' }}
          >
            <div className="flex items-center justify-between text-[10.5px]" style={{ color: 'var(--mo-fg-muted)' }}>
              <span>{t('ssh.sftp.uploadQueue')} ({uploads.length})</span>
              <button
                type="button"
                onClick={() => setUploads([])}
                className="cursor-pointer hover:opacity-100 opacity-70"
              >
                {t('ssh.batch.clear')}
              </button>
            </div>
            {uploads.map((u) => (
              <div key={u.id} className="space-y-1 rounded-lg border px-2 py-1.5" style={{ borderColor: 'var(--mo-border-default)', backgroundColor: 'var(--mo-bg-surface)' }}>
                <div className="flex items-center justify-between gap-2 text-[10.5px]">
                  <span className="flex min-w-0 items-center gap-1.5">
                    {u.status === 'done' ? (
                      <CheckCircle2 className="h-3 w-3 shrink-0 text-emerald-500" />
                    ) : u.status === 'error' ? (
                      <XCircle className="h-3 w-3 shrink-0 text-red-500" />
                    ) : (
                      <RefreshCw className="h-3 w-3 shrink-0 animate-spin text-sky-500" />
                    )}
                    <span className="truncate font-mono" style={{ color: 'var(--mo-fg-primary)' }}>
                      {u.name}
                    </span>
                  </span>
                  <span className="flex shrink-0 items-center gap-1.5 font-mono text-[10px]" style={{ color: 'var(--mo-fg-muted)' }}>
                    <span>{formatBytes(u.sizeBytes)}</span>
                    <span>
                      {u.status === 'done'
                        ? t('ssh.sftp.uploadDone')
                        : u.status === 'error'
                          ? t('ssh.sftp.uploadFailed')
                          : t('ssh.sftp.uploading')}
                    </span>
                    <button
                      type="button"
                      onClick={() => setUploads((prev) => prev.filter((x) => x.id !== u.id))}
                      className="cursor-pointer opacity-60 hover:opacity-100"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </span>
                </div>
                <div className="h-1 overflow-hidden rounded-full bg-zinc-500/20">
                  <div
                    className={`h-full rounded-full transition-all ${
                      u.status === 'error'
                        ? 'bg-red-500'
                        : u.status === 'done'
                          ? 'bg-emerald-500'
                          : 'bg-sky-500'
                    }`}
                    style={{ width: `${u.status === 'error' ? 100 : u.progress}%` }}
                  />
                </div>
                {u.error && <div className="text-[10px] text-red-500">{u.error}</div>}
              </div>
            ))}
          </div>
        )}

        {/* Directory entries */}
        <div
          className={`overflow-y-auto p-1.5 ${isFull ? 'min-h-[160px] flex-1' : 'max-h-40 border-b'}`}
          style={{ borderColor: 'var(--mo-border-default)' }}
        >
          {entries.length === 0 ? (
            <div className="px-2 py-6 text-center text-[11px]" style={{ color: 'var(--mo-fg-muted)' }}>
              {t('ssh.sftp.emptyDir')}
            </div>
          ) : (
            entries.map((entry) => (
              <div
                key={entry.path}
                className="mo-hover flex items-center justify-between gap-2 rounded-lg px-2 py-1.5"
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
                {!entry.isDir && (
                  <span className="hidden shrink-0 font-mono text-[10px] sm:inline" style={{ color: 'var(--mo-fg-muted)' }}>
                    {formatBytes(entry.size)}
                  </span>
                )}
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
      </div>

      {/* Right Column (or Bottom in Drawer): Script/Text Editor */}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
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
            <span className="truncate">{(largeFileBytes / 1024).toFixed(0)} KiB</span>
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
    </div>
  );
}
