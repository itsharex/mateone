import { useState } from 'react';
import { FlaskConical } from 'lucide-react';
import { ApiRequestRunnerPanel } from './ApiRequestRunnerPanel';
import { QaAcceptancePanel } from './QaAcceptancePanel';

export interface ApiTestWorkbenchViewProps {
  onAttachToChat?: (prompt: string) => void;
}

type StudioTab = 'runner' | 'har' | 'prd';

export function ApiTestWorkbenchView({ onAttachToChat }: ApiTestWorkbenchViewProps) {
  const [tab, setTab] = useState<StudioTab>('runner');
  const [prefill, setPrefill] = useState<{
    method: string;
    url: string;
    headers?: Record<string, string>;
    body?: string;
    nonce: number;
  } | null>(null);

  return (
    <div
      data-testid="api-test-workbench-view"
      className="flex h-full w-full flex-col"
      style={{ backgroundColor: 'var(--mo-bg-canvas)' }}
    >
      <div
        className="flex items-center justify-between border-b px-4 py-3"
        style={{ borderColor: 'var(--mo-border-default)', backgroundColor: 'var(--mo-bg-surface)' }}
      >
        <div className="flex items-center gap-2">
          <FlaskConical className="h-4.5 w-4.5" style={{ color: 'var(--mo-accent-primary)' }} />
          <div>
            <h2 className="text-sm font-semibold" style={{ color: 'var(--mo-fg-primary)' }}>
              接口与测试工作台
            </h2>
            <p className="text-[11px]" style={{ color: 'var(--mo-fg-muted)' }}>
              HTTP/JSON/GraphQL 调试 · cURL/OpenAPI 导入 · HAR 抓包对比 · PRD 验收闭环
            </p>
          </div>
        </div>
      </div>

      <div
        className="flex items-center gap-1 border-b px-4 pt-2"
        style={{ borderColor: 'var(--mo-border-default)', backgroundColor: 'var(--mo-bg-surface)' }}
      >
        {(
          [
            ['runner', 'API 调试与契约'],
            ['har', 'HAR 抓包与接口对比'],
            ['prd', 'PRD 验收清单'],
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

      <div className="flex-1 overflow-y-auto p-4">
        <div className="mx-auto w-full max-w-6xl">
          {tab === 'runner' && (
            <ApiRequestRunnerPanel prefill={prefill} onAttachToChat={onAttachToChat} />
          )}
          {tab === 'har' && (
            <QaAcceptancePanel
              mode="har"
              onAttachToChat={onAttachToChat}
              onSendToApiRunner={(req) => {
                setPrefill({ ...req, nonce: Date.now() });
                setTab('runner');
              }}
            />
          )}
          {tab === 'prd' && (
            <QaAcceptancePanel mode="prd" onAttachToChat={onAttachToChat} />
          )}
        </div>
      </div>
    </div>
  );
}
