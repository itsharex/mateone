export type CodeSymbolKind =
  | 'fn'
  | 'struct'
  | 'enum'
  | 'trait'
  | 'impl'
  | 'class'
  | 'interface'
  | 'type'
  | 'const'
  | 'heading';

export interface CodeSymbol {
  name: string;
  kind: CodeSymbolKind;
  line: number; // 1-indexed
}

export interface TextMatch {
  line: number; // 1-indexed
  column: number; // 0-indexed
  length: number;
}

const MAX_SYMBOLS = 250;
const MAX_MATCHES = 2_000;
const NON_CODE_OUTLINE_LANGS = new Set([
  'yaml',
  'yml',
  'json',
  'jsonc',
  'toml',
  'ini',
  'xml',
  'lock',
]);

export function extractCodeSymbols(content: string, language?: string): CodeSymbol[] {
  if (!content) return [];
  const lang = (language ?? '').toLowerCase();
  if (NON_CODE_OUTLINE_LANGS.has(lang)) return [];
  if (!lang && content.length > 400_000) return [];
  const lines = content.split('\n');
  const out: CodeSymbol[] = [];

  for (let i = 0; i < lines.length; i += 1) {
    if (out.length >= MAX_SYMBOLS) break;
    const raw = lines[i];
    const lineNo = i + 1;
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith('//') || trimmed.startsWith('/*') || trimmed.startsWith('*')) {
      continue;
    }

    if (lang === 'markdown' || lang === 'md') {
      const m = trimmed.match(/^(#{1,4})\s+(.+?)\s*#*$/);
      if (m) {
        out.push({ name: m[2].trim(), kind: 'heading', line: lineNo });
      }
      continue;
    }

    if (lang === 'rust' || lang === 'rs') {
      const m = trimmed.match(
        /^(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?(?:unsafe\s+)?(fn|struct|enum|trait|type|const)\s+([A-Za-z_][A-Za-z0-9_]*)/,
      );
      if (m) {
        out.push({ name: m[2], kind: m[1] as CodeSymbolKind, line: lineNo });
        continue;
      }
      const implMatch = trimmed.match(/^impl(?:<[^>]*>)?\s+([A-Za-z0-9_:<>]+(?:\s+for\s+[A-Za-z0-9_:<>]+)?)/);
      if (implMatch) {
        out.push({ name: implMatch[1].trim(), kind: 'impl', line: lineNo });
      }
      continue;
    }

    if (lang === 'python' || lang === 'py') {
      const m = trimmed.match(/^(?:async\s+)?(def|class)\s+([A-Za-z_][A-Za-z0-9_]*)/);
      if (m) {
        out.push({ name: m[2], kind: m[1] === 'def' ? 'fn' : 'class', line: lineNo });
      }
      continue;
    }

    if (lang === 'go') {
      const fnMatch = trimmed.match(/^func\s+(?:\([^)]+\)\s*)?([A-Za-z_][A-Za-z0-9_]*)/);
      if (fnMatch) {
        out.push({ name: fnMatch[1], kind: 'fn', line: lineNo });
        continue;
      }
      const typeMatch = trimmed.match(/^type\s+([A-Za-z_][A-Za-z0-9_]*)\s+(struct|interface)/);
      if (typeMatch) {
        out.push({
          name: typeMatch[1],
          kind: typeMatch[2] === 'struct' ? 'struct' : 'interface',
          line: lineNo,
        });
      }
      continue;
    }

    if (lang === 'java' || lang === 'kotlin' || lang === 'kt' || lang === 'csharp' || lang === 'cs') {
      const clsMatch = trimmed.match(
        /^(?:(?:public|private|protected|internal|abstract|final|open|data|sealed|static)\s+)*(class|interface|enum|object)\s+([A-Za-z_][A-Za-z0-9_]*)/,
      );
      if (clsMatch) {
        const k = clsMatch[1] === 'object' ? 'class' : clsMatch[1];
        out.push({ name: clsMatch[2], kind: k as CodeSymbolKind, line: lineNo });
        continue;
      }
      if (lang === 'kotlin' || lang === 'kt') {
        const funMatch = trimmed.match(/^(?:(?:public|private|protected|internal|suspend|override)\s+)*fun\s+(?:<[^>]*>\s*)?([A-Za-z_][A-Za-z0-9_]*)/);
        if (funMatch) {
          out.push({ name: funMatch[1], kind: 'fn', line: lineNo });
        }
      }
      continue;
    }

    // Default / TS / JS / TSX / JSX / fallback
    const fnMatch = trimmed.match(
      /^(?:export\s+(?:default\s+)?)?(?:declare\s+)?(?:async\s+)?(function|class|interface|enum)\s+([A-Za-z_$][A-Za-z0-9_$]*)/,
    );
    if (fnMatch) {
      const k = fnMatch[1] === 'function' ? 'fn' : fnMatch[1];
      out.push({ name: fnMatch[2], kind: k as CodeSymbolKind, line: lineNo });
      continue;
    }
    // Require `=` or `<` so `type Foo,` inside `import { ... }` is never misclassified.
    const tsTypeMatch = trimmed.match(
      /^(?:export\s+)?(?:declare\s+)?type\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*(?:<|=)/,
    );
    if (tsTypeMatch) {
      out.push({ name: tsTypeMatch[1], kind: 'type', line: lineNo });
      continue;
    }
    const arrowMatch = trimmed.match(
      /^(?:export\s+)?const\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*(?::[^=]+)?=\s*(?:async\s*)?(?:\([^)]*\)|[A-Za-z_$][A-Za-z0-9_$]*)\s*=>/,
    );
    if (arrowMatch) {
      out.push({ name: arrowMatch[1], kind: 'fn', line: lineNo });
      continue;
    }
    if (trimmed.match(/^def\s+[A-Za-z_][A-Za-z0-9_]*/) && !lang) {
      const m = trimmed.match(/^def\s+([A-Za-z_][A-Za-z0-9_]*)/);
      if (m) out.push({ name: m[1], kind: 'fn', line: lineNo });
    }
  }

  return out;
}

export function findMatchesInLines(
  lines: string[],
  query: string,
  caseSensitive = false,
): TextMatch[] {
  if (!query) return [];
  const needle = caseSensitive ? query : query.toLowerCase();
  const needleLen = needle.length;
  if (needleLen === 0) return [];
  const matches: TextMatch[] = [];

  for (let i = 0; i < lines.length; i += 1) {
    if (matches.length >= MAX_MATCHES) break;
    const haystack = caseSensitive ? lines[i] : lines[i].toLowerCase();
    let idx = haystack.indexOf(needle, 0);
    while (idx !== -1) {
      matches.push({ line: i + 1, column: idx, length: needleLen });
      if (matches.length >= MAX_MATCHES) break;
      idx = haystack.indexOf(needle, idx + Math.max(1, needleLen));
    }
  }

  return matches;
}

export function symbolKindBadge(kind: CodeSymbolKind): { label: string; color: string } {
  switch (kind) {
    case 'fn':
      return { label: 'f', color: '#3b82f6' };
    case 'struct':
    case 'class':
      return { label: 'C', color: '#f59e0b' };
    case 'interface':
    case 'trait':
      return { label: 'I', color: '#10b981' };
    case 'enum':
      return { label: 'E', color: '#8b5cf6' };
    case 'type':
      return { label: 'T', color: '#06b6d4' };
    case 'impl':
      return { label: 'M', color: '#64748b' };
    case 'const':
      return { label: 'K', color: '#ec4899' };
    case 'heading':
      return { label: '#', color: '#10b981' };
  }
}
