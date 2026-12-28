import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearLocalToolSessionGrants,
  runOpenAiChatWithLocalMcpTools,
  type OpenAiToolDef,
} from '../features/workspace/mcpToolLoop';

const SAMPLE_TOOLS: OpenAiToolDef[] = [
  {
    type: 'function',
    function: { name: 'browser_snapshot', description: 'Read page', parameters: { type: 'object' } },
  },
  {
    type: 'function',
    function: { name: 'computer_click', description: 'Click UI', parameters: { type: 'object' } },
  },
];

function jsonResp(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function makeLlmRoundFetch(toolName: string, args: string, autoVerdict: 'allow' | 'ask' | 'block' = 'ask') {
  let llmRound = 0;
  const mcpCalls: string[] = [];
  const autoBodies: Array<Record<string, unknown>> = [];

  const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith('/v1/chat/completions')) {
      llmRound += 1;
      if (llmRound === 1) {
        return jsonResp({
          choices: [
            {
              message: {
                content: '',
                tool_calls: [{ id: `tc_${toolName}`, function: { name: toolName, arguments: args } }],
              },
            },
          ],
        });
      }
      return jsonResp({ choices: [{ message: { content: 'done' } }] });
    }
    if (url.endsWith('/v1/permissions/evaluate-auto')) {
      autoBodies.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
      return jsonResp({ verdict: autoVerdict, risk: 'high', reason: 'mock verdict', source: 'model' });
    }
    if (url.endsWith('/mcp')) {
      const payload = JSON.parse(String(init?.body ?? '{}')) as { params?: { name?: string } };
      mcpCalls.push(payload.params?.name ?? '');
      return jsonResp({ result: { content: [{ type: 'text', text: 'ok' }] } });
    }
    return jsonResp({}, 404);
  });

  return { mockFetch, mcpCalls, autoBodies };
}

