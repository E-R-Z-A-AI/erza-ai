import fs from 'node:fs';
import path from 'node:path';
import type { BlockedHook } from '../../../../contracts/api.ts';
import { redactSecrets } from '../../shared/redact.ts';

type Loose = Record<string, unknown>;
const record = (v: unknown): Loose => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Loose) : {});

const PROJECT_FILES = ['.claude/settings.json', '.claude/settings.local.json'];
const SHELL_PROGRAM = /(^|[\\/])(bash|sh|zsh|dash|wsl)(\.exe)?$/i;
const WINDOWS_PROGRAM = /\.(exe|cmd|bat|ps1)$/i;
const NO_GIT_BASH = 'It runs through Git Bash, and Windows isolation cannot start Git Bash.';

export const userSettingsFile = (claudeDir: string) => path.join(claudeDir, 'settings.json');

function readJson(file: string, limitChars: number): Loose | null {
  try {
    const stat = fs.statSync(file, { throwIfNoEntry: false });
    if (!stat?.isFile() || stat.size > limitChars) return null;
    return record(JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')));
  } catch { return null; }
}

const GIT_PROGRAM = /(^|[\\/])git(\.exe)?$/i;
const SHELL_ALIAS = /^alias\.[^=]+=!/;
const KIT_ALIAS = /^alias\.harness-hook=!sh\s/;
const HOOK_NAME = /^[\w-]+$/;
export const kitScript = (name: string) => path.join('.claude', 'hooks', `${name}.ps1`);

// The harness kit's launcher: git runs its alias through Git Bash, and the hook it names ships a PowerShell twin.
export function kitHook(hook: Loose): string | null {
  if (hook.type !== 'command' || typeof hook.command !== 'string' || !Array.isArray(hook.args) || !GIT_PROGRAM.test(hook.command.trim())) return null;
  const args = hook.args.map(String);
  const name = args[args.indexOf('harness-hook') + 1];
  return args.some((a) => KIT_ALIAS.test(a)) && args.includes('harness-hook') && name && HOOK_NAME.test(name) ? name : null;
}

// Claude Code runs a command hook through Git Bash unless it names PowerShell or runs a program directly (args); a git
// alias that starts with ! runs through Git Bash as well. root: a kit hook whose PowerShell twin is there runs inside.
export function whyBlocked(hook: Loose, root?: string, exists: (f: string) => boolean = fs.existsSync): string | null {
  if (hook.type !== 'command' || typeof hook.command !== 'string') return null;
  if (Array.isArray(hook.args)) {
    if (SHELL_PROGRAM.test(hook.command.trim())) return 'It starts a Unix shell, and Windows isolation cannot start Git Bash or WSL.';
    if (!GIT_PROGRAM.test(hook.command.trim()) || !hook.args.some((a) => SHELL_ALIAS.test(String(a)))) return null;
    const name = kitHook(hook);
    return name && root && exists(path.join(root, kitScript(name))) ? null : 'It runs a git alias through Git Bash, and Windows isolation cannot start Git Bash.';
  }
  return hook.shell === 'powershell' ? null : NO_GIT_BASH;
}

// The project's settings with each kit launcher hook started by PowerShell instead, for a session inside isolation; null
// when no hook needs it. Only the launcher is replaced: the script it runs, and every other setting, stay the project's.
export function isolatedProjectSettings(root: string, powershell: { program: string; windows: boolean }, limitChars: number, exists: (f: string) => boolean = fs.existsSync): Loose | null {
  const json = readJson(path.join(root, PROJECT_FILES[0]!), limitChars);
  if (!json) return null;
  let changed = false;
  for (const { hook } of commandHooks(json)) {
    const name = kitHook(hook);
    if (!name || !exists(path.join(root, kitScript(name)))) continue;
    hook.command = powershell.program;
    hook.args = ['-NoProfile', '-NonInteractive', ...(powershell.windows ? ['-ExecutionPolicy', 'Bypass'] : []), '-File', kitScript(name)];
    changed = true;
  }
  return changed ? json : null;
}

// The user's settings with each Git Bash hook ERZA can carry over exactly started by PowerShell, for a session inside
// isolation; null when none needs it. The person's file is never changed.
export function isolatedUserSettings(claudeDir: string, limitChars: number, exists: (f: string) => boolean = fs.existsSync): Loose | null {
  const json = readJson(userSettingsFile(claudeDir), limitChars);
  if (!json) return null;
  let changed = false;
  for (const { hook } of commandHooks(json)) {
    const after = whyBlocked(hook) === NO_GIT_BASH ? powershellVersion(hook.command as string, exists) : null;
    if (!after) continue;
    hook.command = after;
    hook.shell = 'powershell';
    changed = true;
  }
  return changed ? json : null;
}

// A program PowerShell can start for a bash-quoted path: itself when Windows runs it, else a sibling launcher that exists.
function windowsTarget(file: string, exists: (f: string) => boolean): string | null {
  if (WINDOWS_PROGRAM.test(file)) return file;
  return ['.exe', '.cmd', '.bat', '.ps1'].map((ext) => file + ext).find(exists) ?? null;
}

const unquote = (word: string) => word.replace(/^"(.*)"$/, '$1').replace(/\\\\/g, '\\');
const single = (text: string) => `'${text.replace(/'/g, "''")}'`;
const GUARDED = /^\[\s+(!\s+)?-f\s+("[^"]+")\s+\]\s+(\|\||&&)\s+("[^"]+")((?:\s+[\w.:=/-]+)*)\s*$/;
const PLAIN = /^("[^"]+"|[^\s"|&;<>()$`*?[\]{}!~\\']+)((?:\s+[\w.:=/-]+)*)\s*$/;

// Only the two shapes ERZA can carry over exactly: a program with plain arguments, optionally guarded by "does the file exist".
export function powershellVersion(command: string, exists: (f: string) => boolean = fs.existsSync): string | null {
  const guarded = GUARDED.exec(command.trim());
  if (guarded) {
    const [, negated, tested, op, run, args] = guarded;
    if ((negated ? '||' : '&&') !== op || unquote(tested!) !== unquote(run!)) return null;
    const target = windowsTarget(unquote(run!), exists);
    return target ? `if (Test-Path -LiteralPath ${single(target)}) { & ${single(target)}${args ?? ''}; exit $LASTEXITCODE }` : null;
  }
  const plain = PLAIN.exec(command.trim());
  if (!plain) return null;
  const target = windowsTarget(unquote(plain[1]!), exists);
  return target ? `& ${single(target)}${plain[2] ?? ''}; exit $LASTEXITCODE` : null;
}

function* commandHooks(json: Loose): Generator<{ ref: string; event: string; hook: Loose }> {
  for (const [event, groups] of Object.entries(record(json.hooks))) {
    if (!Array.isArray(groups)) continue;
    for (const [g, group] of groups.entries()) {
      const hooks = record(group).hooks;
      if (Array.isArray(hooks)) for (const [h, hook] of hooks.entries()) yield { ref: `${event}/${g}/${h}`, event, hook: record(hook) };
    }
  }
}

// The user's and the project's hooks that would fail inside isolation, commands shown with secrets hidden.
export function blockedHooks(claudeDir: string, root: string, limitChars: number, exists: (f: string) => boolean = fs.existsSync): BlockedHook[] {
  const files: { source: BlockedHook['source']; file: string }[] = [{ source: 'user', file: userSettingsFile(claudeDir) }, ...PROJECT_FILES.map((rel) => ({ source: 'project' as const, file: path.join(root, rel) }))];
  return files.flatMap(({ source, file }) => {
    const json = readJson(file, limitChars);
    if (!json) return [];
    return [...commandHooks(json)].flatMap(({ ref, event, hook }) => {
      const reason = whyBlocked(hook, source === 'project' ? root : undefined, exists);
      if (!reason) return [];
      // A user hook ERZA carries over exactly runs inside isolation through its PowerShell version (isolatedUserSettings).
      if (source === 'user' && reason === NO_GIT_BASH && powershellVersion(hook.command as string, exists)) return [];
      const command = [hook.command as string, ...(Array.isArray(hook.args) ? hook.args.map(String) : [])].join(' ');
      return [{ ref, event, command: redactSecrets(command).text, source, file, reason, powershell: source === 'user' && !Array.isArray(hook.args) ? powershellVersion(hook.command as string, exists) : null }];
    });
  });
}

// Rewrites one user-level hook to its PowerShell version; refuses anything ERZA cannot carry over exactly.
export function convertUserHook(claudeDir: string, ref: string, limitChars: number, exists: (f: string) => boolean = fs.existsSync): { before: string; after: string } {
  const file = userSettingsFile(claudeDir);
  const json = readJson(file, limitChars);
  const found = json ? [...commandHooks(json)].find((h) => h.ref === ref) : undefined;
  if (!json || !found || !whyBlocked(found.hook) || Array.isArray(found.hook.args)) throw new Error('That hook is no longer in your user-level settings, or it already runs inside isolation.');
  const before = found.hook.command as string;
  const after = powershellVersion(before, exists);
  if (!after) throw new Error('ERZA cannot write a PowerShell version of that hook; change it yourself.');
  found.hook.command = after;
  found.hook.shell = 'powershell';
  const temp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify(json, null, 2)}\n`);
  fs.renameSync(temp, file);
  return { before: redactSecrets(before).text, after: redactSecrets(after).text };
}
