import { getConnectionConfig } from '../../lib/connection';
import type { DbEngineId } from './icons/dbIcons';

export type DbEnvironment = 'dev' | 'staging' | 'prod';
export type DbSslMode = 'disable' | 'prefer' | 'require' | 'verify_full';
export type SqlRiskClass = 'safe_read' | 'guarded_write' | 'high_risk';

export const OPEN_DB_DRAWER_EVENT = 'mateone:open-db-drawer';

export interface DbFingerprint {
  serverVersion: string;
  variant: string;
  charset?: string;
  timezone?: string;
  isReadOnlyReplica: boolean;
  capabilities: {
    hasPgStatStatements: boolean;
    hasPerformanceSchema: boolean;
    hasSysSchema: boolean;
    canExplain: boolean;
    isSuperuserOrAdmin: boolean;
  };
}

export interface DbConnectionAsset {
  id: string;
  name: string;
  engine: DbEngineId;
  detectedVariant?: string;
  detectedVersion?: string;
  environment: DbEnvironment;
  readOnlyLock: boolean;
  host: string;
  port: number;
  database: string;
  username: string;
  filePath?: string;
  sslMode: DbSslMode;
  sshHostId?: string;
  tags: string[];
  maskSensitiveColumns: boolean;
  maxRows: number;
  timeoutSecs: number;
  hasPasswordSecret: boolean;
  status: 'unknown' | 'connected' | 'error';
  lastError?: string;
  lastLatencyMs?: number;
  fingerprint?: DbFingerprint;
  source: string;
  notes: string;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface UpsertDbConnectionPayload {
  id?: string;
  name: string;
  engine: DbEngineId;
  environment?: DbEnvironment;
  readOnlyLock?: boolean;
  host?: string;
  port?: number;
  database?: string;
  username?: string;
  password?: string;
  clearPassword?: boolean;
  filePath?: string;
  sslMode?: DbSslMode;
  sshHostId?: string;
  tags?: string[];
  maskSensitiveColumns?: boolean;
  maxRows?: number;
  timeoutSecs?: number;
  source?: string;
  notes?: string;
}

export interface ParsedDsn {
  engine: DbEngineId;
  host: string;
  port: number;
  database: string;
  username: string;
  hasPassword: boolean;
  password?: string;
  filePath?: string;
  sslMode: DbSslMode;
  detectedBy: string;
}

export interface DiscoveredDataSource {
  id: string;
  engine: DbEngineId;
  name: string;
  source: string;
  sourceDetail: string;
  host: string;
  port: number;
  database: string;
  username: string;
  filePath?: string;
  sslMode: DbSslMode;
  hasSecret: boolean;
  secretPreview?: string;
  detectedVersion?: string;
  detectedVariant?: string;
  confidence: number;
}

export interface QueryResult {
  columns: string[];
  columnTypes: string[];
  rows: unknown[][];
  rowCount: number;
  affectedRows?: number;
  elapsedMs: number;
  truncated: boolean;
  limitInjected: boolean;
  maskedColumns: string[];
  executedSql: string;
}

export interface SqlAnalysis {
  originalSql: string;
  rewrittenSql: string;
  classification: SqlRiskClass;
  statementKind: string;
  allowedDirectRead: boolean;
  requiresApproval: boolean;
  limitInjected: boolean;
  warnings: string[];
  blockReason?: string;
}

export interface DbSqlProposal {
  id: string;
  connectionId: string;
  sql: string;
  sqlSha256: string;
  analysis: SqlAnalysis;
  rationale: string;
  explainPreview?: string;
  status: 'pending' | 'approved' | 'rejected' | 'executed' | 'expired';
  approvalToken?: string;
  createdAtMs: number;
  expiresAtMs: number;
}

export interface TableSummary {
  schema: string;
  name: string;
  tableType: string;
  estimatedRows?: number;
  sizeBytes?: number;
  comment?: string;
}

export interface TableDetail {
  schema: string;
  name: string;
  columns: Array<{
    name: string;
    dataType: string;
    nullable: boolean;
    defaultValue?: string;
    isPrimaryKey: boolean;
    comment?: string;
  }>;
  primaryKey: string[];
  indexes: Array<{
    name: string;
    columns: string[];
    unique: boolean;
    primary: boolean;
    indexType?: string;
  }>;
  foreignKeys: Array<{
    name: string;
    column: string;
    refTable: string;
    refColumn: string;
  }>;
  ddl?: string;
  estimatedRows?: number;
  sizeBytes?: number;
}

export interface DbAuditEntry {
  id: number;
  tsMs: number;
  connectionId: string;
  connectionName: string;
  engine: string;
  action: string;
  sqlHash: string;
  sqlPreview: string;
  classification: SqlRiskClass;
  decision: string;
  rowCount?: number;
  elapsedMs: number;
  error?: string;
}

export interface DbInspectionReport {
  connectionId: string;
  name?: string;
  engine: DbEngineId;
  variant: string;
  version: string;
  inspectedAtMs?: number;
  elapsedMs?: number;
  healthScore: number;
  grade: string;
  summary: string;
  metrics: Record<string, unknown>;
  checks?: Array<{ name: string; status: string; detail: string }>;
  findings: Array<{
    severity: 'P0' | 'P1' | 'P2' | 'Info';
    category: string;
    title: string;
    detail: string;
    evidence?: string;
    suggestedSql?: string;
  }>;
  skippedChecks: Array<{ check: string; reason: string }>;
  markdown?: string;
}

async function dbFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const base = getConnectionConfig().localRuntimeUrl.replace(/\/+$/, '');
  const resp = await fetch(`${base}${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });
  const text = await resp.text();
  let json: unknown = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = { raw: text };
  }
  if (!resp.ok) {
    const errMsg =
      json && typeof json === 'object' && 'error' in json
        ? String((json as { error: unknown }).error)
        : `HTTP ${resp.status}`;
    throw new Error(errMsg);
  }
  return json as T;
}

export const listDbConnections = () => dbFetch<DbConnectionAsset[]>('/v1/db/connections');

export const saveDbConnection = (payload: UpsertDbConnectionPayload) =>
  dbFetch<DbConnectionAsset>(
    payload.id ? `/v1/db/connections/${encodeURIComponent(payload.id)}` : '/v1/db/connections',
    {
      method: payload.id ? 'PUT' : 'POST',
      body: JSON.stringify(payload),
    },
  );

export const deleteDbConnection = (id: string) =>
  dbFetch<{ deleted: boolean }>(`/v1/db/connections/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });

