import type { Unit } from './units.ts';

export interface CodeSymbol { name: string; kind: string; line: number }
export interface FileOutline { symbols: CodeSymbol[]; lines: number }

type Rule = [RegExp, string?];

const MODS = 'public|private|protected|internal|static|virtual|override|abstract|async|sealed|extern|partial|unsafe|final|open|synchronized|readonly';
const KEYWORDS = new Set(['if', 'for', 'foreach', 'while', 'switch', 'catch', 'using', 'lock', 'return', 'else', 'do', 'function', 'constructor']);

const JS: Rule[] = [
  [/^\s*(?:export\s+)?(?:default\s+)?(?:declare\s+)?(?:abstract\s+)?(?<kind>class|interface|enum)\s+(?<name>[\w$]+)/],
  [/^\s*(?:export\s+)?(?:declare\s+)?type\s+(?<name>[\w$]+)\s*(?:<[^=]*>)?\s*=/, 'type'],
  [/^\s*(?:export\s+)?(?:default\s+)?(?:declare\s+)?(?:async\s+)?function\*?\s+(?<name>[\w$]+)/, 'function'],
  [/^(?:export\s+)?(?:const|let|var)\s+(?<name>[\w$]+)/, 'const'],
];
const CSHARP: Rule[] = [
  [/^\s*namespace\s+(?<name>[\w.]+)/, 'namespace'],
  [new RegExp(`^\\s*(?:(?:${MODS}|file|new|record)\\s+)*(?<kind>class|struct|interface|enum|record)\\s+(?<name>\\w+)`)],
  [new RegExp(`^\\s+(?:(?:${MODS})\\s+)+[\\w<>\\[\\],.?]+(?:\\s+[\\w<>\\[\\],.?]+)*?\\s+(?<name>\\w+)\\s*(?:<[^>(]*>)?\\s*\\(`), 'method'],
];
const JAVA: Rule[] = [
  [new RegExp(`^\\s*(?:(?:${MODS})\\s+)*(?<kind>class|interface|enum|record)\\s+(?<name>\\w+)`)],
  [new RegExp(`^\\s+(?:(?:${MODS})\\s+)+[\\w<>\\[\\],.?]+(?:\\s+[\\w<>\\[\\],.?]+)*?\\s+(?<name>\\w+)\\s*\\(`), 'method'],
];
const KOTLIN: Rule[] = [
  [/^\s*(?:(?:public|private|protected|internal|open|abstract|sealed|data|enum|inline|annotation|value)\s+)*(?<kind>class|interface|object)\s+(?<name>\w+)/],
  [/^\s*(?:(?:public|private|protected|internal|open|override|abstract|suspend|inline|operator|tailrec)\s+)*fun\s+(?:<[^>]*>\s*)?(?:[\w.<>?]+\.)?(?<name>\w+)\s*\(/, 'function'],
];
const PYTHON: Rule[] = [
  [/^\s*class\s+(?<name>\w+)/, 'class'],
  [/^\s*(?:async\s+)?def\s+(?<name>\w+)/, 'function'],
];
const POWERSHELL: Rule[] = [
  [/^\s*(?:function|filter)\s+(?<name>[\w:-]+)/i, 'function'],
  [/^\s*class\s+(?<name>\w+)/i, 'class'],
];
const GO: Rule[] = [
  [/^func\s+\(\s*\w+\s+\*?\w+\s*\)\s*(?<name>\w+)/, 'method'],
  [/^func\s+(?<name>\w+)/, 'function'],
  [/^type\s+(?<name>\w+)\s+(?<kind>struct|interface)/],
  [/^type\s+(?<name>\w+)\s/, 'type'],
];
const RUST: Rule[] = [
  [/^\s*(?:pub(?:\([^)]*\))?\s+)?(?:const\s+)?(?:async\s+)?(?:unsafe\s+)?fn\s+(?<name>\w+)/, 'function'],
  [/^\s*(?:pub(?:\([^)]*\))?\s+)?(?<kind>struct|enum|trait|mod|type)\s+(?<name>\w+)/],
  [/^\s*impl(?:<[^>]*>)?\s+(?:[\w:<>]+\s+for\s+)?(?<name>\w+)/, 'impl'],
];
const DART: Rule[] = [
  [/^\s*(?:abstract\s+|base\s+|final\s+|sealed\s+|interface\s+)*(?<kind>class|mixin|enum|extension)\s+(?<name>\w+)/],
];

const RULES: Record<string, Rule[]> = {
  ts: JS, tsx: JS, mts: JS, cts: JS, js: JS, jsx: JS, mjs: JS, cjs: JS,
  cs: CSHARP, java: JAVA, kt: KOTLIN, kts: KOTLIN, py: PYTHON, ps1: POWERSHELL, psm1: POWERSHELL, go: GO, rs: RUST, dart: DART,
};
const METHOD_TYPES = new Set(['ts', 'tsx', 'mts', 'cts', 'js', 'jsx', 'mjs', 'cjs']);
const JS_METHOD = /^\s+(?:(?:public|private|protected|static|async|readonly|override|get|set)\s+)*(?<name>[\w$#]+)\s*(?:<[^>]*>)?\([^)]*\)\s*(?::[^={]+)?\{\s*$/;

export const hasSymbols = (type: string): boolean => Object.hasOwn(RULES, type);

// shortcut: one line at a time, so a declaration split over lines is missed; a real parser per language if that bites.
export function outlineOf(type: string, units: Unit[], max: number): FileOutline {
  const symbols: CodeSymbol[] = [];
  const rules = RULES[type];
  let inClass = false;
  for (const unit of units) {
    if (symbols.length >= max) break;
    const line = Number(/\d+/.exec(unit.location)?.[0] ?? 0);
    const text = unit.text;
    if (!rules || text.length > 400) continue;
    let found = false;
    for (const [re, kind] of rules) {
      const m = re.exec(text);
      const name = m?.groups?.name;
      if (!name || KEYWORDS.has(name)) continue;
      const k = kind ?? m.groups?.kind ?? 'symbol';
      if (k === 'class') inClass = true;
      symbols.push({ name, kind: k, line });
      found = true;
      break;
    }
    if (found || !inClass || !METHOD_TYPES.has(type)) continue;
    const method = JS_METHOD.exec(text)?.groups?.name;
    if (method && !KEYWORDS.has(method)) symbols.push({ name: method, kind: 'method', line });
  }
  return { symbols, lines: units.length - (units.at(-1)?.text === '' ? 1 : 0) };
}

// "getUserById" and "ORDERS_PORT" read as words, so a question in plain words reaches them.
export const symbolWords = (name: string): string => name.replace(/([a-z\d])([A-Z])/g, '$1 $2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2').replace(/[^\p{L}\p{N}]+/gu, ' ');
