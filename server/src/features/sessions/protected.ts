import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Config } from '../../shared/config.ts';
import { HOME_SPELLING } from './command-lexer.ts';
import { COMMAND_TOOLS, commandDanger, type Danger } from './danger.ts';
import { ownSurfaceFor } from './erza-surface.ts';
import { isKitCommand } from './kit-runner.ts';
import type { WrittenPaths } from './written-paths.ts';
import type { ApprovalDetail } from './providers/types.ts';

const HOME = new RegExp(`^(${HOME_SPELLING})(?=$|[\\\\/])`, 'i');
const glob = (pattern: string) => new RegExp(`^${pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`, process.platform === 'win32' ? 'i' : '');
const same = (p: string) => (process.platform === 'win32' ? p.toLowerCase() : p);

const inside = (p: string, dir: string) => p === dir || p.startsWith(dir.endsWith(path.sep) ? dir : dir + path.sep);

// The deepest part that exists is resolved, so a junction, link or short 8.3 name leads to the place it reaches.
function real(p: string): string {
  const rest: string[] = [];
  for (let at = p; ; at = path.dirname(at)) {
    try { return path.join(fs.realpathSync.native(at), ...rest); } catch { /* not there yet: try its parent */ }
    if (path.dirname(at) === at) return p;
    rest.unshift(path.basename(at));
  }
}

// One spelling per place: Windows drops a stream name (.env::$DATA) and trailing dots and spaces, and reads \\?\C:\ and
// \\localhost\C$\ as C:\.
function canonical(target: string, root: string): string {
  const local = new RegExp(`^\\\\\\\\(localhost|127\\.0\\.0\\.1|${os.hostname().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})\\\\([a-z])\\$(?=\\\\|$)`, 'i');
  const spelled = target.replace(HOME, os.homedir()).replace(/^\\\\[?.]\\(?!unc\\)/i, '').replace(local, '$2:');
  const parts = path.resolve(root, spelled).split(path.sep);
  const tidy = parts.map((part, i) => (i === 0 ? part : part.replace(/:.*$/, '').replace(/[. ]+$/, '') || part));
  return same(real(tidy.join(path.sep)));
}

// Strictly inside the project and outside its .git, after links are followed: where a recursive delete may be allowed ahead of time.
export function deepInside(target: string, root: string): boolean {
  const own = canonical('.', root);
  const full = canonical(target, root);
  return full !== own && inside(full, own) && !path.relative(own, full).split(path.sep).includes('.git');
}

// A link or junction at or under the target, or more entries than limit allows to read: PowerShell 5.1 deletes through it.
export function throughLink(target: string, root: string, limit: number): boolean {
  const from = path.resolve(root);
  const full = path.resolve(root, target.replace(HOME, os.homedir()));
  const rel = path.relative(from, full);
  if (rel.startsWith('..') || path.isAbsolute(rel)) return true;
  const steps = rel.split(path.sep).filter(Boolean).map((_, i, all) => path.join(from, ...all.slice(0, i + 1)));
  try {
    for (const step of steps) if (fs.lstatSync(step).isSymbolicLink()) return true;
    if (!fs.lstatSync(full).isDirectory()) return false;
    const queue = [full];
    for (let seen = 0, dir = queue.pop(); dir !== undefined; dir = queue.pop()) {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (++seen > limit || entry.isSymbolicLink()) return true;
        if (entry.isDirectory()) queue.push(path.join(dir, entry.name));
      }
    }
    return false;
  } catch (e) { return (e as NodeJS.ErrnoException).code !== 'ENOENT'; }
}

// The repository a linked worktree shares: its .git is a file naming a folder whose commondir leads to the real .git.
function sharedGit(root: string): { common: string; own: string } | null {
  try {
    const pointer = /^gitdir:\s*(.+)$/m.exec(fs.readFileSync(path.join(root, '.git'), 'utf8'))?.[1].trim();
    if (!pointer) return null;
    const own = path.resolve(root, pointer);
    return { own, common: path.resolve(own, fs.readFileSync(path.join(own, 'commondir'), 'utf8').trim()) };
  } catch { return null; }
}

