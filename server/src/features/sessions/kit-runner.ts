import fs from 'node:fs';
import path from 'node:path';

const RUNNERS = ['.claude/scripts/workflow/workflow', '.claude/scripts/workflow/workflow.ps1'];
const INTERPRETERS = new Set(['sh', 'bash', 'pwsh', 'powershell']);
const POWERSHELL_FLAGS = new Set(['-noprofile', '-file']);
const ASSIGNMENT = /^([A-Za-z_]\w*)=(.*)$/s;
const REDIRECT = /^\d?>>?(&\d|.*)$/s;
const BARE_REDIRECT = /^\d?>>?$/;

const real = (p: string): string | null => { try { return fs.realpathSync(p); } catch { return null; } };
const same = (a: string, b: string) => (process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b);
const POWERSHELL = new Set(['pwsh', 'powershell']);

// The runner file must exist and be the one inside the project, links followed; a backslash is a path separator only for PowerShell.
function isRunnerPath(word: string, root: string, powershell: boolean): boolean {
  if (word.includes('\\') && !powershell) return false;
  const base = real(root);
  const target = real(path.resolve(root, powershell ? word.replaceAll('\\', '/') : word));
  if (base === null || target === null || path.relative(base, target).startsWith('..') || path.isAbsolute(path.relative(base, target))) return false;
  return RUNNERS.some((r) => { const runner = real(path.resolve(root, r)); return runner !== null && same(target, runner); });
}

function isRunnerPrefix(words: string[], root: string): boolean {
  if (!words.length) return false;
  const lead = words.slice(0, -1);
  const powershell = lead.length ? POWERSHELL.has(lead[0].toLowerCase()) : words.at(-1)!.toLowerCase().endsWith('.ps1');
  if (!isRunnerPath(words.at(-1)!, root, powershell)) return false;
  if (!lead.length) return true;
  return INTERPRETERS.has(lead[0].toLowerCase()) && lead.slice(1).every((w) => POWERSHELL_FLAGS.has(w.toLowerCase()));
}

// Statements split on ; && and newlines; null for anything a shell would read beyond that: pipes, substitution, heredocs, groups, background jobs.
function statements(text: string): string[][] | null {
  const out: string[][] = [];
  let words: string[] = [];
  let word = '';
  let has = false;
  let quote: '"' | "'" | null = null;
  const endWord = () => { if (has) words.push(word); word = ''; has = false; };
  const endStatement = () => { endWord(); if (words.length) out.push(words); words = []; };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    const next = text[i + 1] ?? '';
    if (quote === "'") { if (c === "'") quote = null; else word += c; continue; }
    if (c === '`' || (c === '$' && (next === '(' || next === '{'))) return null;
    if (c === '\\' && !/[\w.\-/\\]/.test(next)) return null;
    if (quote === '"') { if (c === '"') quote = null; else word += c; continue; }
    if (c === '"' || c === "'") { quote = c; has = true; continue; }
    if (c === '\n' || c === '\r' || c === ';') { endStatement(); continue; }
    if (c === ' ' || c === '\t') { endWord(); continue; }
    if (c === '&') {
      if (next === '&') { endStatement(); i++; continue; }
      if (text[i - 1] !== '>' && next !== '>') return null;
    } else if ('|<(){}#'.includes(c)) return null;
    word += c; has = true;
  }
  if (quote) return null;
  endStatement();
  return out;
}

function withoutRedirects(words: string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < words.length; i++) {
    if (BARE_REDIRECT.test(words[i])) { i++; continue; }
    if (!REDIRECT.test(words[i])) out.push(words[i]);
  }
  return out;
}

// True only when the whole command is calls to the project's own kit runner (and plain assignments of it to a variable).
export function isKitCommand(command: string, root: string): boolean {
  const parsed = statements(command);
  if (!parsed?.length) return false;
  const vars = new Set<string>();
  let calls = 0;
  for (const raw of parsed) {
    const words = withoutRedirects(raw);
    if (!words.length) return false;
    const assigned = words.length === 1 ? ASSIGNMENT.exec(words[0]) : null;
    if (assigned) {
      if (!isRunnerPrefix(assigned[2].split(/\s+/).filter(Boolean), root)) return false;
      vars.add(assigned[1]);
      continue;
    }
    const head = /^\$(\w+)$/.exec(words[0]);
    const known = head ? vars.has(head[1]) : [1, 2, 3, 4].some((n) => isRunnerPrefix(words.slice(0, n), root));
    if (!known) return false;
    calls++;
  }
  return calls > 0;
}