export const testDbConnection = (id: string) =>
  dbFetch<DbConnectionAsset>(`/v1/db/connections/${encodeURIComponent(id)}/test`, {
    method: 'POST',
    body: '{}',
  });

export const parseDbDsn = (dsn: string) =>
  dbFetch<ParsedDsn>('/v1/db/parse-dsn', {
    method: 'POST',
    body: JSON.stringify({ dsn }),
  });

export const discoverDatabases = (workspaceRoot?: string, probeLocal = true) =>
  dbFetch<{ discovered: DiscoveredDataSource[]; count: number }>('/v1/db/discover', {
    method: 'POST',
    body: JSON.stringify({ workspaceRoot, probeLocal }),
  });

export const listDbSchemas = (id: string) =>
  dbFetch<{ schemas: string[]; defaultSchema?: string }>(
    `/v1/db/connections/${encodeURIComponent(id)}/schemas`,
  );

export const listDbTables = (id: string, schema?: string, search?: string) => {
  const qs = new URLSearchParams();
  if (schema) qs.set('schema', schema);
  if (search) qs.set('search', search);
  const s = qs.toString();
  return dbFetch<TableSummary[]>(
    `/v1/db/connections/${encodeURIComponent(id)}/tables${s ? `?${s}` : ''}`,
  );
};

export const describeDbTable = (id: string, table: string, schema?: string) => {
  const s = schema ? `?schema=${encodeURIComponent(schema)}` : '';
  return dbFetch<TableDetail>(
    `/v1/db/connections/${encodeURIComponent(id)}/tables/${encodeURIComponent(table)}${s}`,
  );
};

export const runDbReadonlyQuery = (id: string, sql: string, maxRows?: number) =>
  dbFetch<QueryResult>(`/v1/db/connections/${encodeURIComponent(id)}/query`, {
    method: 'POST',
    body: JSON.stringify({ sql, maxRows }),
  });

export const explainDbSql = (id: string, sql: string) =>
  dbFetch<{ sql: string; planText: string; elapsedMs: number }>(
    `/v1/db/connections/${encodeURIComponent(id)}/explain`,
    {
      method: 'POST',
      body: JSON.stringify({ sql }),
    },
  );

export const approveDbProposal = (connectionId: string, proposalId: string, approved: boolean) =>
  dbFetch<DbSqlProposal>(
    `/v1/db/connections/${encodeURIComponent(connectionId)}/execute/approve`,
    {
      method: 'POST',
      body: JSON.stringify({ proposalId, approved }),
    },
  );

export const executeGuardedDbSql = (connectionId: string, sql: string, approvalToken?: string) =>
  dbFetch<QueryResult>(`/v1/db/connections/${encodeURIComponent(connectionId)}/execute`, {
    method: 'POST',
    body: JSON.stringify({ sql, approvalToken }),
  });

export const inspectDatabase = (id: string) =>
  dbFetch<DbInspectionReport>(`/v1/db/connections/${encodeURIComponent(id)}/inspect`, {
    method: 'POST',
    body: '{}',
  });

export const listDbAudit = (connectionId?: string, limit = 100) => {
  const qs = new URLSearchParams();
  if (connectionId) qs.set('connectionId', connectionId);
  qs.set('limit', String(limit));
  return dbFetch<DbAuditEntry[]>(`/v1/db/audit?${qs.toString()}`);
};

export function parseDbSlashCommand(
  input: string,
): { action: 'open' | 'discover' | 'inspect' | 'query'; target?: string; prompt?: string } | null {
  const trimmed = input.trim();
  if (trimmed === '/db') return { action: 'open' };
  if (!trimmed.startsWith('/db ')) return null;
  const rest = trimmed.slice(4).trim();
  if (rest === 'discover' || rest === 'scan') return { action: 'discover' };
  if (rest.startsWith('inspect ')) {
    return { action: 'inspect', target: rest.slice(8).trim() };
  }
  const spaceIdx = rest.indexOf(' ');
  if (spaceIdx === -1) return { action: 'open', target: rest };
  return {
    action: 'query',
    target: rest.slice(0, spaceIdx).trim(),
    prompt: rest.slice(spaceIdx + 1).trim(),
  };
}

export function openDbDrawer(detail?: { tab?: 'connections' | 'console' | 'inspect' | 'audit'; connectionId?: string }) {
  window.dispatchEvent(new CustomEvent(OPEN_DB_DRAWER_EVENT, { detail }));
}
