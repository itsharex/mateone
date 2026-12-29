import hljs from 'highlight.js/lib/core';
import bash from 'highlight.js/lib/languages/bash';
import c from 'highlight.js/lib/languages/c';
import cpp from 'highlight.js/lib/languages/cpp';
import css from 'highlight.js/lib/languages/css';
import diff from 'highlight.js/lib/languages/diff';
import go from 'highlight.js/lib/languages/go';
import java from 'highlight.js/lib/languages/java';
import javascript from 'highlight.js/lib/languages/javascript';
import json from 'highlight.js/lib/languages/json';
import kotlin from 'highlight.js/lib/languages/kotlin';
import markdown from 'highlight.js/lib/languages/markdown';
import python from 'highlight.js/lib/languages/python';
import rust from 'highlight.js/lib/languages/rust';
import sql from 'highlight.js/lib/languages/sql';
import swift from 'highlight.js/lib/languages/swift';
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
  hljs.registerLanguage('kotlin', kotlin);
  hljs.registerLanguage('swift', swift);
  hljs.registerLanguage('c', c);
  hljs.registerLanguage('cpp', cpp);
  hljs.registerLanguage('css', css);
  hljs.registerLanguage('diff', diff);
  hljs.registerLanguage('xml', xml);
  hljs.registerLanguage('bash', bash);
  hljs.registerLanguage('sql', sql);
  hljs.registerAliases(['rs'], { languageName: 'rust' });
  hljs.registerAliases(['ts', 'tsx', 'mts', 'cts'], { languageName: 'typescript' });
  hljs.registerAliases(['js', 'jsx', 'mjs', 'cjs'], { languageName: 'javascript' });
  hljs.registerAliases(['yml', 'toml'], { languageName: 'yaml' });
  hljs.registerAliases(['md', 'markdown', 'mdx', 'mdown', 'mkd'], { languageName: 'markdown' });
  hljs.registerAliases(['py', 'pyi', 'pyw'], { languageName: 'python' });
  hljs.registerAliases(['kt', 'kts'], { languageName: 'kotlin' });
  hljs.registerAliases(['h', 'm', 'mm'], { languageName: 'c' });
  hljs.registerAliases(['cc', 'cxx', 'hh', 'hpp', 'hxx'], { languageName: 'cpp' });
  hljs.registerAliases(['scss', 'sass', 'less'], { languageName: 'css' });
  hljs.registerAliases(['patch'], { languageName: 'diff' });
  hljs.registerAliases(['html', 'htm', 'svg', 'vue', 'svelte', 'astro', 'plist'], { languageName: 'xml' });
  hljs.registerAliases(['sh', 'zsh', 'fish', 'shell', 'console'], { languageName: 'bash' });
  hljs.registerAliases(['jsonc', 'json5'], { languageName: 'json' });
}

export function inferLanguageFromPath(path?: string | null): string | undefined {
  if (!path) return undefined;
  const lower = path.toLowerCase();
  const name = lower.split('/').pop() ?? lower;
  if (name === 'dockerfile') return 'bash';
  if (name === 'makefile' || name.endsWith('.cmake') || name.endsWith('.mk')) return 'bash';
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
    case 'json5':
      return 'json';
    case 'yml':
    case 'yaml':
      return 'yaml';
    case 'md':
    case 'markdown':
    case 'mdx':
    case 'mdown':
    case 'mkd':
      return 'markdown';
    case 'py':
    case 'pyi':
    case 'pyw':
      return 'python';
    case 'go':
      return 'go';
    case 'java':
      return 'java';
    case 'kt':
    case 'kts':
      return 'kotlin';
    case 'swift':
      return 'swift';
    case 'c':
    case 'h':
    case 'm':
    case 'mm':
      return 'c';
    case 'cc':
    case 'cpp':
    case 'cxx':
    case 'hh':
    case 'hpp':
    case 'hxx':
      return 'cpp';
    case 'css':
    case 'scss':
    case 'sass':
    case 'less':
      return 'css';
    case 'html':
    case 'htm':
    case 'svg':
    case 'xml':
    case 'vue':
    case 'svelte':
    case 'astro':
    case 'plist':
      return 'xml';
    case 'sh':
    case 'bash':
    case 'zsh':
    case 'fish':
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

/** Highlights a fenced code block safely using the shared highlight.js core registry. */
export function highlightCodeBlockHtml(code: string, language?: string): string {
  if (!code) return '';
  const lang = (language ?? '').trim().toLowerCase();
  if (!lang || lang === 'text' || lang === 'plaintext' || lang === 'plain' || code.length > 150_000) {
    return escapeHtml(code);
  }
  ensureRegistered();
  if (!hljs.getLanguage(lang)) return escapeHtml(code);
  try {
    return hljs.highlight(code, { language: lang, ignoreIllegals: true }).value;
  } catch {
    return escapeHtml(code);
  }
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
