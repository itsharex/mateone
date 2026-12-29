import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  CheckCircle2,
  Database,
  Loader2,
  Lock,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  Wand2,
  X,
} from 'lucide-react';
import { sshTransport } from '../ssh/sshTransport';
import type { SshHostAsset } from '../ssh/sshTypes';
import {
  deleteDbConnection,
  discoverDatabases,
  inspectDatabase,
  listDbConnections,
  listDbTables,
  parseDbDsn,
  runDbReadonlyQuery,
  saveDbConnection,
  testDbConnection,
  type DbConnectionAsset,
  type DbEnvironment,
  type DbInspectionReport,
  type DbSslMode,
  type DiscoveredDataSource,
  type QueryResult,
  type TableSummary,
  type UpsertDbConnectionPayload,
} from './dbApi';
import { DbQueryResultCard } from './DbQueryResultCard';
import { DB_ENGINE_META, DbEngineIcon, PRIMARY_DB_ENGINES, type DbEngineId } from './icons/dbIcons';

type DrawerTab = 'connections' | 'console' | 'inspect';

export function DatabaseConnectorDrawer({
  open,
  initialTab = 'connections',
  initialConnectionId,
  workspaceRoot,
  onClose,
  onAttachToChat,
}: {
  open: boolean;
  initialTab?: DrawerTab;
  initialConnectionId?: string;
  workspaceRoot?: string;
  onClose: () => void;
  onAttachToChat?: (prompt: string) => void;
}) {
  const [tab, setTab] = useState<DrawerTab>(initialTab);
  const [connections, setConnections] = useState<DbConnectionAsset[]>([]);
  const [sshHosts, setSshHosts] = useState<SshHostAsset[]>([]);
  const [discovered, setDiscovered] = useState<DiscoveredDataSource[]>([]);
  const [loading, setLoading] = useState(false);
  const [discovering, setDiscovering] = useState(false);
  const [dsnInput, setDsnInput] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [testingId, setTestingId] = useState<string | null>(null);

  // Form state
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState<UpsertDbConnectionPayload>({
    name: '',
    engine: 'postgresql',
    environment: 'dev',
    readOnlyLock: true,
    host: '127.0.0.1',
    port: 5432,
    database: '',
    username: '',
    password: '',
    filePath: '',
    sslMode: 'disable',
    sshHostId: '',
    maskSensitiveColumns: true,
  });

  // Console & inspection quick states
  const [activeId, setActiveId] = useState<string>(initialConnectionId ?? '');
  const [tables, setTables] = useState<TableSummary[]>([]);
  const [tableSearch, setTableSearch] = useState('');
  const [sqlText, setSqlText] = useState('SELECT 1 AS ok');
  const [queryResult, setQueryResult] = useState<QueryResult | null>(null);
  const [queryBusy, setQueryBusy] = useState(false);
  const [report, setReport] = useState<DbInspectionReport | null>(null);
  const [inspectBusy, setInspectBusy] = useState(false);

  const reload = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [conns, hosts] = await Promise.all([
        listDbConnections(),
        sshTransport.listHosts().catch(() => [] as SshHostAsset[]),
      ]);
      setConnections(conns);
      setSshHosts(hosts);
      if (!activeId && conns.length > 0) {
        setActiveId(initialConnectionId || conns[0].id);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [activeId, initialConnectionId]);

  useEffect(() => {
    if (!open) return;
    setTab(initialTab);
    if (initialConnectionId) setActiveId(initialConnectionId);
    void reload();
  }, [open, initialTab, initialConnectionId, reload]);

  const handleParseDsn = async () => {
    if (!dsnInput.trim()) return;
    setError(null);
    try {
      const parsed = await parseDbDsn(dsnInput);
      setForm({
        name: parsed.database
          ? `${DB_ENGINE_META[parsed.engine]?.label ?? parsed.engine}-${parsed.database}`
          : `${DB_ENGINE_META[parsed.engine]?.label ?? parsed.engine}-${parsed.port || 'local'}`,
        engine: parsed.engine,
        environment: 'dev',
        readOnlyLock: true,
        host: parsed.host,
        port: parsed.port,
        database: parsed.database,
        username: parsed.username,
        password: parsed.password ?? '',
        filePath: parsed.filePath ?? '',
        sslMode: parsed.sslMode,
        sshHostId: '',
        maskSensitiveColumns: true,
        source: `dsn:${parsed.detectedBy}`,
      });
      setShowForm(true);
      setNotice(`已自动识别为 ${DB_ENGINE_META[parsed.engine]?.label ?? parsed.engine}（${parsed.detectedBy}）`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const handleDiscover = async () => {
    setDiscovering(true);
    setError(null);
    try {
      const res = await discoverDatabases(workspaceRoot, true);
      setDiscovered(res.discovered);
      setNotice(`已探测到 ${res.count} 个候选数据源（密码已自动脱敏）`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setDiscovering(false);
    }
  };

  const handleImportCandidate = (item: DiscoveredDataSource) => {
    setForm({
      name: item.name,
      engine: item.engine,
      environment: 'dev',
      readOnlyLock: true,
      host: item.host,
      port: item.port,
      database: item.database,
      username: item.username,
      password: '',
      filePath: item.filePath ?? '',
      sslMode: item.sslMode,
      sshHostId: '',
      maskSensitiveColumns: true,
      source: item.source,
    });
    setShowForm(true);
  };

  const handleSave = async () => {
    setError(null);
    try {
      const saved = await saveDbConnection(form);
      setShowForm(false);
      setActiveId(saved.id);
      setNotice(`已保存连接：${saved.name}`);
      await reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const handleTest = async (id: string) => {
    setTestingId(id);
    setError(null);
    try {
      const updated = await testDbConnection(id);
      setConnections((prev) => prev.map((c) => (c.id === id ? updated : c)));
      setNotice(`连接成功：${updated.name}（${updated.lastLatencyMs ?? 0} ms · ${updated.detectedVariant ?? updated.engine}）`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      await reload();
    } finally {
      setTestingId(null);
    }
  };

  const handleDelete = async (id: string) => {
    setError(null);
    try {
      await deleteDbConnection(id);
      setConnections((prev) => prev.filter((c) => c.id !== id));
      if (activeId === id) setActiveId('');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const handleLoadTables = async () => {
    if (!activeId) return;
    setError(null);
    try {
      const list = await listDbTables(activeId, undefined, tableSearch || undefined);
      setTables(list);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const handleRunSql = async () => {
    if (!activeId || !sqlText.trim()) return;
    setQueryBusy(true);
    setError(null);
    try {
      const res = await runDbReadonlyQuery(activeId, sqlText);
      setQueryResult(res);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setQueryBusy(false);
    }
  };

  const handleInspect = async () => {
    if (!activeId) return;
    setInspectBusy(true);
    setError(null);
    try {
      const rep = await inspectDatabase(activeId);
      setReport(rep);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setInspectBusy(false);
    }
  };

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/35 backdrop-blur-[1px]">
      <div
        data-testid="db-connector-drawer"
        className="flex h-full w-full max-w-2xl flex-col border-l shadow-2xl"
        style={{
          backgroundColor: 'var(--mo-bg-app)',
          borderColor: 'var(--mo-border-default)',
        }}
      >
        {/* Header */}
        <div
          className="flex items-center justify-between border-b px-4 py-3"
          style={{ borderColor: 'var(--mo-border-default)' }}
        >
          <div className="flex items-center gap-2">
            <Database className="h-4.5 w-4.5" style={{ color: 'var(--mo-accent-primary)' }} />
            <div>
              <h2 className="text-sm font-semibold" style={{ color: 'var(--mo-fg-primary)' }}>
                数据库连接器
              </h2>
              <p className="text-[11px]" style={{ color: 'var(--mo-fg-muted)' }}>
                自动识别多数据库 · SSH 隧道 · AST 安全查询 · 真实巡检
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="cursor-pointer rounded-lg p-1.5 hover:bg-black/5 dark:hover:bg-white/10"
            style={{ color: 'var(--mo-fg-muted)' }}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Tabs */}
        <div
          className="flex items-center gap-1 border-b px-4 pt-2"
          style={{ borderColor: 'var(--mo-border-default)' }}
        >
          {(
            [
              ['connections', '连接与自动发现'],
              ['console', '表结构与查询'],
              ['inspect', '数据源巡检'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className="cursor-pointer border-b-2 px-3 pb-2 text-xs font-medium transition-colors"
              style={{
                borderColor: tab === id ? 'var(--mo-accent-primary)' : 'transparent',
                color: tab === id ? 'var(--mo-fg-primary)' : 'var(--mo-fg-muted)',
              }}
            >
              {label}
            </button>
          ))}
        </div>

        {/* Notices */}
        {(error || notice) && (
          <div className="space-y-1 px-4 pt-2.5">
            {error && (
              <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-1.5 text-xs text-red-600 dark:text-red-300">
                {error}
              </div>
            )}
            {notice && !error && (
              <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-1.5 text-xs text-emerald-700 dark:text-emerald-300">
                {notice}
              </div>
            )}
          </div>
        )}

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4">
          {tab === 'connections' && (
            <div className="space-y-4">
              {/* Smart DSN bar */}
              <div
                className="space-y-2 rounded-xl border p-3"
                style={{ borderColor: 'var(--mo-border-default)', backgroundColor: 'var(--mo-bg-surface)' }}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5 text-xs font-medium" style={{ color: 'var(--mo-fg-primary)' }}>
                    <Wand2 className="h-3.5 w-3.5" />
                    粘贴连接串 / JDBC URL / SQLite 路径自动识别
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={handleDiscover}
                      disabled={discovering}
                      className="inline-flex cursor-pointer items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium hover:opacity-85 disabled:opacity-50"
                      style={{ borderColor: 'var(--mo-border-default)', color: 'var(--mo-fg-primary)' }}
                    >
                      {discovering ? <Loader2 className="h-3 w-3 animate-spin" /> : <Sparkles className="h-3 w-3" />}
                      一键探测
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowForm((v) => !v)}
                      className="inline-flex cursor-pointer items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium text-white"
                      style={{ backgroundColor: 'var(--mo-accent-primary)' }}
                    >
                      <Plus className="h-3 w-3" />
                      新建
                    </button>
                  </div>
                </div>
                <div className="flex gap-2">
                  <input
                    value={dsnInput}
                    onChange={(e) => setDsnInput(e.target.value)}
                    placeholder="postgres://user:pass@host:5432/db 或 jdbc:mysql://... 或 /path/to/app.db"
                    className="flex-1 rounded-lg border px-2.5 py-1.5 font-mono text-[11.5px] outline-none"
                    style={{
                      borderColor: 'var(--mo-border-default)',
                      backgroundColor: 'var(--mo-bg-app)',
                      color: 'var(--mo-fg-primary)',
                    }}
                  />
                  <button
                    type="button"
                    onClick={handleParseDsn}
                    className="cursor-pointer rounded-lg border px-3 py-1.5 text-xs font-medium hover:opacity-85"
                    style={{ borderColor: 'var(--mo-border-default)', color: 'var(--mo-fg-primary)' }}
                  >
                    识别
                  </button>
                </div>
              </div>

              {/* Discovered candidates */}
              {discovered.length > 0 && (
                <div className="space-y-2">
                  <div className="text-[11px] font-medium" style={{ color: 'var(--mo-fg-muted)' }}>
                    自动发现的候选数据源（{discovered.length}）
                  </div>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {discovered.map((d) => (
                      <button
                        key={d.id}
                        type="button"
                        onClick={() => handleImportCandidate(d)}
                        className="flex cursor-pointer items-center gap-2.5 rounded-xl border p-2.5 text-left hover:border-blue-500/50"
                        style={{
                          borderColor: 'var(--mo-border-default)',
                          backgroundColor: 'var(--mo-bg-surface)',
                        }}
                      >
                        <DbEngineIcon engine={d.engine} size={22} />
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-xs font-medium" style={{ color: 'var(--mo-fg-primary)' }}>
                            {d.name}
                          </div>
                          <div className="truncate text-[10.5px]" style={{ color: 'var(--mo-fg-muted)' }}>
                            {d.sourceDetail} {d.detectedVariant ? `· ${d.detectedVariant}` : ''}
                          </div>
                        </div>
                        <span className="rounded bg-black/5 px-1.5 py-0.5 text-[10px] dark:bg-white/10">
                          导入
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Create/edit form */}
              {showForm && (
                <div
                  className="space-y-3 rounded-xl border p-3.5"
                  style={{ borderColor: 'var(--mo-border-default)', backgroundColor: 'var(--mo-bg-surface)' }}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold" style={{ color: 'var(--mo-fg-primary)' }}>
                      配置数据源
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowForm(false)}
                      className="cursor-pointer text-[11px]"
                      style={{ color: 'var(--mo-fg-muted)' }}
                    >
                      收起
                    </button>
                  </div>

                  {/* Engine icon grid */}
                  <div className="grid grid-cols-4 gap-1.5 sm:grid-cols-7">
                    {PRIMARY_DB_ENGINES.map((eng) => {
                      const meta = DB_ENGINE_META[eng];
                      const active = form.engine === eng;
                      return (
                        <button
                          key={eng}
                          type="button"
                          onClick={() =>
                            setForm((f) => ({
                              ...f,
                              engine: eng as DbEngineId,
                              port: meta.defaultPort,
                            }))
                          }
                          title={meta.label}
                          className="flex cursor-pointer flex-col items-center gap-1 rounded-lg border p-1.5 text-[10px] transition-colors"
                          style={{
                            borderColor: active ? 'var(--mo-accent-primary)' : 'var(--mo-border-default)',
                            backgroundColor: active ? 'rgba(59,130,246,0.1)' : 'transparent',
                            color: 'var(--mo-fg-secondary)',
                          }}
                        >
                          <DbEngineIcon engine={eng} size={18} />
                          <span className="max-w-full truncate">{meta.label}</span>
                        </button>
                      );
                    })}
                  </div>

                  <div className="grid grid-cols-2 gap-2.5 text-xs">
                    <input
                      placeholder="连接名称"
                      value={form.name}
                      onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                      className="rounded-lg border px-2.5 py-1.5 outline-none"
                      style={{ borderColor: 'var(--mo-border-default)', backgroundColor: 'var(--mo-bg-app)', color: 'var(--mo-fg-primary)' }}
                    />
                    <select
                      value={form.environment}
                      onChange={(e) => {
                        const env = e.target.value as DbEnvironment;
                        setForm((f) => ({ ...f, environment: env, readOnlyLock: env === 'prod' ? true : f.readOnlyLock }));
                      }}
                      className="rounded-lg border px-2.5 py-1.5 outline-none"
                      style={{ borderColor: 'var(--mo-border-default)', backgroundColor: 'var(--mo-bg-app)', color: 'var(--mo-fg-primary)' }}
                    >
                      <option value="dev">开发 (Dev)</option>
                      <option value="staging">测试 (Staging)</option>
                      <option value="prod">生产 (Prod · 默认只读)</option>
                    </select>

                    {DB_ENGINE_META[form.engine]?.fileBased ? (
                      <input
                        placeholder="SQLite 文件绝对路径"
                        value={form.filePath ?? ''}
                        onChange={(e) => setForm((f) => ({ ...f, filePath: e.target.value }))}
                        className="col-span-2 rounded-lg border px-2.5 py-1.5 font-mono outline-none"
                        style={{ borderColor: 'var(--mo-border-default)', backgroundColor: 'var(--mo-bg-app)', color: 'var(--mo-fg-primary)' }}
                      />
                    ) : (
                      <>
                        <input
                          placeholder="Host"
                          value={form.host ?? ''}
                          onChange={(e) => setForm((f) => ({ ...f, host: e.target.value }))}
                          className="rounded-lg border px-2.5 py-1.5 outline-none"
                          style={{ borderColor: 'var(--mo-border-default)', backgroundColor: 'var(--mo-bg-app)', color: 'var(--mo-fg-primary)' }}
                        />
                        <input
                          type="number"
                          placeholder="Port"
                          value={form.port ?? 0}
                          onChange={(e) => setForm((f) => ({ ...f, port: Number(e.target.value) || 0 }))}
                          className="rounded-lg border px-2.5 py-1.5 outline-none"
                          style={{ borderColor: 'var(--mo-border-default)', backgroundColor: 'var(--mo-bg-app)', color: 'var(--mo-fg-primary)' }}
                        />
                        <input
                          placeholder="Database / Schema"
                          value={form.database ?? ''}
                          onChange={(e) => setForm((f) => ({ ...f, database: e.target.value }))}
                          className="rounded-lg border px-2.5 py-1.5 outline-none"
                          style={{ borderColor: 'var(--mo-border-default)', backgroundColor: 'var(--mo-bg-app)', color: 'var(--mo-fg-primary)' }}
                        />
                        <input
                          placeholder="Username"
                          value={form.username ?? ''}
                          onChange={(e) => setForm((f) => ({ ...f, username: e.target.value }))}
                          className="rounded-lg border px-2.5 py-1.5 outline-none"
                          style={{ borderColor: 'var(--mo-border-default)', backgroundColor: 'var(--mo-bg-app)', color: 'var(--mo-fg-primary)' }}
                        />
                        <input
                          type="password"
                          placeholder="密码（加密写入系统钥匙串）"
                          value={form.password ?? ''}
                          onChange={(e) => setForm((f) => ({ ...f, password: e.target.value }))}
                          className="rounded-lg border px-2.5 py-1.5 outline-none"
                          style={{ borderColor: 'var(--mo-border-default)', backgroundColor: 'var(--mo-bg-app)', color: 'var(--mo-fg-primary)' }}
                        />
                        <select
                          value={form.sslMode}
                          onChange={(e) => setForm((f) => ({ ...f, sslMode: e.target.value as DbSslMode }))}
                          className="rounded-lg border px-2.5 py-1.5 outline-none"
                          style={{ borderColor: 'var(--mo-border-default)', backgroundColor: 'var(--mo-bg-app)', color: 'var(--mo-fg-primary)' }}
                        >
                          <option value="disable">TLS: 关闭</option>
                          <option value="prefer">TLS: 优先</option>
                          <option value="require">TLS: 强制</option>
                          <option value="verify_full">TLS: 校验完整证书</option>
                        </select>
                        <select
                          value={form.sshHostId ?? ''}
                          onChange={(e) => setForm((f) => ({ ...f, sshHostId: e.target.value }))}
                          className="col-span-2 rounded-lg border px-2.5 py-1.5 outline-none"
                          style={{ borderColor: 'var(--mo-border-default)', backgroundColor: 'var(--mo-bg-app)', color: 'var(--mo-fg-primary)' }}
                        >
                          <option value="">直连（不走 SSH 隧道）</option>
                          {sshHosts.map((h) => (
                            <option key={h.id} value={h.id}>
                              SSH 隧道: {h.name} ({h.hostname})
                            </option>
                          ))}
                        </select>
                      </>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-3">
                      <label className="flex cursor-pointer items-center gap-1.5" style={{ color: 'var(--mo-fg-secondary)' }}>
                        <input
                          type="checkbox"
                          checked={Boolean(form.readOnlyLock)}
                          onChange={(e) => setForm((f) => ({ ...f, readOnlyLock: e.target.checked }))}
                        />
                        只读锁
                      </label>
                      <label className="flex cursor-pointer items-center gap-1.5" style={{ color: 'var(--mo-fg-secondary)' }}>
                        <input
                          type="checkbox"
                          checked={Boolean(form.maskSensitiveColumns)}
                          onChange={(e) => setForm((f) => ({ ...f, maskSensitiveColumns: e.target.checked }))}
                        />
                        敏感列脱敏
                      </label>
                    </div>
                    <button
                      type="button"
                      onClick={handleSave}
                      className="cursor-pointer rounded-lg px-3.5 py-1.5 text-xs font-medium text-white"
                      style={{ backgroundColor: 'var(--mo-accent-primary)' }}
                    >
                      保存连接
                    </button>
                  </div>
                </div>
              )}

              {/* Saved Connections */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-medium" style={{ color: 'var(--mo-fg-muted)' }}>
                    已保存连接（{connections.length}）
                  </span>
                  <button
                    type="button"
                    onClick={reload}
                    className="inline-flex cursor-pointer items-center gap-1 text-[11px]"
                    style={{ color: 'var(--mo-fg-muted)' }}
                  >
                    <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} />
                    刷新
                  </button>
                </div>
                {connections.length === 0 ? (
                  <div
                    className="rounded-xl border border-dashed px-4 py-8 text-center text-xs"
                    style={{ borderColor: 'var(--mo-border-default)', color: 'var(--mo-fg-muted)' }}
                  >
                    暂无已保存连接。点击上方「一键探测」或粘贴连接串快速接入。
                  </div>
                ) : (
                  connections.map((c) => (
                    <div
                      key={c.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border p-3"
                      style={{
                        borderColor:
                          activeId === c.id ? 'var(--mo-accent-primary)' : 'var(--mo-border-default)',
                        backgroundColor: 'var(--mo-bg-surface)',
                      }}
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        <DbEngineIcon engine={c.engine} size={26} />
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="truncate text-xs font-semibold" style={{ color: 'var(--mo-fg-primary)' }}>
                              {c.name}
                            </span>
                            <span
                              className="rounded-full px-1.5 py-0.5 text-[10px] font-medium uppercase"
                              style={{
                                backgroundColor:
                                  c.environment === 'prod'
                                    ? 'rgba(239,68,68,0.14)'
                                    : 'rgba(100,116,139,0.14)',
                                color: c.environment === 'prod' ? '#ef4444' : 'var(--mo-fg-secondary)',
                              }}
                            >
                              {c.environment}
                            </span>
                            {c.readOnlyLock && (
                              <span className="inline-flex items-center gap-0.5 rounded-full bg-emerald-500/12 px-1.5 py-0.5 text-[10px] text-emerald-700 dark:text-emerald-300">
                                <Lock className="h-2.5 w-2.5" /> 只读
                              </span>
                            )}
                            {c.sshHostId && (
                              <span className="rounded-full bg-violet-500/12 px-1.5 py-0.5 text-[10px] text-violet-600 dark:text-violet-300">
                                SSH 隧道
                              </span>
                            )}
                          </div>
                          <div className="truncate font-mono text-[10.5px]" style={{ color: 'var(--mo-fg-muted)' }}>
                            {c.filePath
                              ? c.filePath
                              : `${c.username ? `${c.username}@` : ''}${c.host}:${c.port}/${c.database}`}
                            {c.detectedVersion ? ` · ${c.detectedVariant ?? ''} ${c.detectedVersion}` : ''}
                            {c.status === 'connected' && c.lastLatencyMs !== undefined
                              ? ` · ${c.lastLatencyMs}ms`
                              : ''}
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleTest(c.id)}
                          disabled={testingId === c.id}
                          className="inline-flex cursor-pointer items-center gap-1 rounded-lg border px-2 py-1 text-[11px] hover:opacity-85 disabled:opacity-50"
                          style={{ borderColor: 'var(--mo-border-default)', color: 'var(--mo-fg-secondary)' }}
                        >
                          {testingId === c.id ? (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          ) : (
                            <CheckCircle2 className="h-3 w-3" />
                          )}
                          测试
                        </button>
                        {onAttachToChat && (
                          <button
                            type="button"
                            onClick={() => {
                              onAttachToChat(`@db:${c.name} `);
                              onClose();
                            }}
                            className="cursor-pointer rounded-lg border px-2 py-1 text-[11px] hover:opacity-85"
                            style={{ borderColor: 'var(--mo-border-default)', color: 'var(--mo-fg-secondary)' }}
                          >
                            对话引用
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => handleDelete(c.id)}
                          className="cursor-pointer rounded-lg p-1.5 text-red-500 hover:bg-red-500/10"
                          title="删除连接"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {tab === 'console' && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={activeId}
                  onChange={(e) => setActiveId(e.target.value)}
                  className="rounded-lg border px-2.5 py-1.5 text-xs outline-none"
                  style={{ borderColor: 'var(--mo-border-default)', backgroundColor: 'var(--mo-bg-surface)', color: 'var(--mo-fg-primary)' }}
                >
                  <option value="">选择数据源...</option>
                  {connections.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({DB_ENGINE_META[c.engine]?.label ?? c.engine})
                    </option>
                  ))}
                </select>
                <div className="flex flex-1 items-center gap-1.5">
                  <input
                    value={tableSearch}
                    onChange={(e) => setTableSearch(e.target.value)}
                    placeholder="过滤表名..."
                    className="flex-1 rounded-lg border px-2.5 py-1.5 text-xs outline-none"
                    style={{ borderColor: 'var(--mo-border-default)', backgroundColor: 'var(--mo-bg-surface)', color: 'var(--mo-fg-primary)' }}
                  />
                  <button
                    type="button"
                    onClick={handleLoadTables}
                    className="inline-flex cursor-pointer items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs"
                    style={{ borderColor: 'var(--mo-border-default)', color: 'var(--mo-fg-primary)' }}
                  >
                    <Search className="h-3.5 w-3.5" />
                    加载表
                  </button>
                </div>
              </div>

              {tables.length > 0 && (
                <div className="flex max-h-28 flex-wrap gap-1.5 overflow-y-auto rounded-lg border p-2" style={{ borderColor: 'var(--mo-border-default)' }}>
                  {tables.map((tb) => (
                    <button
                      key={`${tb.schema}.${tb.name}`}
                      type="button"
                      onClick={() => setSqlText(`SELECT * FROM ${tb.name} LIMIT 50`)}
                      className="cursor-pointer rounded-md border px-2 py-0.5 font-mono text-[11px] hover:border-blue-500/50"
                      style={{ borderColor: 'var(--mo-border-default)', backgroundColor: 'var(--mo-bg-surface)', color: 'var(--mo-fg-secondary)' }}
                    >
                      {tb.name}
                    </button>
                  ))}
                </div>
              )}

              <textarea
                rows={4}
                value={sqlText}
                onChange={(e) => setSqlText(e.target.value)}
                className="w-full rounded-xl border p-3 font-mono text-xs outline-none"
                style={{ borderColor: 'var(--mo-border-default)', backgroundColor: 'var(--mo-bg-surface)', color: 'var(--mo-fg-primary)' }}
                placeholder="输入只读 SQL（自动 AST 校验 + LIMIT 保护 + 敏感列脱敏）"
              />
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={handleRunSql}
                  disabled={queryBusy || !activeId}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-medium text-white disabled:opacity-50"
                  style={{ backgroundColor: 'var(--mo-accent-primary)' }}
                >
                  {queryBusy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  执行只读查询
                </button>
              </div>
              {queryResult && <DbQueryResultCard result={queryResult} />}
            </div>
          )}

          {tab === 'inspect' && (
            <div className="space-y-3">
              <div className="flex items-center gap-2">
                <select
                  value={activeId}
                  onChange={(e) => setActiveId(e.target.value)}
                  className="flex-1 rounded-lg border px-2.5 py-1.5 text-xs outline-none"
                  style={{ borderColor: 'var(--mo-border-default)', backgroundColor: 'var(--mo-bg-surface)', color: 'var(--mo-fg-primary)' }}
                >
                  <option value="">选择数据源...</option>
                  {connections.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({DB_ENGINE_META[c.engine]?.label ?? c.engine})
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={handleInspect}
                  disabled={inspectBusy || !activeId}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-medium text-white disabled:opacity-50"
                  style={{ backgroundColor: 'var(--mo-accent-primary)' }}
                >
                  {inspectBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Activity className="h-3.5 w-3.5" />}
                  运行巡检
                </button>
              </div>
              {report ? (
                <div
                  className="space-y-3 rounded-xl border p-4 text-xs"
                  style={{ borderColor: 'var(--mo-border-default)', backgroundColor: 'var(--mo-bg-surface)' }}
                >
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <DbEngineIcon engine={report.engine} size={24} />
                      <div>
                        <div className="font-semibold" style={{ color: 'var(--mo-fg-primary)' }}>
                          {report.variant} {report.version}
                        </div>
                        <div className="text-[11px]" style={{ color: 'var(--mo-fg-muted)' }}>
                          {report.summary}
                        </div>
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="text-2xl font-bold" style={{ color: report.healthScore >= 85 ? '#10b981' : report.healthScore >= 65 ? '#f59e0b' : '#ef4444' }}>
                        {report.healthScore}
                      </div>
                      <div className="text-[10px]" style={{ color: 'var(--mo-fg-muted)' }}>
                        评级 {report.grade}
                      </div>
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                    {Object.entries(report.metrics).map(([k, v]) => (
                      <div key={k} className="rounded-lg border p-2" style={{ borderColor: 'var(--mo-border-default)' }}>
                        <div className="truncate text-[10px]" style={{ color: 'var(--mo-fg-muted)' }}>{k}</div>
                        <div className="truncate font-mono text-xs font-semibold" style={{ color: 'var(--mo-fg-primary)' }}>{String(v ?? '—')}</div>
                      </div>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="rounded-xl border border-dashed px-4 py-8 text-center text-xs" style={{ borderColor: 'var(--mo-border-default)', color: 'var(--mo-fg-muted)' }}>
                  选择数据源后点击「运行巡检」查看真实指标与健康评分。
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
