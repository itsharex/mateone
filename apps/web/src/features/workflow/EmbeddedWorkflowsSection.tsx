import { useEffect, useState } from 'react';
import { Play, Plus, Workflow } from 'lucide-react';
import { useI18n } from '../../i18n';
import { listWorkflows, type WorkflowDef } from './workflowApi';
import { WorkflowRunnerModal } from './WorkflowRunnerModal';

export function EmbeddedWorkflowsSection({
  appId,
  pluginId,
  workspaceRoot,
  defaultMcpTool,
  onBeforeOpenRunner,
}: {
  appId?: string;
  pluginId?: string;
  workspaceRoot?: string;
  defaultMcpTool?: string;
  onBeforeOpenRunner?: () => void;
}) {
  const { t } = useI18n();
  const [items, setItems] = useState<WorkflowDef[]>([]);
  const [runnerOpen, setRunnerOpen] = useState(false);
  const [runnerMode, setRunnerMode] = useState<'run' | 'create'>('run');
  const [targetWfId, setTargetWfId] = useState<string | undefined>(undefined);

  useEffect(() => {
    let cancelled = false;
    void listWorkflows({ workspaceRoot, appId, pluginId })
      .then((rows) => {
        if (!cancelled) setItems(Array.isArray(rows) ? rows : []);
      })
      .catch(() => {
        if (!cancelled) setItems([]);
      });
    return () => {
      cancelled = true;
    };
  }, [workspaceRoot, appId, pluginId, runnerOpen]);

  const openRunner = (mode: 'run' | 'create', wfId?: string) => {
    onBeforeOpenRunner?.();
    setRunnerMode(mode);
    setTargetWfId(wfId);
    setRunnerOpen(true);
  };

  return (
    <div
      data-testid="embedded-workflows-section"
      className="space-y-2 rounded-xl border p-3"
      style={{
        backgroundColor: 'var(--mo-bg-canvas)',
        borderColor: 'var(--mo-border-default)',
      }}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-[11px] font-semibold" style={{ color: 'var(--mo-fg-primary)' }}>
          <Workflow className="h-3.5 w-3.5 opacity-75" />
          <span>{t('wfRunner.sectionTitle')}</span>
          {items.length > 0 && (
            <span className="font-mono text-[10px] opacity-65">({items.length})</span>
          )}
        </div>
        <button
          type="button"
          data-testid="embedded-workflow-new-btn"
          onClick={() => openRunner('create')}
          className="mo-hover inline-flex h-6 cursor-pointer items-center gap-1 rounded-full border px-2 text-[10.5px] font-medium"
          style={{
            borderColor: 'var(--mo-border-default)',
            color: 'var(--mo-fg-secondary)',
          }}
        >
          <Plus className="h-3 w-3" />
          <span>{t('wfRunner.tabCreate')}</span>
        </button>
      </div>

      {items.length === 0 ? (
        <div className="text-[11px]" style={{ color: 'var(--mo-fg-muted)' }}>
          {t('wfRunner.empty')}
        </div>
      ) : (
        <div className="space-y-1.5">
          {items.slice(0, 4).map((wf) => (
            <div
              key={wf.id}
              className="flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-[11px]"
              style={{
                backgroundColor: 'var(--mo-bg-surface)',
                borderColor: 'var(--mo-border-default)',
              }}
            >
              <div className="min-w-0 flex-1">
                <div className="truncate font-medium" style={{ color: 'var(--mo-fg-primary)' }}>
                  {wf.name}
                </div>
                <div className="truncate text-[10px]" style={{ color: 'var(--mo-fg-muted)' }}>
                  {wf.source === 'workspace' ? '.mateone' : wf.source} · {wf.steps.length} steps
                </div>
              </div>
              <button
                type="button"
                data-testid={`embedded-workflow-run-${wf.id}`}
                onClick={() => openRunner('run', wf.id)}
                className="mo-hover inline-flex h-6 shrink-0 cursor-pointer items-center gap-1 rounded-full px-2.5 text-[10.5px] font-medium"
                style={{
                  backgroundColor: 'var(--mo-send-bg)',
                  color: 'var(--mo-send-fg)',
                }}
              >
                <Play className="h-2.5 w-2.5 fill-current" />
                <span>{t('wfRunner.runBtn')}</span>
              </button>
            </div>
          ))}
        </div>
      )}

      <WorkflowRunnerModal
        open={runnerOpen}
        onClose={() => setRunnerOpen(false)}
        workspaceRoot={workspaceRoot}
        appId={appId}
        pluginId={pluginId}
        initialWorkflowId={targetWfId}
        initialMode={runnerMode}
        defaultMcpTool={defaultMcpTool}
      />
    </div>
  );
}
