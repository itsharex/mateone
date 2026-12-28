import hljs from 'highlight.js/lib/core';
import bash from 'highlight.js/lib/languages/bash';
import c from 'highlight.js/lib/languages/c';
import cpp from 'highlight.js/lib/languages/cpp';
import css from 'highlight.js/lib/languages/css';
import go from 'highlight.js/lib/languages/go';
import java from 'highlight.js/lib/languages/java';
import javascript from 'highlight.js/lib/languages/javascript';
import json from 'highlight.js/lib/languages/json';
import markdown from 'highlight.js/lib/languages/markdown';
import python from 'highlight.js/lib/languages/python';
import rust from 'highlight.js/lib/languages/rust';
import sql from 'highlight.js/lib/languages/sql';
import typescript from 'highlight.js/lib/languages/typescript';
import xml from 'highlight.js/lib/languages/xml';
import yaml from 'highlight.js/lib/languages/yaml';

let registered = false;
function ensureRegistered() {
  if (registered) return;
  registered = true;
  hljs.registerLanguage('rust', rust);
  hljs.registerLanguage('typescript', typescript);
  hljs.registerLanguage('javascript', javascript);
  hljs.registerLanguage('json', json);
  hljs.registerLanguage('yaml', yaml);
  hljs.registerLanguage('markdown', markdown);
  hljs.registerLanguage('python', python);
  hljs.registerLanguage('go', go);
  hljs.registerLanguage('java', java);
  hljs.registerLanguage('c', c);
  hljs.registerLanguage('cpp', cpp);
  hljs.registerLanguage('css', css);
  hljs.registerLanguage('xml', xml);
  hljs.registerLanguage('bash', bash);
  hljs.registerLanguage('sql', sql);
}

export function inferLanguageFromPath(path?: string | null): string | undefined {
  if (!path) return undefined;
  const lower = path.toLowerCase();
  const name = lower.split('/').pop() ?? lower;
  if (name === 'dockerfile') return 'bash';
  if (name === 'cargo.toml' || name.endsWith('.toml')) return 'yaml';
  const ext = name.includes('.') ? name.split('.').pop() ?? '' : '';
  switch (ext) {
    case 'rs':
      return 'rust';
    case 'ts':
    case 'tsx':
    case 'mts':
    case 'cts':
      return 'typescript';
    case 'js':
    case 'jsx':
    case 'mjs':
    case 'cjs':
      return 'javascript';
    case 'json':
    case 'jsonc':
      return 'json';
    case 'yml':
    case 'yaml':
      return 'yaml';
    case 'md':
    case 'mdx':
      return 'markdown';
    case 'py':
      return 'python';
    case 'go':
      return 'go';
    case 'java':
      return 'java';
    case 'c':
    case 'h':
      return 'c';
    case 'cc':
    case 'cpp':
    case 'hpp':
      return 'cpp';
    case 'css':
    case 'scss':
      return 'css';
    case 'html':
    case 'htm':
    case 'svg':
    case 'xml':
      return 'xml';
    case 'sh':
    case 'bash':
    case 'zsh':
      return 'bash';
    case 'sql':
      return 'sql';
    default:
      return undefined;
  }
}

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

const HIGHLIGHT_CACHE_MAX = 8000;
const highlightLineCache = new Map<string, string>();

/** Highlights a single line safely using highlight.js core with bounded LRU cache. */
export function highlightCodeLine(text: string, language?: string): string {
  if (!text) return ' ';
  if (!language || text.length > 1500) return escapeHtml(text);
  const key = `${language}\0${text}`;
  const cached = highlightLineCache.get(key);
  if (cached !== undefined) return cached;
  ensureRegistered();
  if (!hljs.getLanguage(language)) return escapeHtml(text);
  let out: string;
  try {
    out = hljs.highlight(text, { language, ignoreIllegals: true }).value;
  } catch {
    out = escapeHtml(text);
  }
  if (highlightLineCache.size >= HIGHLIGHT_CACHE_MAX) {
    // Evict oldest ~20% in O(k) to keep memory strictly bounded.
    let drop = Math.floor(HIGHLIGHT_CACHE_MAX * 0.2);
    for (const k of highlightLineCache.keys()) {
      highlightLineCache.delete(k);
      drop -= 1;
      if (drop <= 0) break;
    }
  }
  highlightLineCache.set(key, out);
  return out;
}

/** Highlights an entire code block and returns HTML split per line for synchronized gutters. */
export function highlightCodeLines(content: string, language?: string): string[] {
  const rawLines = content.split('\n');
  if (!language || content.length > 350_000) {
    return rawLines.map(escapeHtml);
  }
  ensureRegistered();
  if (!hljs.getLanguage(language)) {
    return rawLines.map(escapeHtml);
  }
  try {
    // Highlight line-by-line to guarantee 1:1 balanced HTML tags per row in virtualized/table layouts.
    return rawLines.map((l) => (l ? hljs.highlight(l, { language, ignoreIllegals: true }).value : ''));
  } catch {
    return rawLines.map(escapeHtml);
  }
}
