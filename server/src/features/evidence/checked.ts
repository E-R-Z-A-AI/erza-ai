import path from 'node:path';
import type { EvidenceCheck, SessionEvent, VerificationRun } from '../../../../contracts/api.ts';
import { isWithin } from '../../shared/paths.ts';
import { redactSecrets } from '../../shared/redact.ts';
import { riskTier } from '../sessions/index.ts';
import { SHELL_TOOLS } from './commands.ts';

// Test runners, type checkers, linters and builds, matched at the start of one command in a chain.
const CHECKS = [
  /^(npm|pnpm|yarn|bun)( run)? ((test|lint|typecheck|check)(:\S+)?|build)(\s|$)/,
  /^(vitest|jest|tsc|eslint|pytest|ruff|mypy)\b/,
  /^playwright test\b/,
  /^node\s(.*\s)?--test(\s|$)/,
  /^deno (test|check|lint)\b/,
  /^go (test|vet|build)\b/,
  /^cargo (test|check|clippy|build)\b/,
  /^dotnet (test|build)\b/,
  /^(mvn|mvnw|gradle|gradlew) (test|check|build|verify)\b/,
  /^make (test|check)\b/,
  /^((pwsh|powershell)\b.*\s)?\S*workflow\.ps1 verify\b/,
];
// Pipes that only trim what the agent reads: the check still ran, but its exit status is theirs.
const VIEWERS = new Set(['tail', 'head', 'more', 'less', 'select-object', 'select', 'out-host', 'out-string']);
const WRAPPERS =/^(&\s*|\w+=\S*\s+|timeout\s+(-\S+\s+)*\d\S*\s+|npx\s+|bunx\s+|(pnpm|yarn) (exec|dlx)\s+|(uv|poetry) run\s+|(python3?|py) -m\s+)/;
const NOT_RUN = /(^|\s)(--help|-h|--version|--print-config|--showconfig)(\s|$)/;
const CD = /^(cd|pushd|set-location|sl|chdir)(\s|$)/;
const IN_PLACE = /^-[a-z]*i|^--in-place/i;
const REDIRECT = /(?<![<>\d])\d?>>?(?!&)\s*([^\s<>&|;]+)/g;
const FILE_LIKE = /^[^-$]\S*\.\w+$/;
const VOID = new Set(['/dev/null', 'nul', '$null']);
// Changes that no test, build or lint would check.
const NOT_CODE = new Set(['md', 'mdx', 'markdown', 'txt', 'log', 'rst', 'adoc', 'rtf', 'pdf', 'doc', 'docx', 'odt', 'png', 'jpg', 'jpeg', 'gif', 'svg', 'webp', 'ico', 'bmp', 'avif', 'mp3', 'mp4', 'mov', 'wav']);

const isCode = (file: string) => !NOT_CODE.has(/\.([^./\\]+)$/.exec(file)?.[1].toLowerCase() ?? '');
const program = (word: string) => word.split(/[\\/]/).pop()!.toLowerCase().replace(/\.(cmd|exe|bat)$/, '');

function unwrap(part: string): string {
  let s = part.trim();
  for (let before = ''; before !== s;) { before = s; s = s.replace(WRAPPERS, ''); }
  return s;
}

// Files a shell command writes in place: sed or perl -i, a redirect, tee, or PowerShell's content cmdlets.
function shellEdits(segment: string): string[] {
  const words = segment.split(/\s+/).filter(Boolean);
  const tool = program(words[0] ?? '');
  const named = words.slice(1).filter((w) => FILE_LIKE.test(w));
  const out = [...segment.matchAll(REDIRECT)].map((m) => m[1]).filter((t) => !VOID.has(t.toLowerCase()) && FILE_LIKE.test(t));
  if ((tool === 'sed' || tool === 'perl') && words.some((w) => IN_PLACE.test(w))) out.push(...(named.length ? named : ['?']));
  if (['tee', 'set-content', 'add-content', 'out-file'].includes(tool)) out.push(...named);
  return out.filter(isCode);
}

// hidden: the check ran but piped into a viewer, so whether it passed is not known.
type Step = { check: true; hidden?: true } | { edits: string[] };

