import { codeFlag, isCodeRunner, PIPE_SHELLS, type Segment } from './command-segments.ts';
import type { Danger } from './danger.ts';
import type { WrittenPaths } from './written-paths.ts';

export interface Allowlist {
  entries: string[];
  scripts: string[];
  denyFlags: string[];
  installs: boolean;
  cwd: string;
  written: WrittenPaths;
}

const PACKAGE_MANAGERS = new Set(['npm', 'pnpm', 'yarn', 'bun']);
const SCRIPT_RUNNERS = new Set([...PACKAGE_MANAGERS, 'npx', 'bunx', 'make']);
const INSTALL_VERBS = new Set(['install', 'i', 'add', 'ci', 'update', 'upgrade', 'rebuild', 'install-test', 'it', 'install-ci-test', 'link']);
const PIP = new Set(['pip', 'pip3', 'pipx', 'uv', 'poetry', 'conda']);
const PYTHON_PIP = /^python[\d.]*$|^py$/;
const SOURCING = new Set(['source', '.', 'call', 'start', 'start-process', 'invoke-item', 'ii']);
const EVAL_FLAG = /^--(eval|print)(=|$)/;
const ENCODED = /^-e(c|nc|nco|ncod|ncode|ncoded|ncodedc|ncodedco|ncodedcom|ncodedcomm|ncodedcomma|ncodedcomman|ncodedcommand)?$/i;

const literal = (p: string): string => p.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
const wordRegex = (w: string): RegExp => new RegExp(`^${w.split('*').map(literal).join('.*')}$`, 'i');
const matches = (words: string[], entry: string): boolean => {
  const tokens = entry.trim().split(/\s+/).filter(Boolean);
  return tokens.length > 0 && tokens.length <= words.length && tokens.every((t, i) => wordRegex(t).test(words[i]));
};

function inlineFlag(s: Segment): string | null {
  const flag = s.args.find((a, i) => {
    if (isCodeRunner(s.cmd)) return codeFlag(a) || EVAL_FLAG.test(a) || (s.cmd === 'deno' && i === 0 && a === 'eval');
    if (s.cmd === 'cmd') return /^\/[ck]/i.test(a);
    if (s.cmd === 'pwsh' || s.cmd === 'powershell') return (a.length >= 2 && '-command'.startsWith(a.toLowerCase())) || ENCODED.test(a);
    return PIPE_SHELLS.has(s.cmd) && /^-[a-zA-Z]*c[a-zA-Z]*$/.test(a);
  });
  return flag === undefined ? null : `${s.cmd} ${flag}`;
}

const subcommand = (s: Segment): string | undefined => s.words.slice(1).find((w) => !w.startsWith('-'));

function installRefusal(s: Segment, a: Allowlist): string | null {
  if (a.installs) return null;
  if (PACKAGE_MANAGERS.has(s.cmd) && INSTALL_VERBS.has(subcommand(s) ?? '') && !s.words.includes('--ignore-scripts')) return 'a package install without --ignore-scripts, which would run its lifecycle scripts';
  const pip = PIP.has(s.cmd) || (PYTHON_PIP.test(s.cmd) && s.words.includes('pip')) || (s.cmd === 'python' && s.words.includes('pip'));
  if (pip && s.words.some((w) => ['install', 'add', 'sync', 'download'].includes(w))) return 'a Python package install, which can run code while it installs';
  return null;
}

function writtenRefusal(s: Segment, a: Allowlist): string | null {
  const executes = [s.raw, ...(isCodeRunner(s.cmd) || PIPE_SHELLS.has(s.cmd) || SOURCING.has(s.cmd) || s.cmd === 'powershell' || s.cmd === 'pwsh' ? s.args : [])];
  if (executes.some((w) => w && a.written.has(a.cwd, w))) return 'a file this run wrote or changed, which an unattended run never executes';
  if (SCRIPT_RUNNERS.has(s.cmd) && a.written.hasName('package.json')) return 'a package script after this run changed package.json';
  return null;
}

const isScriptRun = (s: Segment): boolean => PACKAGE_MANAGERS.has(s.cmd) && ['run', 'run-script'].includes(s.words[1] ?? '');

function scriptRefusal(s: Segment, a: Allowlist): string | null {
  const name = s.words.slice(2).find((w) => !w.startsWith('-')) ?? '';
  return a.scripts.includes(name) ? null : `the package script '${name || '(none)'}', which is not in ACC_EXECUTOR_ALLOWED_SCRIPTS`;
}

function refusal(s: Segment, via: string | null, a: Allowlist): string | null {
  const bad = installRefusal(s, a) ?? writtenRefusal(s, a);
  if (bad) return bad;
  if (s.assigns.length) return 'a command with environment variables set in front of it';
  if (/[\\/]/.test(s.raw)) return `a command named by path (${s.raw})`;
  const flag = s.words.find((w) => a.denyFlags.some((f) => w === f || w.startsWith(`${f}=`)));
  if (flag) return `the option ${flag}, which runs a program or writes a file`;
  if (isScriptRun(s)) return scriptRefusal(s, a);
  const words = [s.cmd, ...s.words.slice(1)];
  const viaWords = via ? [via, ...words] : null;
  if (a.entries.some((e) => matches(words, e) || (viaWords !== null && matches(viaWords, e)))) return null;
  const inline = inlineFlag(s);
  return inline ? `inline code (${inline}), refused unless ACC_EXECUTOR_ALLOWLIST names it` : `a command outside the unattended allowlist (ACC_EXECUTOR_ALLOWLIST): ${s.cmd}`;
}

export function allowlistDanger(segments: Segment[], a: Allowlist): Danger | null {
  if (!segments.length) return { reason: 'a command with nothing in it to check', refuse: true, gate: true };
  for (const s of segments) {
    const reason = refusal(s, s.via, a);
    if (reason) return { reason, refuse: true, gate: true };
    for (const w of s.writes) a.written.add(a.cwd, w);
  }
  return null;
}
