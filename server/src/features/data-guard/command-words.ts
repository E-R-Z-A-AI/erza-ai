import { isInterpreter } from './script-network.ts';

export interface Invocation { cmd: string; args: string[] }

const WRAPPERS = new Set(['sudo', 'doas', 'env', 'nohup', 'time', 'command', 'exec', 'xargs', 'timeout', 'wsl', 'bash', 'sh', 'zsh', 'dash', 'ksh', 'cmd', 'pwsh', 'powershell', 'start-process', 'saps', 'invoke-expression', 'iex', 'invoke-command', 'icm', 'start', 'call', 'npx']);
const DEPTH = 4;
const REREAD = 12;

const unquote = (word: string) => word.replace(/["'`^]/g, '');
const name = (word: string) => unquote(word).split(/[\\/]/).pop()!.toLowerCase().replace(/\.(exe|cmd|bat|com|ps1)$/, '');

const RUNS_TEXT = new Set([...WRAPPERS, 'python', 'python3', 'py', 'node', 'deno', 'bun', 'perl', 'ruby', 'php', 'osascript']);
const HEREDOC = /(?<!<)<<-?\s*(['"]?)([A-Za-z_]\w*)\1/;

export interface Heredocs { shell: string; scripts: { interpreter: string; code: string }[] }

// A heredoc that a file writer reads (cat > notes.md <<EOF) is data, not commands; one a shell reads, directly or through a
// pipe, stays as commands. One an interpreter (python, node...) reads is a script: it leaves the shell text and is returned
// to be judged as code. A body without its closing line stays as commands too.
export function splitHeredocs(command: string): Heredocs {
  const lines = command.split('\n');
  const out: string[] = [];
  const scripts: Heredocs['scripts'] = [];
  for (let i = 0; i < lines.length; i++) {
    out.push(lines[i]);
    const m = HEREDOC.exec(lines[i]);
    if (!m) continue;
    const end = lines.findIndex((l, j) => j > i && l.trim() === m[2]);
    const before = lines[i].slice(0, m.index).split(/[;&|]/).pop() ?? '';
    const reader = (before.match(/(?:"[^"]*"|'[^']*'|[^\s"'])+/g) ?? []).find((w) => !/^[A-Za-z_]\w*=/.test(w));
    const piped = lines[i].slice(m.index).split('|').slice(1).map((p) => p.trim().split(/\s+/)[0] ?? '');
    const readers = [reader ?? '', ...piped].filter(Boolean).map(name);
    const body = lines.slice(i + 1, end < 0 ? lines.length : end).join('\n');
    const interpreter = readers.find(isInterpreter);
    if (interpreter) scripts.push({ interpreter, code: body });
    if (end < 0 || readers.some((w) => RUNS_TEXT.has(w) && !isInterpreter(w))) continue;
    // An unquoted delimiter lets the shell run $(...) and `...` inside the body.
    if (!m[1] && /\$\(|`/.test(body)) continue;
    i = end;
  }
  return { shell: out.join('\n'), scripts };
}

export const withoutDataHeredocs = (command: string): string => splitHeredocs(command).shell;

// shortcut: a plain word split, not a shell grammar; quotes are dropped, chain operators and subshells split commands, and a
// wrapper or shell's remaining words are read again as commands. A command built at run time is not seen.
export function invocations(command: string, depth = 0): Invocation[] {
  const out: Invocation[] = [];
  for (const part of (depth ? command : withoutDataHeredocs(command)).split(/[;&|\n]+|\$\(|[()]/)) {
    const words = (part.match(/(?:"[^"]*"|'[^']*'|[^\s"'])+/g) ?? []).filter((w) => !/^\d*>/.test(w));
    const at = words.findIndex((w) => !/^[A-Za-z_]\w*=/.test(w));
    if (at < 0) continue;
    out.push({ cmd: name(words[at]), args: words.slice(at + 1).map(unquote) });
    if (depth >= DEPTH || !WRAPPERS.has(name(words[at]))) continue;
    for (let i = at + 1; i < Math.min(words.length, at + 1 + REREAD); i++) out.push(...invocations(words.slice(i).map(unquote).join(' ').replace(/^[-/]\w+\s+/, ''), depth + 1));
  }
  return out;
}

export const topLevelInvocations = (command: string): Invocation[] => invocations(command, DEPTH);
