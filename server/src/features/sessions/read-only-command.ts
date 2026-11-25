import { topLevelInvocations, type Invocation } from '../data-guard/index.ts';

interface Entry { subs: Set<string> | null; deny: string[]; maxPositional: number }
export type ReadOnlyAllowlist = ReadonlyMap<string, Entry>;

// Entry grammar: name[:sub|sub][!deny+deny][#maxPositional]. A deny of `-x` hits any short cluster with x, `--long*` any prefix.
export function parseReadOnlyAllowlist(entries: readonly string[]): ReadOnlyAllowlist {
  const out = new Map<string, Entry>();
  for (const raw of entries) {
    const m = /^([^:!#]+)(?::([^!#]*))?(?:!([^#]*))?(?:#(\d+))?$/.exec(raw.trim());
    if (!m) throw new Error(`ACC_SCOPED_READONLY_COMMANDS entry '${raw}' must look like name[:sub|sub][!deny+deny][#maxPositional]`);
    out.set(m[1].toLowerCase(), { subs: m[2] ? new Set(m[2].split('|')) : null, deny: m[3] ? m[3].split('+') : [], maxPositional: m[4] ? Number(m[4]) : Infinity });
  }
  return out;
}

const SHELL_RUNNERS = new Set(['bash', 'sh', 'zsh', 'dash', 'ksh']);
const POWERSHELLS = new Set(['pwsh', 'powershell']);
const BENIGN_REDIRECT = /&?\d*>>?\s*(?:\/dev\/null|nul|\$null)(?![\w./-])|\d*>&\d/gi;
const UNREADABLE = /`|\$\(|\$\{|<\(|>\(|<<|[>{]|(?:^|[;&|(\n])\s*[A-Za-z_]\w*=/;
const SED_SCRIPT = /^(?:[0-9,$ ]*|\/[^/;{}]*\/)p$/;

function denied(arg: string, deny: readonly string[]): boolean {
  return deny.some((d) => (d.endsWith('*') ? arg.startsWith(d.slice(0, -1)) : /^-[A-Za-z]$/.test(d) ? /^-[A-Za-z0-9]+$/.test(arg) && arg.includes(d[1]) : arg === d));
}

function innerCommand(cmd: string, args: string[]): string | null {
  const first = args[0]?.toLowerCase() ?? '';
  const runs = SHELL_RUNNERS.has(cmd) ? first === '-c' : cmd === 'cmd' ? first === '/c' : POWERSHELLS.has(cmd) && (first === '-c' || first === '-command');
  return runs ? args.slice(1).join(' ') : null;
}

function invocationReadOnly({ cmd, args }: Invocation, allow: ReadOnlyAllowlist): boolean {
  if (cmd === 'cd') return true;
  const entry = allow.get(cmd);
  if (!entry) return false;
  const positional = args.filter((a) => !a.startsWith('-'));
  if (entry.subs && (args[0] === undefined || !entry.subs.has(args[0]))) return false;
  if (args.some((a) => denied(a, entry.deny)) || positional.length - (entry.subs ? 1 : 0) > entry.maxPositional) return false;
  if (cmd === 'sed') return args.includes('-n') && positional.length > 0 && SED_SCRIPT.test(positional[0]);
  if (cmd === 'git' && args[0] === 'branch') return positional.length === 1 || args.includes('--list') || args.includes('-l');
  return true;
}

// Fails closed: anything the word split cannot fully see is not read-only.
export function isReadOnlyCommand(command: string, allow: ReadOnlyAllowlist): boolean {
  const plain = command.replace(BENIGN_REDIRECT, ' ');
  if (UNREADABLE.test(plain)) return false;
  const calls = topLevelInvocations(plain);
  return calls.length > 0 && calls.every((c) => {
    const inner = SHELL_RUNNERS.has(c.cmd) || c.cmd === 'cmd' || POWERSHELLS.has(c.cmd) ? innerCommand(c.cmd, c.args) : undefined;
    return inner === undefined ? invocationReadOnly(c, allow) : inner !== null && isReadOnlyCommand(inner, allow);
  });
}
