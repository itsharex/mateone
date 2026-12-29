import { describe, expect, it } from 'vitest';
import { normalizeCodexFileCitations } from '../../../lib/streamingMarkdown';
import { shouldAllowBackendWorkspaceFallback } from '../../../lib/localRuntime';
import { formatToolCallDisplay } from '../toolCallDisplay';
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
});
