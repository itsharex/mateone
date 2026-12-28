import { stripThinkingTags } from './workspaceTypes';

export interface HtmlDeliverable {
  kind: 'html';
  id: string;
  title: string;
  code: string;
  sizeBytes: number;
}

export interface DocumentDeliverable {
  kind: 'document';
  id: string;
  title: string;
  markdown: string;
  sectionCount: number;
  diagramCount: number;
  charCount: number;
}

export type DeliverableItem = HtmlDeliverable | DocumentDeliverable;

export const SESSION_OUTCOME_SNIPPETS_KEY = 'mateone.sessionOutcomeSnippets.v1';
export const SESSION_OUTCOME_SNIPPETS_EVENT = 'mateone:session-outcome-snippets';
const MAX_STORED_SNIPPETS = 120;

const HTML_STRUCTURAL_TAG_RE =
  /<(?:div|section|main|header|footer|article|form|table|nav|button|h[1-6]|ul|ol|canvas)\b/gi;
const FULL_HTML_DOC_RE = /<!doctype\s+html|<html\b/i;

export function sanitizeMermaidNodeLabels(code: string): string {
  return code.replace(
    /(\b[A-Za-z0-9_-]+)\[(?!["([/\\])([^\]\n]*[()][^\]\n]*)\]/g,
    (_full, nodeId: string, label: string) => {
      const escaped = label.trim().replace(/"/g, '&quot;');
      return `${nodeId}["${escaped}"]`;
    },
  );
}

export function isPreviewableHtmlSnippet(code: string): boolean {
  const trimmed = code.trim();
  if (trimmed.length < 40) return false;
  if (/<!doctype\s+html|<html\b|<body\b|<style\b|<script\b/i.test(trimmed)) {
    return true;
  }
  const matches = trimmed.match(HTML_STRUCTURAL_TAG_RE);
  return (matches?.length ?? 0) >= 2;
}

function stripInlineHtmlTags(input: string): string {
  return input.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
}

export function extractHtmlTitle(code: string, fallback: string): string {
  const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(code);
  if (titleMatch?.[1]) {
    const clean = stripInlineHtmlTags(titleMatch[1]);
    if (clean) return clean.slice(0, 60);
  }
  const headingMatch = /<h[12][^>]*>([\s\S]*?)<\/h[12]>/i.exec(code);
  if (headingMatch?.[1]) {
    const clean = stripInlineHtmlTags(headingMatch[1]);
    if (clean) return clean.slice(0, 60);
  }
  return fallback;
}

const SANDBOX_STORAGE_POLYFILL_SCRIPT = `<script>(function(){function mk(){var m={};return{getItem:function(k){return Object.prototype.hasOwnProperty.call(m,k)?m[k]:null;},setItem:function(k,v){m[String(k)]=String(v);},removeItem:function(k){delete m[String(k)];},clear:function(){m={};},key:function(i){var ks=Object.keys(m);return i>=0&&i<ks.length?ks[i]:null;},get length(){return Object.keys(m).length;}};}function ensure(n){try{var s=window[n];if(s){var t='__mo_t__';s.setItem(t,'1');s.removeItem(t);return;}}catch(e){}try{Object.defineProperty(window,n,{value:mk(),configurable:true});}catch(e){}}ensure('localStorage');ensure('sessionStorage');})();</script>`;

export function wrapHtmlForSandboxPreview(code: string): string {
  if (FULL_HTML_DOC_RE.test(code)) {
    const headMatch = code.match(/<head[^>]*>/i);
    if (headMatch && headMatch.index !== undefined) {
      const insertAt = headMatch.index + headMatch[0].length;
      return `${code.slice(0, insertAt)}${SANDBOX_STORAGE_POLYFILL_SCRIPT}${code.slice(insertAt)}`;
    }
    const htmlMatch = code.match(/<html[^>]*>/i);
    if (htmlMatch && htmlMatch.index !== undefined) {
      const insertAt = htmlMatch.index + htmlMatch[0].length;
      return `${code.slice(0, insertAt)}<head>${SANDBOX_STORAGE_POLYFILL_SCRIPT}</head>${code.slice(insertAt)}`;
    }
    return `${SANDBOX_STORAGE_POLYFILL_SCRIPT}${code}`;
  }
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  ${SANDBOX_STORAGE_POLYFILL_SCRIPT}
  <style>
    *, *::before, *::after { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 16px;
      background: #ffffff;
      color: #111827;
      font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", Roboto, sans-serif;
      line-height: 1.5;
    }
  </style>
</head>
<body>
${code}
</body>
</html>`;
}

function utf8ByteLength(text: string): number {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(text).length;
  }
  return text.length;
}

export function formatBytesCompact(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  return kb >= 100 ? `${Math.round(kb)} KB` : `${kb.toFixed(1)} KB`;
}

export function extractDeliverablesFromMessage(
  rawContent: string,
  fallbacks?: { htmlTitle?: string; docTitle?: string },
): DeliverableItem[] {
  const clean = stripThinkingTags(rawContent ?? '').trim();
  if (!clean) return [];

  const htmlFallback = fallbacks?.htmlTitle ?? 'HTML Prototype';
  const docFallback = fallbacks?.docTitle ?? 'Document';

  const items: DeliverableItem[] = [];
  const htmlBlocks: HtmlDeliverable[] = [];
  let htmlTotalChars = 0;
  let diagramCount = 0;

  const fenceRe = /```([a-zA-Z0-9_+-]*)\s*\r?\n([\s\S]*?)```/g;
  let match: RegExpExecArray | null;
  while ((match = fenceRe.exec(clean)) !== null) {
    const lang = (match[1] ?? '').trim().toLowerCase();
    const code = (match[2] ?? '').replace(/\n$/, '');
    if ((lang === 'html' || lang === 'htm') && isPreviewableHtmlSnippet(code)) {
      htmlTotalChars += match[0].length;
      if (htmlBlocks.length < 3) {
        htmlBlocks.push({
          kind: 'html',
          id: `html-${htmlBlocks.length}`,
          title: extractHtmlTitle(code, htmlFallback),
          code,
          sizeBytes: utf8ByteLength(code),
        });
      }
    } else if (lang === 'mermaid' || lang === 'svg' || lang === 'xml+svg') {
      diagramCount += 1;
    }
  }

  items.push(...htmlBlocks);

  const htmlDominates = htmlBlocks.length > 0 && htmlTotalChars > clean.length * 0.75;
  if (!htmlDominates) {
    const markdownWithoutHtml = clean
      .replace(/```(?:html|htm)\s*\r?\n[\s\S]*?```/gi, '')
      .trim();
    const proseWithoutFences = markdownWithoutHtml.replace(/```[\s\S]*?```/g, '');
    const nonWhitespaceChars = proseWithoutFences.replace(/\s+/g, '').length;
    const headings = Array.from(proseWithoutFences.matchAll(/^#{1,3}\s+(.+)$/gm)).map((m) =>
      m[1].replace(/\*\*|`/g, '').trim(),
    );

    if (nonWhitespaceChars >= 380 && headings.length >= 2) {
      items.push({
        kind: 'document',
        id: 'doc-0',
        title: (headings[0] || docFallback).slice(0, 80),
        markdown: markdownWithoutHtml,
        sectionCount: headings.length,
        diagramCount,
        charCount: nonWhitespaceChars,
      });
    }
  }

  return items;
}

export function slugifyDeliverableFilename(title: string, ext: string): string {
  const cleanExt = ext.replace(/^\.+/, '') || 'txt';
  const slug = title
    .trim()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  return `${slug || 'deliverable'}.${cleanExt}`;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export const PRINT_SHEET_ID = 'mo-print-sheet';
export const PRINTING_BODY_CLASS = 'mo-printing-doc';
const PRINT_CLEANUP_FALLBACK_MS = 120_000;

let activePrintCleanup: (() => void) | null = null;

type LinkKind = 'external' | 'mailto' | 'anchor' | 'file' | 'unsafe';

function classifyLinkHref(rawHref: string): LinkKind {
  const href = rawHref.trim();
  if (!href) return 'unsafe';
  if (/^(?:javascript|vbscript):/i.test(href)) return 'unsafe';
  if (/^data:/i.test(href)) return 'unsafe';
  if (/^https?:\/\//i.test(href)) return 'external';
  if (/^mailto:/i.test(href)) return 'mailto';
  if (href.startsWith('#')) return 'anchor';
  return 'file';
}

function isSafeImageSrc(rawSrc: string): boolean {
  const src = rawSrc.trim();
  if (!src) return false;
  if (/^(?:javascript|vbscript):/i.test(src)) return false;
  if (/^data:/i.test(src)) {
    return /^data:image\/(?:png|jpe?g|gif|webp|svg\+xml|bmp|ico);/i.test(src);
  }
  return true;
}

function unwrapWholeMarkdownFence(markdown: string): string {
  const trimmed = markdown.trim();
  const match = /^(`{3,}|~{3,})(?:markdown|md)?[ \t]*\n([\s\S]*?)\n\1[ \t]*$/i.exec(trimmed);
  if (!match) return markdown;
  return match[2] ?? markdown;
}

function formatInlineMarkdown(raw: string, sharedTokens?: string[]): string {
  const isRoot = !sharedTokens;
  const tokens: string[] = sharedTokens ?? [];
  const stash = (html: string): string => {
    const idx = tokens.length;
    tokens.push(html);
    return `\u0000MO_TOK_${idx}\u0000`;
  };

  let s = raw;

  // Pass 1: Protect inline code spans first (supports multi-backtick fences like `` `a` ``)
  s = s.replace(/(`+)([\s\S]*?)\1/g, (_full, _ticks: string, inner: string) => {
    let code = inner;
    if (code.length >= 2 && code.startsWith(' ') && code.endsWith(' ') && code.trim().length > 0) {
      code = code.slice(1, -1);
    }
    return stash(`<code>${escapeHtml(code)}</code>`);
  });

  // Pass 2: Protect backslash escapes
  s = s.replace(/\\([\\`*_{}[\]()#+\-.!~|<>])/g, (_full, ch: string) => stash(escapeHtml(ch)));

  // Pass 3: Images ![alt](src "title")
  s = s.replace(
    /!\[([^\]]*)\]\(([^)\s]+)(?:\s+"([^"]*)")?\)/g,
    (_full, alt: string, src: string, title?: string) => {
      if (!isSafeImageSrc(src)) {
        return stash(escapeHtml(alt));
      }
      const titleAttr = title ? ` title="${escapeHtml(title)}"` : '';
      return stash(`<img src="${escapeHtml(src)}" alt="${escapeHtml(alt)}"${titleAttr} />`);
    },
  );

  // Pass 4: Markdown links [label](href "title") — supports external, mailto, anchor, and local/relative file paths
  s = s.replace(
    /\[([^\]]+)\]\(([^)\s]+)(?:\s+"([^"]*)")?\)/g,
    (_full, label: string, href: string, title?: string) => {
      const kind = classifyLinkHref(href);
      const labelHtml = formatInlineMarkdown(label, tokens);
      if (kind === 'unsafe') {
        return stash(labelHtml);
      }
      const safeHref = escapeHtml(href);
      const titleAttr = title ? ` title="${escapeHtml(title)}"` : '';
      if (kind === 'external' || kind === 'mailto') {
        return stash(
          `<a href="${safeHref}" target="_blank" rel="noopener noreferrer"${titleAttr}>${labelHtml}</a>`,
        );
      }
      if (kind === 'anchor') {
        return stash(`<a href="${safeHref}"${titleAttr}>${labelHtml}</a>`);
      }
      const fileTitleAttr = ` title="${escapeHtml(title || href)}"`;
      return stash(`<a class="file-ref" href="${safeHref}"${fileTitleAttr}>${labelHtml}</a>`);
    },
  );

  // Pass 5: Autolinks <https://...> / <mailto:...>
  s = s.replace(/<((?:https?:\/\/|mailto:)[^\s<>]+)>/gi, (_full, url: string) => {
    const safeUrl = escapeHtml(url);
    const display = url.replace(/^mailto:/i, '');
    return stash(
      `<a href="${safeUrl}" target="_blank" rel="noopener noreferrer">${escapeHtml(display)}</a>`,
    );
  });

  // Pass 6: Escape remaining plain text HTML
  s = escapeHtml(s);

  // Pass 7: Strikethrough, bold+italic, bold, italic (underscore rules respect word boundaries for snake_case)
  s = s.replace(/~~([^~\n]+?)~~/g, '<del>$1</del>');
  s = s.replace(/\*\*\*([^*\n]+?)\*\*\*/g, '<strong><em>$1</em></strong>');
  s = s.replace(/\*\*([^*\n]+?)\*\*/g, '<strong>$1</strong>');
  s = s.replace(/(?<![\p{L}\p{N}_])__([^_\n]+?)__(?![\p{L}\p{N}_])/gu, '<strong>$1</strong>');
  s = s.replace(/(?<!\*)\*(?!\s)([^*\n]+?)(?<!\s)\*(?!\*)/g, '<em>$1</em>');
  s = s.replace(/(?<![\p{L}\p{N}_])_(?!\s)([^_\n]+?)(?<!\s)_(?![\p{L}\p{N}_])/gu, '<em>$1</em>');

  // Pass 8: Restore stashed tokens iteratively at the root call (preserves nested tokens inside link labels)
  if (isRoot) {
    const tokenRe = /\u0000MO_TOK_(\d+)\u0000/g;
    let guard = 0;
    while (s.includes('\u0000MO_TOK_') && guard < 8) {
      s = s.replace(tokenRe, (_full, idxStr: string) => tokens[Number(idxStr)] ?? '');
      guard += 1;
    }
  }
  return s;
}

function splitTableRow(rawRow: string): string[] {
  const trimmed = rawRow.trim();
  const withoutOuter = trimmed.replace(/^\|/, '').replace(/(?<!\\)\|$/, '');
  const cells: string[] = [];
  let current = '';
  for (let i = 0; i < withoutOuter.length; i += 1) {
    const ch = withoutOuter[i];
    if (ch === '\\' && withoutOuter[i + 1] === '|') {
      current += '|';
      i += 1;
    } else if (ch === '|') {
      cells.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  cells.push(current.trim());
  return cells;
}

function parseTableAlignments(rawRow: string): Array<'left' | 'center' | 'right' | null> | null {
  const cells = splitTableRow(rawRow);
  if (cells.length === 0) return null;
  const aligns: Array<'left' | 'center' | 'right' | null> = [];
  for (const cell of cells) {
    const m = /^(:?)-{2,}(:?)$/.exec(cell.trim()) ?? /^(:?)-(:?)$/.exec(cell.trim());
    if (!m) return null;
    if (m[1] && m[2]) aligns.push('center');
    else if (m[2]) aligns.push('right');
    else if (m[1]) aligns.push('left');
    else aligns.push(null);
  }
  return aligns;
}

function measureIndent(line: string): number {
  let width = 0;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === ' ') width += 1;
    else if (ch === '\t') width += 2;
    else break;
  }
  return width;
}

function renderMarkdownBodyToHtml(markdown: string): string {
  const cleaned = unwrapWholeMarkdownFence(stripThinkingTags(markdown ?? '').replace(/\r\n?/g, '\n'));
  const lines = cleaned.split('\n');
  const htmlParts: string[] = [];

  let inCode = false;
  let codeFenceChar = '';
  let codeFenceLen = 0;
  let codeLang = '';
  let codeLines: string[] = [];

  const listStack: Array<{ type: 'ul' | 'ol'; indent: number }> = [];
  let quoteLines: string[] = [];
  let paraLines: string[] = [];

  const closeListsTo = (targetDepth: number) => {
    while (listStack.length > targetDepth) {
      const popped = listStack.pop();
      if (popped) htmlParts.push(`</${popped.type}>`);
    }
  };
  const flushLists = () => closeListsTo(0);

  const flushParagraph = () => {
    if (paraLines.length === 0) return;
    htmlParts.push(`<p>${paraLines.map((l) => formatInlineMarkdown(l)).join('<br/>')}</p>`);
    paraLines = [];
  };

  const flushQuote = () => {
    if (quoteLines.length === 0) return;
    const paragraphs: string[] = [];
    let current: string[] = [];
    for (const qLine of quoteLines) {
      if (!qLine.trim()) {
        if (current.length > 0) {
          paragraphs.push(`<p>${current.map((l) => formatInlineMarkdown(l)).join('<br/>')}</p>`);
          current = [];
        }
      } else {
        current.push(qLine);
      }
    }
    if (current.length > 0) {
      paragraphs.push(`<p>${current.map((l) => formatInlineMarkdown(l)).join('<br/>')}</p>`);
    }
    htmlParts.push(`<blockquote>${paragraphs.join('')}</blockquote>`);
    quoteLines = [];
  };

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];

    // Inside fenced code block
    if (inCode) {
      const closeRe = new RegExp(`^\\s{0,3}${codeFenceChar}{${codeFenceLen},}\\s*$`);
      if (closeRe.test(line)) {
        htmlParts.push(
          `<pre><code${codeLang ? ` class="language-${escapeHtml(codeLang)}"` : ''}>${escapeHtml(
            codeLines.join('\n'),
          )}</code></pre>`,
        );
        inCode = false;
        codeFenceChar = '';
        codeFenceLen = 0;
        codeLang = '';
        codeLines = [];
      } else {
        codeLines.push(line);
      }
      continue;
    }

    // Opening fenced code block (``` or ~~~, optionally indented inside a list item)
    const openFence = /^\s*(`{3,}|~{3,})([a-zA-Z0-9_+-]*)[ \t]*$/.exec(line);
    if (openFence) {
      flushParagraph();
      flushQuote();
      if (measureIndent(line) === 0) {
        flushLists();
      }
      inCode = true;
      codeFenceChar = openFence[1][0];
      codeFenceLen = openFence[1].length;
      codeLang = openFence[2] ?? '';
      continue;
    }

    const trimmed = line.trim();
    if (!trimmed) {
      flushParagraph();
      flushQuote();
      flushLists();
      continue;
    }

    // Blockquote
    if (trimmed.startsWith('>')) {
      flushParagraph();
      flushLists();
      quoteLines.push(trimmed.replace(/^>\s?/, ''));
      continue;
    }
    flushQuote();

    // GFM table (header row + separator row)
    const nextLine = lines[i + 1];
    if (trimmed.includes('|') && typeof nextLine === 'string' && nextLine.includes('-')) {
      const aligns = parseTableAlignments(nextLine);
      if (aligns && aligns.length > 0) {
        flushParagraph();
        flushLists();
        const headCells = splitTableRow(trimmed);
        const alignAttr = (idx: number): string => {
          const a = aligns[idx];
          return a === 'center' || a === 'right' ? ` style="text-align:${a}"` : '';
        };
        const thead = `<thead><tr>${headCells
          .map((c, idx) => `<th${alignAttr(idx)}>${formatInlineMarkdown(c)}</th>`)
          .join('')}</tr></thead>`;
        const bodyRows: string[] = [];
        let j = i + 2;
        while (j < lines.length) {
          const rowLine = lines[j].trim();
          if (!rowLine || !rowLine.includes('|')) break;
          const cells = splitTableRow(rowLine);
          bodyRows.push(
            `<tr>${cells
              .map((c, idx) => `<td${alignAttr(idx)}>${formatInlineMarkdown(c)}</td>`)
              .join('')}</tr>`,
          );
          j += 1;
        }
        const tbody = bodyRows.length > 0 ? `<tbody>${bodyRows.join('')}</tbody>` : '';
        htmlParts.push(`<table>${thead}${tbody}</table>`);
        i = j - 1;
        continue;
      }
    }

    // Headings h1 - h6 (supports optional closing ### hashes)
    const headingMatch = /^(#{1,6})\s+(.+?)(?:\s+#+)?$/.exec(trimmed);
    if (headingMatch) {
      flushParagraph();
      flushLists();
      const level = headingMatch[1].length;
      htmlParts.push(`<h${level}>${formatInlineMarkdown(headingMatch[2])}</h${level}>`);
      continue;
    }

    // Horizontal rule
    if (/^(?:-\s*){3,}$|^(?:\*\s*){3,}$|^(?:_\s*){3,}$/.test(trimmed)) {
      flushParagraph();
      flushLists();
      htmlParts.push('<hr/>');
      continue;
    }

    // Unordered or ordered list (with nesting + task checkboxes)
    const ulMatch = /^(\s*)([-*+])\s+(.+)$/.exec(line);
    const olMatch = /^(\s*)(\d+)\.\s+(.+)$/.exec(line);
    if (ulMatch || olMatch) {
      flushParagraph();
      const indent = measureIndent((ulMatch ?? olMatch)![1]);
      const type: 'ul' | 'ol' = ulMatch ? 'ul' : 'ol';
      const itemRaw = (ulMatch ?? olMatch)![3];
      const startNum = olMatch ? Number(olMatch[2]) : 1;

      while (listStack.length > 0 && indent < listStack[listStack.length - 1].indent) {
        const popped = listStack.pop();
        if (popped) htmlParts.push(`</${popped.type}>`);
      }

      const top = listStack[listStack.length - 1];
      if (!top || indent > top.indent) {
        const startAttr = type === 'ol' && startNum !== 1 ? ` start="${startNum}"` : '';
        listStack.push({ type, indent });
        htmlParts.push(`<${type}${startAttr}>`);
      } else if (top.type !== type) {
        htmlParts.push(`</${top.type}>`);
        listStack.pop();
        const startAttr = type === 'ol' && startNum !== 1 ? ` start="${startNum}"` : '';
        listStack.push({ type, indent });
        htmlParts.push(`<${type}${startAttr}>`);
      }

      const taskMatch = /^\[([ xX])\]\s+([\s\S]*)$/.exec(itemRaw);
      if (type === 'ul' && taskMatch) {
        const checked = taskMatch[1].toLowerCase() === 'x';
        htmlParts.push(
          `<li class="task-item"><input type="checkbox" disabled${checked ? ' checked' : ''} /><span>${formatInlineMarkdown(
            taskMatch[2],
          )}</span></li>`,
        );
      } else {
        htmlParts.push(`<li>${formatInlineMarkdown(itemRaw)}</li>`);
      }
      continue;
    }

    flushLists();
    paraLines.push(trimmed);
  }

  if (inCode) {
    htmlParts.push(
      `<pre><code${codeLang ? ` class="language-${escapeHtml(codeLang)}"` : ''}>${escapeHtml(
        codeLines.join('\n'),
      )}</code></pre>`,
    );
  }
  flushParagraph();
  flushQuote();
  flushLists();

  return htmlParts.join('\n');
}

function getDocumentSheetCss(rootSelector: string): string {
  return `
    ${rootSelector} {
      color: #111827;
      font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", Roboto, "PingFang SC", "Microsoft YaHei", sans-serif;
      font-size: 14.5px;
      line-height: 1.72;
      overflow-wrap: anywhere;
      word-break: break-word;
    }
    ${rootSelector} * { box-sizing: border-box; }
    ${rootSelector} h1 { font-size: 26px; font-weight: 700; margin: 0 0 16px; letter-spacing: -0.02em; line-height: 1.3; }
    ${rootSelector} h2 { font-size: 20px; font-weight: 650; margin: 28px 0 12px; padding-bottom: 6px; border-bottom: 1px solid #e5e7eb; line-height: 1.35; }
    ${rootSelector} h3 { font-size: 16.5px; font-weight: 600; margin: 22px 0 8px; line-height: 1.4; }
    ${rootSelector} h4 { font-size: 14.5px; font-weight: 600; margin: 18px 0 6px; color: #1f2937; line-height: 1.45; }
    ${rootSelector} h5 { font-size: 13.5px; font-weight: 600; margin: 14px 0 6px; color: #374151; line-height: 1.45; }
    ${rootSelector} h6 { font-size: 13px; font-weight: 600; margin: 12px 0 4px; color: #4b5563; line-height: 1.45; }
    ${rootSelector} p { margin: 10px 0; overflow-wrap: anywhere; word-break: break-word; }
    ${rootSelector} ul, ${rootSelector} ol { margin: 8px 0 10px; padding-left: 22px; }
    ${rootSelector} ul ul, ${rootSelector} ul ol, ${rootSelector} ol ul, ${rootSelector} ol ol { margin: 4px 0; }
    ${rootSelector} li { margin: 4px 0; overflow-wrap: anywhere; word-break: break-word; }
    ${rootSelector} li.task-item { list-style: none; margin-left: -18px; display: flex; align-items: baseline; gap: 6px; }
    ${rootSelector} li.task-item input[type="checkbox"] { margin: 0; vertical-align: middle; accent-color: #2563eb; }
    ${rootSelector} a { color: #2563eb; text-decoration: underline; text-underline-offset: 2px; overflow-wrap: anywhere; word-break: break-word; }
    ${rootSelector} a.file-ref {
      display: inline;
      padding: 1px 6px;
      border-radius: 5px;
      background: #eff6ff;
      border: 1px solid #dbeafe;
      color: #1d4ed8;
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      font-size: 0.88em;
      text-decoration: none;
    }
    ${rootSelector} del { color: #6b7280; text-decoration: line-through; }
    ${rootSelector} img { max-width: 100%; height: auto; border-radius: 8px; margin: 10px 0; }
    ${rootSelector} blockquote {
      margin: 14px 0;
      padding: 10px 14px;
      border-left: 3px solid #2563eb;
      background: #f8fafc;
      color: #374151;
      border-radius: 0 8px 8px 0;
      overflow-wrap: anywhere;
      word-break: break-word;
    }
    ${rootSelector} blockquote p { margin: 4px 0; }
    ${rootSelector} code {
      padding: 1px 5px;
      border-radius: 4px;
      background: #f3f4f6;
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      font-size: 0.88em;
      overflow-wrap: anywhere;
      word-break: break-word;
    }
    ${rootSelector} pre {
      overflow-x: auto;
      padding: 14px 16px;
      border-radius: 10px;
      background: #f8fafc;
      border: 1px solid #e5e7eb;
      line-height: 1.5;
      margin: 12px 0;
    }
    ${rootSelector} pre code { padding: 0; background: transparent; white-space: pre; word-break: normal; }
    ${rootSelector} table {
      width: 100%;
      border-collapse: collapse;
      margin: 16px 0;
      font-size: 13.5px;
      table-layout: auto;
    }
    ${rootSelector} th, ${rootSelector} td {
      padding: 8px 12px;
      border: 1px solid #e5e7eb;
      text-align: left;
      vertical-align: top;
      overflow-wrap: anywhere;
      word-break: break-word;
    }
    ${rootSelector} th { background: #f8fafc; font-weight: 600; }
    ${rootSelector} hr { border: 0; border-top: 1px solid #e5e7eb; margin: 24px 0; }
    @page { margin: 16mm 14mm; }
    @media print {
      ${rootSelector} { font-size: 12.5px; line-height: 1.62; }
      ${rootSelector} h1, ${rootSelector} h2, ${rootSelector} h3, ${rootSelector} h4, ${rootSelector} h5, ${rootSelector} h6 {
        break-after: avoid;
        page-break-after: avoid;
      }
      ${rootSelector} pre, ${rootSelector} blockquote, ${rootSelector} tr, ${rootSelector} img {
        break-inside: avoid;
        page-break-inside: avoid;
      }
      ${rootSelector} pre, ${rootSelector} pre code {
        white-space: pre-wrap;
        overflow-wrap: anywhere;
        word-break: break-word;
      }
      ${rootSelector} a { color: #1d4ed8; }
      ${rootSelector} a.file-ref { background: #f3f4f6; border-color: #d1d5db; color: #111827; }
    }
  `;
}

export function buildStandaloneDocumentHtml(title: string, markdown: string): string {
  const safeTitle = escapeHtml(title);
  const body = renderMarkdownBodyToHtml(markdown);
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${safeTitle}</title>
  <style>
    :root { color-scheme: light; }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 48px 24px;
      background: #fafafa;
      color: #111827;
    }
    article {
      max-width: 780px;
      margin: 0 auto;
      padding: 40px 44px;
      background: #ffffff;
      border: 1px solid #e5e7eb;
      border-radius: 16px;
      box-shadow: 0 1px 3px rgba(0, 0, 0, 0.04);
    }
${getDocumentSheetCss('article')}
    @media print {
      body { padding: 0; background: #ffffff; }
      article { border: 0; box-shadow: none; padding: 0; max-width: 100%; border-radius: 0; }
    }
  </style>
</head>
<body>
  <article>
${body}
  </article>
</body>
</html>`;
}

export function downloadTextFile(filename: string, content: string, mimeType: string): void {
  if (typeof document === 'undefined' || typeof URL === 'undefined') return;
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

type TauriInvokeFn = (cmd: string, args?: Record<string, unknown>) => Promise<unknown>;

function getTauriInvoke(): TauriInvokeFn | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as {
    __TAURI_INTERNALS__?: { invoke?: TauriInvokeFn };
    __TAURI__?: { core?: { invoke?: TauriInvokeFn }; invoke?: TauriInvokeFn };
  };
  if (typeof win.__TAURI_INTERNALS__?.invoke === 'function') {
    return win.__TAURI_INTERNALS__.invoke.bind(win.__TAURI_INTERNALS__);
  }
  if (typeof win.__TAURI__?.core?.invoke === 'function') {
    return win.__TAURI__.core.invoke.bind(win.__TAURI__.core);
  }
  if (typeof win.__TAURI__?.invoke === 'function') {
    return win.__TAURI__.invoke.bind(win.__TAURI__);
  }
  return null;
}

export function printMarkdownAsPdf(title: string, markdown: string): void {
  if (typeof document === 'undefined' || typeof window === 'undefined') return;

  if (activePrintCleanup) {
    activePrintCleanup();
  }

  const prevTitle = document.title;
  const nextTitle = title.trim() || prevTitle;
  const sheet = document.createElement('div');
  sheet.id = PRINT_SHEET_ID;
  sheet.setAttribute('aria-hidden', 'true');
  sheet.innerHTML = `<style>${getDocumentSheetCss(`#${PRINT_SHEET_ID} article`)}</style><article>${renderMarkdownBodyToHtml(
    markdown,
  )}</article>`;

  document.body.appendChild(sheet);
  document.body.classList.add(PRINTING_BODY_CLASS);
  document.title = nextTitle;

  let cleaned = false;
  let fallbackTimer: number | null = null;

  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    if (fallbackTimer !== null) {
      window.clearTimeout(fallbackTimer);
      fallbackTimer = null;
    }
    window.removeEventListener('afterprint', cleanup);
    sheet.remove();
    document.body.classList.remove(PRINTING_BODY_CLASS);
    document.title = prevTitle;
    if (activePrintCleanup === cleanup) {
      activePrintCleanup = null;
    }
  };

  activePrintCleanup = cleanup;
  window.addEventListener('afterprint', cleanup, { once: true });
  fallbackTimer = window.setTimeout(cleanup, PRINT_CLEANUP_FALLBACK_MS);

  const triggerNativePrint = () => {
    const tauriInvoke = getTauriInvoke();
    if (tauriInvoke) {
      void tauriInvoke('desktop_print_webview').catch(() => {
        try {
          window.print();
        } catch {
          // ignore if print dialog is blocked
        }
      });
      return;
    }
    try {
      window.print();
    } catch {
      // ignore if print dialog is blocked
    }
  };

  if (typeof window.requestAnimationFrame === 'function') {
    window.requestAnimationFrame(() => {
      triggerNativePrint();
    });
  } else {
    triggerNativePrint();
  }
}

export function deriveOutcomeSnippet(rawContent: string, isZh = false): string | null {
  const deliverables = extractDeliverablesFromMessage(rawContent);
  const htmlItem = deliverables.find((d): d is HtmlDeliverable => d.kind === 'html');
  if (htmlItem) {
    return isZh ? `已生成原型：${htmlItem.title}` : `Prototype: ${htmlItem.title}`;
  }
  const docItem = deliverables.find((d): d is DocumentDeliverable => d.kind === 'document');
  if (docItem) {
    return isZh ? `已生成方案：${docItem.title}` : `Document: ${docItem.title}`;
  }
  const clean = stripThinkingTags(rawContent ?? '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/^\s{0,3}(?:#{1,6}|>|\*|-|\+|\d+\.)\s+/gm, '');
  const firstLine = clean
    .split(/\r?\n/)
    .map((line) => line.replace(/\*\*|`|__/g, '').replace(/\s+/g, ' ').trim())
    .find((line) => line.length >= 6);
  if (!firstLine) return null;
  return firstLine.length > 56 ? `${firstLine.slice(0, 56)}…` : firstLine;
}

export function readSessionOutcomeSnippets(): Record<string, string> {
  if (typeof localStorage === 'undefined') return {};
  try {
    const raw = localStorage.getItem(SESSION_OUTCOME_SNIPPETS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof v === 'string' && v.trim()) {
        out[k] = v;
      }
    }
    return out;
  } catch {
    return {};
  }
}

export function recordSessionOutcomeSnippet(
  sessionId: string,
  rawContent: string,
  isZh = false,
): void {
  if (!sessionId || typeof localStorage === 'undefined') return;
  const snippet = deriveOutcomeSnippet(rawContent, isZh);
  if (!snippet) return;
  const current = readSessionOutcomeSnippets();
  if (current[sessionId] === snippet) return;
  const entries = Object.entries(current).filter(([k]) => k !== sessionId);
  entries.push([sessionId, snippet]);
  const trimmed = entries.slice(-MAX_STORED_SNIPPETS);
  const next: Record<string, string> = Object.fromEntries(trimmed);
  try {
    localStorage.setItem(SESSION_OUTCOME_SNIPPETS_KEY, JSON.stringify(next));
  } catch {
    // ignore storage errors
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(SESSION_OUTCOME_SNIPPETS_EVENT));
  }
}