describe('mcpToolLoop permission enforcement', () => {
  beforeEach(() => {
    clearLocalToolSessionGrants();
    const store = new Map<string, string>();
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => store.set(k, v),
        removeItem: (k: string) => store.delete(k),
      },
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    clearLocalToolSessionGrants();
  });

  it('plan mode blocks mutating tools and allows read-only snapshot', async () => {
    const blocked = makeLlmRoundFetch('computer_click', '{"x":10,"y":20}');
    vi.stubGlobal('fetch', blocked.mockFetch);
    const r1 = await runOpenAiChatWithLocalMcpTools({
      endpointUrl: 'http://127.0.0.1:8081/v1/chat/completions',
      headers: { 'Content-Type': 'application/json' },
      model: 'test-model',
      messages: [{ role: 'user', content: 'click it' }],
      tools: SAMPLE_TOOLS,
      systemToolAddendum: '',
      permissionMode: 'plan',
      engine: 'rust-llm-bridge/local',
    });
    expect(blocked.mcpCalls).toEqual([]);
    expect(r1.toolCalls[0].status).toBe('error');
    expect(r1.toolCalls[0].outputPreview).toContain('Plan only');

    const allowed = makeLlmRoundFetch('browser_snapshot', '{}');
    vi.stubGlobal('fetch', allowed.mockFetch);
    const r2 = await runOpenAiChatWithLocalMcpTools({
      endpointUrl: 'http://127.0.0.1:8081/v1/chat/completions',
      headers: { 'Content-Type': 'application/json' },
      model: 'test-model',
      messages: [{ role: 'user', content: 'inspect page' }],
      tools: SAMPLE_TOOLS,
      systemToolAddendum: '',
      permissionMode: 'plan',
      engine: 'rust-llm-bridge/local',
    });
    expect(allowed.mcpCalls).toEqual(['browser_snapshot']);
    expect(r2.toolCalls[0].status).toBe('done');
  });

  it('bypassPermissions executes mutating tools immediately without prompts or auto-review', async () => {
    const fx = makeLlmRoundFetch('computer_click', '{"x":10,"y":20}');
    vi.stubGlobal('fetch', fx.mockFetch);
    const onRequestToolApproval = vi.fn(async () => 'reject' as const);
    const res = await runOpenAiChatWithLocalMcpTools({
      endpointUrl: 'http://127.0.0.1:8081/v1/chat/completions',
      headers: { 'Content-Type': 'application/json' },
      model: 'test-model',
      messages: [{ role: 'user', content: 'click' }],
      tools: SAMPLE_TOOLS,
      systemToolAddendum: '',
      permissionMode: 'bypassPermissions',
      engine: 'rust-llm-bridge/local',
      onRequestToolApproval,
    });
    expect(fx.autoBodies).toEqual([]);
    expect(onRequestToolApproval).not.toHaveBeenCalled();
    expect(fx.mcpCalls).toEqual(['computer_click']);
    expect(res.toolCalls[0].status).toBe('done');
  });

  it('default mode prompts user, respects reject/allow_once, and caches allow_session per session', async () => {
    const rejectFx = makeLlmRoundFetch('computer_click', '{"x":1,"y":2}');
    vi.stubGlobal('fetch', rejectFx.mockFetch);
    const rejectApproval = vi.fn(async () => 'reject' as const);
    const rReject = await runOpenAiChatWithLocalMcpTools({
      endpointUrl: 'http://127.0.0.1:8081/v1/chat/completions',
      headers: { 'Content-Type': 'application/json' },
      model: 'test-model',
      messages: [{ role: 'user', content: 'click' }],
      tools: SAMPLE_TOOLS,
      systemToolAddendum: '',
      permissionMode: 'default',
      sessionId: 'sess-1',
      engine: 'rust-llm-bridge/local',
      onRequestToolApproval: rejectApproval,
    });
    expect(rejectApproval).toHaveBeenCalledTimes(1);
    expect(rejectFx.mcpCalls).toEqual([]);
    expect(rReject.toolCalls[0].status).toBe('error');

    const grantFx = makeLlmRoundFetch('computer_click', '{"x":3,"y":4}');
    vi.stubGlobal('fetch', grantFx.mockFetch);
    const grantApproval = vi.fn(async () => 'allow_session' as const);
    await runOpenAiChatWithLocalMcpTools({
      endpointUrl: 'http://127.0.0.1:8081/v1/chat/completions',
      headers: { 'Content-Type': 'application/json' },
      model: 'test-model',
      messages: [{ role: 'user', content: 'click again' }],
      tools: SAMPLE_TOOLS,
      systemToolAddendum: '',
      permissionMode: 'default',
      sessionId: 'sess-1',
      engine: 'rust-llm-bridge/local',
      onRequestToolApproval: grantApproval,
    });
    expect(grantApproval).toHaveBeenCalledTimes(1);
    expect(grantFx.mcpCalls).toEqual(['computer_click']);

    // Second invocation in same session reuses allow_session grant.
    const cachedFx = makeLlmRoundFetch('computer_click', '{"x":5,"y":6}');
    vi.stubGlobal('fetch', cachedFx.mockFetch);
    const secondApproval = vi.fn(async () => 'reject' as const);
    await runOpenAiChatWithLocalMcpTools({
      endpointUrl: 'http://127.0.0.1:8081/v1/chat/completions',
      headers: { 'Content-Type': 'application/json' },
      model: 'test-model',
      messages: [{ role: 'user', content: 'click third time' }],
      tools: SAMPLE_TOOLS,
      systemToolAddendum: '',
      permissionMode: 'default',
      sessionId: 'sess-1',
      engine: 'rust-llm-bridge/local',
      onRequestToolApproval: secondApproval,
    });
    expect(secondApproval).not.toHaveBeenCalled();
    expect(cachedFx.mcpCalls).toEqual(['computer_click']);
  });

  it('auto mode sends bridgeUrl/workspaceRoot/userIntent and handles allow, block, and ask escalation', async () => {
    const allowFx = makeLlmRoundFetch('computer_click', '{"x":1}', 'allow');
    vi.stubGlobal('fetch', allowFx.mockFetch);
    const rAllow = await runOpenAiChatWithLocalMcpTools({
      endpointUrl: 'http://127.0.0.1:8081/v1/chat/completions',
      headers: { 'Content-Type': 'application/json' },
      model: 'test-model',
      messages: [{ role: 'user', content: 'click ok' }],
      tools: SAMPLE_TOOLS,
      systemToolAddendum: '',
      permissionMode: 'auto',
      workspaceRoot: '/repo',
      userIntent: 'click ok button',
      sessionId: 'sess-auto',
      engine: 'rust-llm-bridge/local',
    });
    expect(allowFx.autoBodies[0]).toMatchObject({
      workspaceRoot: '/repo',
      userIntent: 'click ok button',
      bridgeUrl: 'http://127.0.0.1:8081',
    });
    expect(allowFx.mcpCalls).toEqual(['computer_click']);
    expect(rAllow.toolCalls[0].status).toBe('done');

    const blockFx = makeLlmRoundFetch('computer_click', '{"x":2}', 'block');
    vi.stubGlobal('fetch', blockFx.mockFetch);
    const blockApproval = vi.fn(async () => 'allow_once' as const);
    const rBlock = await runOpenAiChatWithLocalMcpTools({
      endpointUrl: 'http://127.0.0.1:8081/v1/chat/completions',
      headers: { 'Content-Type': 'application/json' },
      model: 'test-model',
      messages: [{ role: 'user', content: 'bad click' }],
      tools: SAMPLE_TOOLS,
      systemToolAddendum: '',
      permissionMode: 'auto',
      engine: 'rust-llm-bridge/local',
      onRequestToolApproval: blockApproval,
    });
    expect(blockApproval).not.toHaveBeenCalled();
    expect(blockFx.mcpCalls).toEqual([]);
    expect(rBlock.toolCalls[0].outputPreview).toContain('blocked');

    const askFx = makeLlmRoundFetch('computer_click', '{"x":3}', 'ask');
    vi.stubGlobal('fetch', askFx.mockFetch);
    const askApproval = vi.fn(async (item) => {
      expect(item.riskReasons[0]).toContain('[AI Auto Review · model]');
      return 'allow_once' as const;
    });
    const rAsk = await runOpenAiChatWithLocalMcpTools({
      endpointUrl: 'http://127.0.0.1:8081/v1/chat/completions',
      headers: { 'Content-Type': 'application/json' },
      model: 'test-model',
      messages: [{ role: 'user', content: 'uncertain click' }],
      tools: SAMPLE_TOOLS,
      systemToolAddendum: '',
      permissionMode: 'auto',
      sessionId: 'sess-ask',
      engine: 'rust-llm-bridge/local',
      onRequestToolApproval: askApproval,
    });
    expect(askApproval).toHaveBeenCalledTimes(1);
    expect(askFx.mcpCalls).toEqual(['computer_click']);
    expect(rAsk.toolCalls[0].status).toBe('done');
  });
});
