import { describe, expect, it } from 'vitest';
import { normalizeCodexFileCitations } from '../../../lib/streamingMarkdown';
import { parseLocalFileReference } from '../../../lib/localPathLinks';
import { buildRawWorkspaceFileUrl, shouldAllowBackendWorkspaceFallback } from '../../../lib/localRuntime';
import {
  getBinaryFileLabel,
  getWorkspaceFilePreviewKind,
  isBinaryPreviewKind,
} from '../filePreviewKind';
import { formatToolCallDisplay } from '../toolCallDisplay';
import { appendToolOutputDelta } from '../workspaceTypes';
import localRuntimeSrc from '../../../lib/localRuntime.ts?raw';
import msgComponentsSrc from '../WorkspaceMessageComponents.tsx?raw';
import msgStreamSrc from '../WorkspaceMessageStream.tsx?raw';
import mediaPreviewSrc from '../WorkspaceMediaPreview.tsx?raw';
import persistedFoldSrc from '../PersistedToolCallsFold.tsx?raw';

describe('codexInteractionPolish', () => {
  it('converts :codex-file-citation directives into clickable file:// markdown links', () => {
    const raw =
      '交付物：\n:codex-file-citation{path="/Users/mate/Codes/mate/matehive/outputs/太一智能体平台商务介绍.pptx" purpose="output"}';
    const out = normalizeCodexFileCitations(raw);
    expect(out).toContain('[太一智能体平台商务介绍.pptx](file:///Users/mate/Codes/mate/matehive/outputs/');
    expect(out).not.toContain(':codex-file-citation{');

    const withLine = normalizeCodexFileCitations(
      'See :codex-file-citation{path="/tmp/my (repo)/app.rs" startLine=42}',
    );
    expect(withLine).toContain('[app.rs:L42](file:///tmp/my%20%28repo%29/app.rs#L42)');
  });

  it('leaves :codex-file-citation untouched inside fenced code blocks and inline code', () => {
    const fenced = '```md\n:codex-file-citation{path="/tmp/a.md"}\n```';
    expect(normalizeCodexFileCitations(fenced)).toBe(fenced);

    const inline = 'Example: `:codex-file-citation{path="/tmp/a.md"}`';
    expect(normalizeCodexFileCitations(inline)).toBe(inline);
  });

  it('strips literal null and completed placeholder outputs from tool call display', () => {
    const nullOut = formatToolCallDisplay({
      name: 'commandExecution',
      input: '{"command":"cat > /tmp/build.mjs"}',
      output: 'null',
    });
    expect(nullOut.outputSummary).toBe('');
    expect(nullOut.errorDetail).toBe('');

    const completedOut = formatToolCallDisplay({
      name: 'commandExecution',
      input: '{"command":"ls -la"}',
      output: 'completed',
    });
    expect(completedOut.outputSummary).toBe('');

    const realErr = formatToolCallDisplay({
      name: 'commandExecution',
      input: '{"command":"ls missing"}',
      output: 'ls: missing: No such file or directory',
    });
    expect(realErr.errorDetail).toContain('No such file or directory');
  });

  it('defaults PersistedToolCallsFold collapsed on recovered turns with calm retry badges', () => {
    expect(persistedFoldSrc).toContain('const hasUnresolvedErrors = hasErrors && quietTurn;');
    expect(persistedFoldSrc).toContain('const [expanded, setExpanded] = useState(hasUnresolvedErrors);');
    expect(persistedFoldSrc).toContain('persisted-tools-retries-badge');
  });

  it('never falls back to cloud backend workspace API in desktop hybrid or local modes', () => {
    expect(shouldAllowBackendWorkspaceFallback({ mode: 'local' }, false)).toBe(false);
    expect(shouldAllowBackendWorkspaceFallback({ mode: 'local' }, true)).toBe(false);
    expect(shouldAllowBackendWorkspaceFallback({ mode: 'hybrid' }, true)).toBe(false);
    expect(shouldAllowBackendWorkspaceFallback({ mode: 'hybrid' }, false)).toBe(true);
    expect(shouldAllowBackendWorkspaceFallback({ mode: 'backend' }, true)).toBe(true);
  });

  it('classifies Office/PPTX deliverables as binary and builds download URLs cleanly', () => {
    expect(getWorkspaceFilePreviewKind('outputs/太一智能体平台商务介绍.pptx')).toBe('binary');
    expect(isBinaryPreviewKind(getWorkspaceFilePreviewKind('report.docx'))).toBe(true);
    expect(isBinaryPreviewKind(getWorkspaceFilePreviewKind('data.xlsx'))).toBe(true);
    expect(isBinaryPreviewKind(getWorkspaceFilePreviewKind('slides.ppt'))).toBe(true);
    expect(isBinaryPreviewKind(getWorkspaceFilePreviewKind('deck.key'))).toBe(true);
    expect(isBinaryPreviewKind(getWorkspaceFilePreviewKind('bundle.zip'))).toBe(true);

    expect(getBinaryFileLabel('outputs/deck.pptx')).toBe('PowerPoint');
    expect(getBinaryFileLabel('outputs/doc.docx')).toBe('Word');
    expect(getBinaryFileLabel('outputs/sheet.xlsx')).toBe('Excel');

    const parsed = parseLocalFileReference(
      'file:///Users/mate/Codes/mate/matehive/outputs/太一智能体平台商务介绍.pptx',
    );
    expect(parsed?.path).toBe('/Users/mate/Codes/mate/matehive/outputs/太一智能体平台商务介绍.pptx');

    const dlUrl = buildRawWorkspaceFileUrl('/repo', 'outputs/deck.pptx', 1, true);
    expect(dlUrl).toContain('download=true');
  });

  it('appends live tool output deltas with a bounded rolling tail', () => {
    const base = [{ id: 'cmd_1', name: 'cargo test', status: 'running' as const }];
    const step1 = appendToolOutputDelta(base, { toolCallId: 'cmd_1', delta: 'line1\n' });
    expect(step1[0].liveOutput).toBe('line1\n');

    const step2 = appendToolOutputDelta(step1, { toolCallId: 'cmd_1', delta: 'x'.repeat(2500) }, 2048);
    expect(step2[0].liveOutput?.length).toBe(2048);

    const ignored = appendToolOutputDelta(base, { toolCallId: 'unknown', delta: 'abc' });
    expect(ignored).toBe(base);
  });

  it('wires Codex status, tool_output_delta, prewarm, and live rolling UI cleanly', () => {
    expect(localRuntimeSrc).toContain("evType === 'status'");
    expect(localRuntimeSrc).toContain("evType === 'tool_output_delta'");
    expect(localRuntimeSrc).toContain('export function prewarmCodexAppServer');
    expect(msgComponentsSrc).toContain('data-testid="live-tool-output-tail"');
    expect(msgStreamSrc).toContain('data-testid="stream-phase-bar"');
  });

  it('decodes percent-encoded Markdown file paths and keeps binary preview card overflow-safe', () => {
    const encodedAbs =
      '/Users/mate/Codes/mate/matehive/outputs/%E5%A4%AA%E4%B8%80%E6%99%BA%E8%83%BD%E4%BD%93%E5%B9%B3%E5%8F%B0%E5%95%86%E5%8A%A1%E4%BB%8B%E7%BB%8D.pptx';
    expect(parseLocalFileReference(encodedAbs)?.path).toBe(
      '/Users/mate/Codes/mate/matehive/outputs/太一智能体平台商务介绍.pptx',
    );

    const encodedRel = 'outputs/%E5%A4%AA%E4%B8%80%20deck.pptx';
    expect(parseLocalFileReference(encodedRel)?.path).toBe('outputs/太一 deck.pptx');

    expect(parseLocalFileReference('/tmp/100%done.pptx')?.path).toBe('/tmp/100%done.pptx');

    expect(mediaPreviewSrc).toContain('w-full min-w-0 flex-col items-center justify-center gap-3 overflow-hidden');
    expect(mediaPreviewSrc).toContain('mx-auto max-w-full truncate px-2 font-mono text-[10px]');
  });
});