// A .git entry also covers the same place in the shared repository, where a worktree's hooks and config really live.
function covering(entry: string, root: string): string[] {
  const own = canonical(entry, root);
  const rel = /^\.git[\\/](.+)$/.exec(entry)?.[1];
  const shared = rel ? sharedGit(root) : null;
  if (!rel || !shared) return [own];
  return [own, canonical(path.join(shared.common, rel), root), ...(rel === 'config' ? [canonical(path.join(shared.own, 'config.worktree'), root)] : [])];
}

// An entry without a slash names files anywhere (* matches any run of characters) unless a !name entry leaves that name out;
// any other entry covers that path and all under it, except the session's own working folder when the entry holds it
// (a separate copy lives in the data folder).
export function isProtected(target: string, root: string, entries: string[]): boolean {
  const full = canonical(target, root);
  const own = canonical('.', root);
  const name = path.basename(full);
  const exempt = entries.filter((e) => e.startsWith('!')).some((e) => glob(e.slice(1)).test(name));
  return entries.some((entry) => {
    if (entry.startsWith('!')) return false;
    if (!/[\\/]/.test(entry)) return !exempt && glob(entry).test(name);
    return covering(entry, root).some((covered) => inside(full, covered) && !(inside(own, covered) && inside(full, own)));
  });
}

// strict: nobody can answer a question (an unattended run, a bypassed mode); maxChars: how much of a command is read;
// gate: an unattended run, which runs only what ACC_EXECUTOR_ALLOWLIST names, with the files it wrote so far.
// gate.extra: the project's own additions to the unattended allowlist.
export interface ScreenOptions { maxChars?: number; strict?: boolean; runUnreadable?: boolean; gate?: { written: WrittenPaths; cwd?: string; extra?: string[] } }

// A command is read for danger, from a command tool or any tool whose runtime names the command it runs; the paths a
// runtime says a tool writes are checked against the protected places; a read of the data folder (token, keys) is refused.
const absolute = (t: string) => (process.platform === 'win32' ? /^[a-z]:[\\/]/i.test(t) : t.startsWith('/'));

export function screenRequest(tool: string, summary: string, detail: ApprovalDetail | undefined, root: string, config: Config, { maxChars = config.dangerCheckMaxChars, strict = false, runUnreadable = false, gate }: ScreenOptions = {}): Danger | null {
  const protects = (target: string) => isProtected(target, root, config.protectedPaths);
  const cwd = detail?.cwd ?? gate?.cwd;
  // A relative target is read from the project folder, so only a command known to run there may name one.
  const placed = (t: string) => absolute(t) || (cwd !== undefined && canonical('.', cwd) === canonical('.', root));
  const command = detail?.command ?? (COMMAND_TOOLS.has(tool) && !detail?.opaque ? summary : undefined);
  let flagged: Danger | null = null;
  if (command !== undefined) {
    const found = commandDanger(command, { maxChars, parseChars: config.dangerCheckParseChars, dataChars: config.dangerCheckDataChars, protects, strict, runUnreadable: runUnreadable && !gate, kit: isKitCommand(command, root), posix: tool === 'Bash', powershell: tool === 'PowerShell', inside: (t, follows) => placed(t) && deepInside(t, root) && !protects(t) && !(follows && throughLink(t, root, config.dangerSoftWalkEntries)), own: ownSurfaceFor(config, root), allow: gate && { entries: [...config.executorAllowlist, ...(gate.extra ?? [])], scripts: config.executorAllowedScripts, denyFlags: config.executorDenyFlags, installs: config.executorAllowInstalls, cwd: gate.cwd ?? root, written: gate.written } });
    if (found?.refuse) return found;
    flagged = found;
  }
  if (detail?.reads?.some((target) => isProtected(target, root, [config.dataDir]))) return { reason: "reads ERZA's own data folder", refuse: true };
  if (!detail?.paths?.some(protects)) return flagged;
  return flagged ? { reason: `${flagged.reason}, writes to a protected place`, refuse: false } : { reason: 'writes to a protected place', refuse: false };
}
