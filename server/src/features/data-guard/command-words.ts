export interface Invocation { cmd: string; args: string[] }

const WRAPPERS = new Set(['sudo', 'doas', 'env', 'nohup', 'time', 'command', 'exec', 'xargs', 'timeout', 'wsl', 'bash', 'sh', 'zsh', 'dash', 'ksh', 'cmd', 'pwsh', 'powershell', 'start-process', 'saps', 'invoke-expression', 'iex', 'invoke-command', 'icm', 'start', 'call', 'npx']);
const DEPTH = 4;
const REREAD = 12;

const unquote = (word: string) => word.replace(/["'`^]/g, '');
const name = (word: string) => unquote(word).split(/[\\/]/).pop()!.toLowerCase().replace(/\.(exe|cmd|bat|com|ps1)$/, '');

const RUNS_TEXT = new Set([...WRAPPERS, 'python', 'python3', 'py', 'node', 'deno', 'bun', 'perl', 'ruby', 'php', 'osascript']);
const HEREDOC = /(?<!<)<<-?\s*(['"]?)([A-Za-z_]\w*)\1/;

// A heredoc that a file writer reads (cat > notes.md <<EOF) is data, not commands; one a shell or interpreter reads,
// directly or through a pipe, stays. A body without its closing line stays too.
export function withoutDataHeredocs(command: string): string {
  const lines = command.split('\n');
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    out.push(lines[i]);
    const m = HEREDOC.exec(lines[i]);
    if (!m) continue;
    const end = lines.findIndex((l, j) => j > i && l.trim() === m[2]);
    if (end < 0) continue;
    const before = lines[i].slice(0, m.index).split(/[;&|]/).pop() ?? '';
    const reader = (before.match(/(?:"[^"]*"|'[^']*'|[^\s"'])+/g) ?? []).find((w) => !/^[A-Za-z_]\w*=/.test(w));
    const piped = lines[i].slice(m.index).split('|').slice(1).map((p) => p.trim().split(/\s+/)[0] ?? '');
    if ([reader ?? '', ...piped].some((w) => w && RUNS_TEXT.has(name(w)))) continue;
    // An unquoted delimiter lets the shell run $(...) and `...` inside the body.
    if (!m[1] && /\$\(|`/.test(lines.slice(i + 1, end).join('\n'))) continue;
    i = end;
  }
  return out.join('\n');
}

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
