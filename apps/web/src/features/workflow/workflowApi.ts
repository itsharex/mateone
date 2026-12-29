import { getConnectionConfig } from '../../lib/connection';

export type WorkflowInputKind = 'string' | 'number' | 'boolean' | 'path' | 'enum';

export interface WorkflowInputSpec {
  name: string;
  type: WorkflowInputKind;
  required?: boolean;
  default?: string | number | boolean | null;
  description?: string | null;
  sensitive?: boolean;
  options?: string[] | null;
}

export type WorkflowStepAction =
  | { kind: 'shell'; command: string; cwd?: string | null; timeoutSecs?: number | null }
  | { kind: 'mcp'; tool: string; args?: Record<string, unknown> }
  | {
      kind: 'assert';
      var: string;
      contains?: string | null;
      notContains?: string | null;
      equals?: string | null;
    }
  | { kind: 'approval'; message: string; previewVar?: string | null }
  | { kind: 'sleep'; seconds: number }
  | { kind: 'agentPrompt'; prompt: string };

export interface WorkflowStep {
  id: string;
  name: string;
  description?: string;
  onError?: 'abort' | 'continue';
  capture?: string | null;
  action: WorkflowStepAction;
}

export interface WorkflowDef {
  id: string;
  name: string;
  description: string;
  source: 'builtin' | 'user' | 'workspace';
  appIds: string[];
  pluginIds: string[];
  inputs: WorkflowInputSpec[];
  steps: WorkflowStep[];
  createdAt?: number;
  updatedAt?: number;
}

export interface WorkflowStepTrace {
  stepId: string;
  stepName: string;
  kind: string;
  status:
    | 'pending'
    | 'running'
    | 'completed'
    | 'failed'
    | 'skipped'
    | 'waiting_approval'
    | 'handoff';
  durationMs: number;
  output?: string | null;
  error?: string | null;
  capturedVar?: string | null;
  approvalMessage?: string | null;
  handoffPrompt?: string | null;
}

export interface WorkflowRunRecord {
  id: string;
  workflowId: string;
  workflowName: string;
  workspaceRoot: string;
  status: 'running' | 'completed' | 'failed' | 'waiting_approval' | 'rejected' | 'handoff';
  dryRun: boolean;
  inputsMasked: Record<string, string>;
  variables: Record<string, string>;
  steps: WorkflowStepTrace[];
  nextStepIndex: number;
  startedAt: number;
  finishedAt?: number | null;
}

export const LAUNCH_WORKFLOW_CHAT_EVENT = 'mateone:launch-workflow-chat';

function runtimeBase(): string {
  return getConnectionConfig().localRuntimeUrl.replace(/\/+$/, '');
}

async function wfFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${runtimeBase()}${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
    signal: AbortSignal.timeout(35_000),
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    try {
      const parsed = JSON.parse(errText) as { error?: string };
      throw new Error(parsed.error || `Workflow request failed (HTTP ${res.status})`);
    } catch (inner) {
      if (inner instanceof Error && inner.message && !inner.message.startsWith('Unexpected')) {
        throw inner;
      }
      throw new Error(errText || `Workflow request failed (HTTP ${res.status})`);
    }
  }
  return (await res.json()) as T;
}

export function parseWorkflowSlashCommand(raw: string): { query: string } | null {
  const trimmed = raw.trim();
  const m = /^\/(?:workflow|wf)(?:\s+([\s\S]*))?$/i.exec(trimmed);
  if (!m) return null;
  return { query: (m[1] ?? '').trim() };
}

export function dispatchWorkflowHandoffToChat(prompt: string): void {
  window.dispatchEvent(
    new CustomEvent(LAUNCH_WORKFLOW_CHAT_EVENT, { detail: { prompt } }),
  );
}

export function buildWorkflowHandoffPrompt(
  wf: WorkflowDef,
  run: WorkflowRunRecord,
  isZh = true,
): string {
  const handoffStep = run.steps.find((s) => s.status === 'handoff' && s.handoffPrompt);
  if (handoffStep?.handoffPrompt) {
    return handoffStep.handoffPrompt;
  }
  const failedStep = run.steps.find((s) => s.status === 'failed');
  if (failedStep) {
    const output = (failedStep.output ?? '').slice(0, 1800);
    if (isZh) {
      return [
        `工作流「${wf.name}」(${wf.id}) 在步骤「${failedStep.stepName}」(${failedStep.kind}) 执行失败，请定位根因并给出修复方案：`,
        `- 错误：${failedStep.error ?? '未知错误'}`,
        ...(output ? [`- 输出片段：\n\`\`\`\n${output}\n\`\`\``] : []),
      ].join('\n');
    }
    return [
      `Workflow "${wf.name}" (${wf.id}) failed at step "${failedStep.stepName}" (${failedStep.kind}). Diagnose root cause and fix:`,
      `- Error: ${failedStep.error ?? 'Unknown error'}`,
      ...(output ? [`- Output:\n\`\`\`\n${output}\n\`\`\``] : []),
    ].join('\n');
  }
  return isZh
    ? `请基于工作流「${wf.name}」的执行结果给出总结与下一步建议。`
    : `Summarize the result of workflow "${wf.name}" and suggest next steps.`;
}

export async function listWorkflows(params?: {
  workspaceRoot?: string;
  appId?: string;
  pluginId?: string;
}): Promise<WorkflowDef[]> {
  const qs = new URLSearchParams();
  if (params?.workspaceRoot?.trim()) qs.set('workspaceRoot', params.workspaceRoot.trim());
  if (params?.appId?.trim()) qs.set('appId', params.appId.trim());
  if (params?.pluginId?.trim()) qs.set('pluginId', params.pluginId.trim());
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  return wfFetch<WorkflowDef[]>(`/v1/workflows${suffix}`);
}

export async function saveWorkflow(params: {
  workflow: WorkflowDef;
  saveToWorkspace?: boolean;
  workspaceRoot?: string;
}): Promise<WorkflowDef> {
  return wfFetch<WorkflowDef>('/v1/workflows', {
    method: 'POST',
    body: JSON.stringify(params),
  });
}

export async function deleteWorkflow(id: string, workspaceRoot?: string): Promise<void> {
  const qs = workspaceRoot?.trim()
    ? `?workspaceRoot=${encodeURIComponent(workspaceRoot.trim())}`
    : '';
  await wfFetch(`/v1/workflows/${encodeURIComponent(id)}${qs}`, { method: 'DELETE' });
}

export async function runWorkflow(
  id: string,
  params: {
    workspaceRoot?: string;
    inputs?: Record<string, unknown>;
    dryRun?: boolean;
  },
): Promise<WorkflowRunRecord> {
  return wfFetch<WorkflowRunRecord>(`/v1/workflows/${encodeURIComponent(id)}/runs`, {
    method: 'POST',
    body: JSON.stringify({
      workspaceRoot: params.workspaceRoot ?? '.',
      inputs: params.inputs ?? {},
      dryRun: Boolean(params.dryRun),
    }),
  });
}

export async function listWorkflowRuns(id: string): Promise<WorkflowRunRecord[]> {
  return wfFetch<WorkflowRunRecord[]>(`/v1/workflows/${encodeURIComponent(id)}/runs`);
}

export async function approveWorkflowRun(
  runId: string,
  approved: boolean,
  note?: string,
): Promise<WorkflowRunRecord> {
  return wfFetch<WorkflowRunRecord>(
    `/v1/workflows/runs/${encodeURIComponent(runId)}/approve`,
    {
      method: 'POST',
      body: JSON.stringify({ approved, note }),
    },
  );
}
