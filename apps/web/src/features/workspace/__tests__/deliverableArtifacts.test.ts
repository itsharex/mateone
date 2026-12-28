import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  PRINT_SHEET_ID,
  PRINTING_BODY_CLASS,
  buildStandaloneDocumentHtml,
  deriveOutcomeSnippet,
  extractDeliverablesFromMessage,
  extractHtmlTitle,
  isPreviewableHtmlSnippet,
  printMarkdownAsPdf,
  readSessionOutcomeSnippets,
  recordSessionOutcomeSnippet,
  sanitizeMermaidNodeLabels,
  slugifyDeliverableFilename,
  wrapHtmlForSandboxPreview,
} from '../deliverableArtifacts';

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear: () => store.clear(),
    getItem: (key: string) => store.get(key) ?? null,
    key: (index: number) => Array.from(store.keys())[index] ?? null,
    removeItem: (key: string) => {
      store.delete(key);
    },
    setItem: (key: string, value: string) => {
      store.set(key, String(value));
    },
  };
}

describe('deliverableArtifacts', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', createMemoryStorage());
  });

  it('detects previewable HTML snippets without intercepting tiny inline tags', () => {
    expect(isPreviewableHtmlSnippet('<div>hi</div>')).toBe(false);
    expect(
      isPreviewableHtmlSnippet(
        '<!doctype html><html><head><title>Demo</title></head><body><h1>Hello</h1></body></html>',
      ),
    ).toBe(true);
    expect(
      isPreviewableHtmlSnippet(
        '<section class="card"><h2>Pricing</h2><button>Upgrade Now</button></section>',
      ),
    ).toBe(true);
  });

  it('extracts HTML title and wraps fragments safely', () => {
    expect(
      extractHtmlTitle('<html><head><title>SaaS 定价页</title></head><body></body></html>', 'Fallback'),
    ).toBe('SaaS 定价页');
    expect(
      extractHtmlTitle('<section><h1><span>MateOne</span> Pro</h1></section>', 'Fallback'),
    ).toBe('MateOne Pro');
    expect(extractHtmlTitle('<div>no heading</div>', 'Fallback')).toBe('Fallback');

    const wrapped = wrapHtmlForSandboxPreview('<div class="demo">Hi</div>');
    expect(wrapped).toContain('<!doctype html>');
    expect(wrapped).toContain('<div class="demo">Hi</div>');
    expect(wrapped).toContain('localStorage');

    const fullDoc = '<!DOCTYPE html><html><head><title>App</title></head><body>OK</body></html>';
    const wrappedFull = wrapHtmlForSandboxPreview(fullDoc);
    expect(wrappedFull).toContain('<title>App</title>');
    expect(wrappedFull).toContain('localStorage');
    expect(wrappedFull).toContain('<body>OK</body>');

    const fullDocNoHead = '<!DOCTYPE html><html><body>OK</body></html>';
    const wrappedNoHead = wrapHtmlForSandboxPreview(fullDocNoHead);
    expect(wrappedNoHead).toContain('localStorage');
    expect(wrappedNoHead).toContain('<body>OK</body>');
  });

  it('extracts HTML prototypes and structured proposal documents with diagrams', () => {
    const htmlReply = [
      'Here is your pricing card:',
      '```html',
      '<!doctype html><html><head><title>Pricing Card</title></head><body><h1>Pricing</h1></body></html>',
      '```',
    ].join('\n');
    const htmlItems = extractDeliverablesFromMessage(htmlReply);
    expect(htmlItems).toHaveLength(1);
    expect(htmlItems[0]).toMatchObject({ kind: 'html', title: 'Pricing Card' });

    const longBody = 'API gateway rate limiting strategy with token bucket and sliding window. '.repeat(8);
    const docReply = [
      '## Background',
      longBody,
      '## Architecture',
      '```mermaid',
      'flowchart LR\n  A[Client] --> B[Gateway] --> C[Service]',
      '```',
      '## Rollout Plan',
      longBody,
    ].join('\n\n');
    const docItems = extractDeliverablesFromMessage(docReply);
    expect(docItems).toHaveLength(1);
    expect(docItems[0]).toMatchObject({
      kind: 'document',
      title: 'Background',
      sectionCount: 3,
      diagramCount: 1,
    });

    expect(extractDeliverablesFromMessage('Sure, done! Restarted the service.')).toEqual([]);
  });

  it('builds standalone formatted HTML and safe filenames', () => {
    expect(slugifyDeliverableFilename('API 网关限流方案 v1!', 'md')).toBe('API-网关限流方案-v1.md');
    expect(slugifyDeliverableFilename('!!!', 'html')).toBe('deliverable.html');

    const html = buildStandaloneDocumentHtml(
      'Spec',
      '# Title\n\n## Section\n\n- **Bold** item with `code`\n\n| A | B |\n| --- | --- |\n| 1 | 2 |',
    );
    expect(html).toContain('<!doctype html>');
    expect(html).toContain('<h1>Title</h1>');
    expect(html).toContain('<strong>Bold</strong>');
    expect(html).toContain('<table><thead><tr><th>A</th><th>B</th></tr></thead>');
    expect(html).toContain('@media print');
  });

  it('derives and persists concise session outcome snippets', () => {
    const htmlReply =
      '```html\n<!doctype html><html><head><title>Pricing UI</title></head><body><h1>Pricing UI</h1></body></html>\n```';
    expect(deriveOutcomeSnippet(htmlReply, true)).toBe('已生成原型：Pricing UI');
    expect(deriveOutcomeSnippet(htmlReply, false)).toBe('Prototype: Pricing UI');

    recordSessionOutcomeSnippet('sess-1', htmlReply, true);
    expect(readSessionOutcomeSnippets()).toEqual({
      'sess-1': '已生成原型：Pricing UI',
    });

    expect(deriveOutcomeSnippet('## 标题\n\n我们已经完成了整个模块的重构并补充了回归测试。', true)).toBe(
      '我们已经完成了整个模块的重构并补充了回归测试。',
    );
  });

  it('auto-quotes unquoted parentheses in Mermaid node labels without touching special shapes', () => {
    const raw = [
      'flowchart LR',
      '  A[Client] --> C[构建限流 Key (User/API)]',
      '  C --> D[(Redis)]',
      '  D --> E["Already (Quoted)"]',
    ].join('\n');
    expect(sanitizeMermaidNodeLabels(raw)).toBe(
      [
        'flowchart LR',
        '  A[Client] --> C["构建限流 Key (User/API)"]',
        '  C --> D[(Redis)]',
        '  D --> E["Already (Quoted)"]',
      ].join('\n'),
    );
  });

  it('converts h1-h6, file links, protected inline code, GFM features, and safe overflow CSS', () => {
    const md = [
      '# H1',
      '## H2',
      '### H3',
      '#### 1. 现存缺陷：SQL 执行失败被当作成功取数扣费',
      '##### H5',
      '###### H6',
      '',
      '- [AskDataDatabaseQueryPort.java:1045](mate-hive/mate-hive-scenarios/mate-hive-ask-data/src/main/java/vip/mate/hive/scenario/askdata/application/AskDataDatabaseQueryPort.java#L1045)',
      '- [`ChatDatabaseQuery.java:313`](mate-hive/ChatDatabaseQuery.java#L313)',
      '- [Docs](https://example.com/docs) / [Mail](mailto:hi@example.com) / [Jump](#h2) / [Bad](javascript:alert(1))',
      '',
      'Inline `**not_bold** _not_italic_ [not](link) <script>x</script>` and snake_case_identifier.',
      'Formatting: ~~old~~ ***both*** __underbold__ _underitalic_',
      '',
      '- [x] Done task',
      '- [ ] Pending task',
      '  - Nested item',
      '',
      '~~~ts',
      'const ok = true;',
      '~~~',
      '',
      '> Quote line 1',
      '> Quote line 2',
      '',
      '| Name | Count | Status |',
      '| :--- | :---: | ---: |',
      '| API | 42 | OK |',
    ].join('\n');

    const html = buildStandaloneDocumentHtml('Review', md);

    expect(html).toContain('<h1>H1</h1>');
    expect(html).toContain('<h2>H2</h2>');
    expect(html).toContain('<h3>H3</h3>');
    expect(html).toContain('<h4>1. 现存缺陷：SQL 执行失败被当作成功取数扣费</h4>');
    expect(html).toContain('<h5>H5</h5>');
    expect(html).toContain('<h6>H6</h6>');
    expect(html).not.toContain('<p>####');

    expect(html).toContain(
      '<a class="file-ref" href="mate-hive/mate-hive-scenarios/mate-hive-ask-data/src/main/java/vip/mate/hive/scenario/askdata/application/AskDataDatabaseQueryPort.java#L1045" title="mate-hive/mate-hive-scenarios/mate-hive-ask-data/src/main/java/vip/mate/hive/scenario/askdata/application/AskDataDatabaseQueryPort.java#L1045">AskDataDatabaseQueryPort.java:1045</a>',
    );
    expect(html).not.toContain('[AskDataDatabaseQueryPort.java:1045](');
    expect(html).toContain(
      '<a class="file-ref" href="mate-hive/ChatDatabaseQuery.java#L313" title="mate-hive/ChatDatabaseQuery.java#L313"><code>ChatDatabaseQuery.java:313</code></a>',
    );
    expect(html).toContain('<a href="https://example.com/docs" target="_blank" rel="noopener noreferrer">Docs</a>');
    expect(html).toContain('<a href="mailto:hi@example.com" target="_blank" rel="noopener noreferrer">Mail</a>');
    expect(html).toContain('<a href="#h2">Jump</a>');
    expect(html).not.toContain('href="javascript:');

    expect(html).toContain(
      '<code>**not_bold** _not_italic_ [not](link) &lt;script&gt;x&lt;/script&gt;</code>',
    );
    expect(html).toContain('snake_case_identifier');
    expect(html).not.toContain('<em>italic</em>');
    expect(html).toContain('<del>old</del>');
    expect(html).toContain('<strong><em>both</em></strong>');
    expect(html).toContain('<strong>underbold</strong>');
    expect(html).toContain('<em>underitalic</em>');

    expect(html).toContain('<li class="task-item"><input type="checkbox" disabled checked /><span>Done task</span></li>');
    expect(html).toContain('<li class="task-item"><input type="checkbox" disabled /><span>Pending task</span></li>');
    expect(html).toContain('<ul>\n<li>Nested item</li>\n</ul>');

    expect(html).toContain('<pre><code class="language-ts">const ok = true;</code></pre>');
    expect(html).toContain('<blockquote><p>Quote line 1<br/>Quote line 2</p></blockquote>');
    expect(html).toContain('<th style="text-align:center">Count</th>');
    expect(html).toContain('<th style="text-align:right">Status</th>');
    expect(html).toContain('overflow-wrap: anywhere;');
  });

  it('mounts top-level print sheet, invokes Tauri print or window.print fallback, and cleans up on afterprint', async () => {
    const classSet = new Set<string>();
    const bodyChildren: Array<{ id: string; innerHTML: string; remove: () => void; setAttribute: (k: string, v: string) => void }> = [];
    const listeners = new Map<string, Set<() => void>>();
    const printSpy = vi.fn();

    const fakeDoc = {
      title: 'Original Title',
      body: {
        classList: {
          add: (c: string) => classSet.add(c),
          remove: (c: string) => classSet.delete(c),
        },
        appendChild: (el: { id: string; innerHTML: string; remove: () => void; setAttribute: (k: string, v: string) => void }) => {
          bodyChildren.push(el);
        },
      },
      createElement: () => {
        const el = {
          id: '',
          innerHTML: '',
          setAttribute: (_k: string, _v: string) => {},
          remove: () => {
            const idx = bodyChildren.indexOf(el);
            if (idx >= 0) bodyChildren.splice(idx, 1);
          },
        };
        return el;
      },
    };

    const fakeWin = {
      print: printSpy,
      addEventListener: (event: string, fn: () => void) => {
        if (!listeners.has(event)) listeners.set(event, new Set());
        listeners.get(event)!.add(fn);
      },
      removeEventListener: (event: string, fn: () => void) => {
        listeners.get(event)?.delete(fn);
      },
      setTimeout: (fn: () => void, _ms: number) => {
        void fn;
        return 1;
      },
      clearTimeout: (_id: number) => {},
      requestAnimationFrame: (cb: () => void) => {
        cb();
        return 1;
      },
    };

    vi.stubGlobal('document', fakeDoc);
    vi.stubGlobal('window', fakeWin);

    // Web browser mode
    printMarkdownAsPdf('Review Report', '#### Heading\n\nBody text');
    expect(bodyChildren).toHaveLength(1);
    expect(bodyChildren[0].id).toBe(PRINT_SHEET_ID);
    expect(bodyChildren[0].innerHTML).toContain('<h4>Heading</h4>');
    expect(classSet.has(PRINTING_BODY_CLASS)).toBe(true);
    expect(fakeDoc.title).toBe('Review Report');
    expect(printSpy).toHaveBeenCalledTimes(1);

    // Fire afterprint -> cleans up cleanly
    for (const fn of Array.from(listeners.get('afterprint') ?? [])) fn();
    expect(bodyChildren).toHaveLength(0);
    expect(classSet.has(PRINTING_BODY_CLASS)).toBe(false);
    expect(fakeDoc.title).toBe('Original Title');

    // Tauri runtime: calls desktop_print_webview and falls back to window.print() if rejected
    const tauriInvoke = vi.fn().mockRejectedValueOnce(new Error('missing command'));
    Object.assign(fakeWin, { __TAURI_INTERNALS__: { invoke: tauriInvoke } });
    printMarkdownAsPdf('Desktop Report', '## Section\n\nHello');
    await Promise.resolve();
    await Promise.resolve();
    expect(tauriInvoke).toHaveBeenCalledWith('desktop_print_webview');
    expect(printSpy).toHaveBeenCalledTimes(2);

    for (const fn of Array.from(listeners.get('afterprint') ?? [])) fn();
    expect(bodyChildren).toHaveLength(0);
  });
});