// A check counts only when its exit status is the command's (nothing after it but '&&'), it runs the checks rather
// than --help or --version, and no cd took it out of the project. A separator inside quotes splits nothing.
function steps(command: string, extra: string[], root: string): Step[] {
  const own = extra.map((c) => c.toLowerCase());
  const unquoted = command.replace(/"([^"]*)"|'([^']*)'/g, (_, a: string | undefined, b: string | undefined) => (a ?? b ?? '').replace(/[;&|\n<>]/g, ' '));
  const parts = unquoted.split(/(&&|\|\||[;|\n])/);
  const out: Step[] = [];
  let cwd: string | null = root;
  for (let i = 0; i < parts.length; i += 2) {
    const s = unwrap(parts[i]);
    const lower = s.toLowerCase();
    if (CD.test(lower)) {
      const target = s.replace(/^\S+\s*/, '');
      cwd = cwd === null || !target || /^[~$-]/.test(target) ? null : path.resolve(cwd, target);
      if (cwd !== null && !isWithin(root, cwd)) cwd = null;
      continue;
    }
    const edits = shellEdits(s);
    if (edits.length) out.push({ edits });
    const [first = '', ...rest] = lower.split(/\s+/);
    const bare = [program(first), ...rest].join(' ');
    const check = CHECKS.some((p) => p.test(bare)) || own.some((c) => lower === c || lower.startsWith(`${c} `));
    const after = parts.slice(i + 1);
    const viewer = (j: number) => after[j] === '|' && VIEWERS.has(program(unwrap(after[j + 1] ?? '').toLowerCase().split(/\s+/)[0] ?? ''));
    const covering = after.flatMap((sep, j) => (j % 2 === 0 && sep !== '&&' && after[j + 1]?.trim() ? [j] : []));
    const masked = covering.some((j) => !viewer(j));
    if (check && cwd !== null && !masked && !NOT_RUN.test(lower)) out.push(covering.length ? { check: true, hidden: true } : { check: true });
  }
  return out;
}

// Without the project's folder, any absolute cd counts as leaving it.
const SOMEWHERE = path.resolve('/project');
export const isCheck = (command: string, extra: string[], root = SOMEWHERE): boolean => steps(command, extra, root).some((s) => 'check' in s && !s.hidden);

const CHECK_UNSEEN = 'checked-unseen';
// Code changed and no check ran after it; a check whose outcome was piped away still ran.
export const ranNoCheck = (c: EvidenceCheck | null): boolean => c?.verdict === 'warn' && c.id !== CHECK_UNSEEN;

const files = (n: number) =>`${n} file${n === 1 ? '' : 's'}`;

// Null when no code was changed, when the kit verified this change itself, or when a failed check already speaks for it.
// What a session's own tool calls show: the code it changed, when last, and the last check after that change.
export interface SessionScan { changed: Set<string>; sinceCheck: Set<string>; lastEditAt: string; checks: number; last: { command: string; ok: boolean; hidden: boolean; at: string } | null }

export function scanSession(events: SessionEvent[], o: { extra: string[]; root?: string }): SessionScan {
  const calls = new Map<string, { name: string; summary: string; paths: string[] }>();
  const scan: SessionScan = { changed: new Set(), sinceCheck: new Set(), lastEditAt: '', checks: 0, last: null };
  const edit = (paths: string[], at: string) => {
    for (const p of paths) { scan.changed.add(p); scan.sinceCheck.add(p); }
    scan.lastEditAt = at;
    scan.last = null;
  };
  for (const e of events) {
    if (e.kind !== 'tool') continue;
    const id = `${e.turn}:${e.toolId}`;
    if (e.phase === 'call') { calls.set(id, { name: e.name, summary: e.summary, paths: e.paths ?? [] }); continue; }
    // Claude's results carry no tool name; the call does.
    const name = e.name || calls.get(id)?.name || '';
    if (riskTier(name) === 'write' && !e.isError) {
      const paths = e.paths?.length ? e.paths : calls.get(id)?.paths ?? [];
      const code = paths.length ? paths.filter(isCode) : [`?${id}`];
      if (code.length) edit(code, e.at);
    } else if (SHELL_TOOLS.has(name)) {
      const command = calls.get(id)?.summary ?? e.summary;
      for (const step of steps(command, o.extra, o.root ?? SOMEWHERE)) {
        if ('edits' in step) { if (!e.isError) edit(step.edits.map((p) => (p === '?' ? `?${id}` : p)), e.at); continue; }
        scan.checks++;
        scan.sinceCheck = new Set();
        scan.last = { command: redactSecrets(command).text, ok: !e.isError, hidden: step.hidden === true, at: e.at };
      }
    }
  }
  return scan;
}

export function checkedAfterEdit(events: SessionEvent[], o: { extra: string[]; verification: VerificationRun | null; root?: string }): EvidenceCheck | null {
  const { changed, sinceCheck, lastEditAt, checks, last } = scanSession(events, o);
  if (!changed.size) return null;
  const v = o.verification;
  if (v?.evidence === 'fresh' && Date.parse(v.started) >= Date.parse(lastEditAt)) return null;
  if (last?.hidden) return { id: CHECK_UNSEEN, verdict: 'warn', reason: `A check ran after the last change, but its output was piped on, so whether it passed is not known: ${last.command}` };
  if (last) return last.ok ? { id: 'checked', verdict: 'pass', reason: `Existing checks passed after the last change: ${last.command}` } : null;
  return { id: 'checked', verdict: 'warn', reason: checks ? `${files(sinceCheck.size)} changed after the last check.` : `Changed ${files(changed.size)} and ran no test, build or lint.` };
}
