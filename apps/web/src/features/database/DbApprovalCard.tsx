import { useState } from 'react';
import { AlertTriangle, Check, ShieldAlert, X } from 'lucide-react';
import {
  approveDbProposal,
  executeGuardedDbSql,
  type DbSqlProposal,
  type QueryResult,
} from './dbApi';

export function DbApprovalCard({
  proposal,
  onExecuted,
  onUpdated,
}: {
  proposal: DbSqlProposal;
  onExecuted?: (res: QueryResult) => void;
  onUpdated?: (prop: DbSqlProposal) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const isHigh = proposal.analysis.classification === 'high_risk';

  const handleDecision = async (approved: boolean) => {
    setBusy(true);
    setErr(null);
    try {
      const updated = await approveDbProposal(proposal.connectionId, proposal.id, approved);
      onUpdated?.(updated);
      if (approved && updated.approvalToken) {
        const res = await executeGuardedDbSql(
          proposal.connectionId,
          proposal.sql,
          updated.approvalToken,
        );
        onExecuted?.(res);
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="space-y-2.5 rounded-xl border p-3 text-xs"
      style={{
        borderColor: isHigh ? 'rgba(239,68,68,0.45)' : 'rgba(245,158,11,0.45)',
        backgroundColor: isHigh ? 'rgba(239,68,68,0.06)' : 'rgba(245,158,11,0.06)',
      }}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 font-semibold" style={{ color: 'var(--mo-fg-primary)' }}>
          {isHigh ? (
            <ShieldAlert className="h-4 w-4 text-red-500" />
          ) : (
            <AlertTriangle className="h-4 w-4 text-amber-500" />
          )}
          <span>{isHigh ? '高危 SQL 变更审批' : '受控写入 SQL 审批'}</span>
          <span className="rounded px-1.5 py-0.5 font-mono text-[10px] uppercase opacity-80">
            {proposal.analysis.statementKind}
          </span>
        </div>
        <span className="text-[11px] opacity-70">{proposal.status}</span>
      </div>

      {proposal.rationale && (
        <p style={{ color: 'var(--mo-fg-secondary)' }}>{proposal.rationale}</p>
      )}

      <pre
        className="overflow-x-auto rounded-lg border p-2.5 font-mono text-[11px]"
        style={{
          borderColor: 'var(--mo-border-default)',
          backgroundColor: 'var(--mo-bg-surface)',
          color: 'var(--mo-fg-primary)',
        }}
      >
        {proposal.sql}
      </pre>

      {proposal.analysis.warnings.length > 0 && (
        <ul className="list-disc space-y-0.5 pl-4 text-[11px] text-amber-700 dark:text-amber-300">
          {proposal.analysis.warnings.map((w, i) => (
            <li key={i}>{w}</li>
          ))}
        </ul>
      )}

      {proposal.explainPreview && (
        <details className="text-[11px]">
          <summary className="cursor-pointer font-medium" style={{ color: 'var(--mo-fg-secondary)' }}>
            查看 EXPLAIN 影响评估
          </summary>
          <pre
            className="mt-1 max-h-32 overflow-auto rounded-md p-2 font-mono text-[10.5px]"
            style={{ backgroundColor: 'var(--mo-bg-surface)', color: 'var(--mo-fg-muted)' }}
          >
            {proposal.explainPreview}
          </pre>
        </details>
      )}

      {err && <div className="text-[11px] text-red-500">{err}</div>}

      {proposal.status === 'pending' && (
        <div className="flex items-center justify-end gap-2 pt-1">
          <button
            type="button"
            disabled={busy}
            onClick={() => handleDecision(false)}
            className="inline-flex cursor-pointer items-center gap-1 rounded-lg border px-2.5 py-1 text-[11.5px] font-medium hover:opacity-80 disabled:opacity-50"
            style={{ borderColor: 'var(--mo-border-default)', color: 'var(--mo-fg-secondary)' }}
          >
            <X className="h-3.5 w-3.5" />
            拒绝
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => handleDecision(true)}
            className="inline-flex cursor-pointer items-center gap-1 rounded-lg px-2.5 py-1 text-[11.5px] font-medium text-white hover:opacity-90 disabled:opacity-50"
            style={{ backgroundColor: isHigh ? '#dc2626' : '#d97706' }}
          >
            <Check className="h-3.5 w-3.5" />
            批准并执行一次
          </button>
        </div>
      )}
    </div>
  );
}
