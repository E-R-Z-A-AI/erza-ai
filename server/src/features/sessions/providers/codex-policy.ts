import fs from 'node:fs';
import path from 'node:path';
import type { OwnPlaces } from '../erza-surface.ts';
import { DISK, ENCODED_SPELLINGS, LAUNCHERS, NESTED_SHELLS, POWER, PRIVILEGE, PS_SHELLS, SCHEDULER_CMDLETS, SERVICE_CMDLETS, WMIC_POWER } from '../floor-commands.ts';
import type { TurnContext } from './types.ts';

type Token = string | string[];
export interface PolicyRule { pattern: Token[]; reason: string }
export interface CodexPolicyOptions { home: string; places: OwnPlaces; workspaceNetwork: boolean; pathLimit: number }

export const POLICY_FILE = path.join('rules', 'erza.rules');
const FULL_ACCESS = 'danger-full-access';
export const SANDBOXED_MODE = 'sandboxed';

// Codex matches rule tokens exactly and case-sensitively, so each word is offered in the spellings a shell accepts.
const CMDLETS = ['Register-ScheduledTask', 'Set-ScheduledTask', 'New-ScheduledTask', 'Stop-Service', 'Restart-Service', 'Remove-Service', 'New-Service', 'Set-Service', 'Start-Process', 'Remove-Item', 'Get-ChildItem', 'Get-Content', 'Get-Item', 'New-ItemProperty', 'Set-ItemProperty', 'Copy-Item', 'Move-Item', 'Select-String'];
const canonical = new Map(CMDLETS.map((n) => [n.toLowerCase(), n]));
const titled = (w: string) => w.split('-').map((p) => p.charAt(0).toUpperCase() + p.slice(1)).join('-');
const cased = (w: string) => [...new Set([w, w.toLowerCase(), titled(w.toLowerCase()), w.toUpperCase(), canonical.get(w.toLowerCase()) ?? w])];
const program = (name: string) => cased(name).flatMap((n) => [n, `${n}.exe`]);
const programs = (names: Iterable<string>) => [...names].flatMap(program);
const rule = (reason: string, ...pattern: Token[]): PolicyRule => ({ reason, pattern });

const DRIVES = Array.from({ length: 26 }, (_, i) => String.fromCharCode(65 + i)).flatMap((d) => [d, d.toLowerCase()]).flatMap((d) => [`${d}:\\`, `${d}:/`, `${d}:`, `${d}:\\*`, `${d}:/*`]);
const ROOTS = ['/', '/*', '~', '~/', '$HOME', '$env:USERPROFILE', '%USERPROFILE%', '%SystemDrive%\\', '$env:SystemDrive\\', ...DRIVES];
const DELETERS = ['rm', 'del', 'erase', 'rd', 'rmdir', 'Remove-Item', 'ri', 'rimraf'].flatMap(cased);
const RECURSIVE = ['-r', '-R', '-rf', '-fr', '-Rf', '-fR', '--recursive', '-Recurse', '-recurse', '/s', '/S'];
const QUIET = ['/q', '/Q', '-Force', '-force', '-f', '-Confirm:$false'];

const GIT: [string, string[]][] = [
  ['pushes to a remote', ['push']],
  ['discards uncommitted work', ['reset', '--hard']], ['discards uncommitted work', ['reset', '--merge']],
  ['deletes untracked files', ['clean']], ['deletes a branch that may not be merged', ['branch', '-D']],
  ['throws away stashed work', ['stash', 'drop']], ['throws away stashed work', ['stash', 'clear']],
  ['rewrites history', ['filter-repo']], ['rewrites history', ['filter-branch']], ['moves a ref directly', ['update-ref']],
  ['changes where git sends your code', ['remote', 'add']], ['changes where git sends your code', ['remote', 'set-url']],
  ['discards git history or worktrees', ['reflog', 'expire']], ['discards git history or worktrees', ['reflog', 'delete']],
  ['discards git history or worktrees', ['worktree', 'remove']], ['discards git history or worktrees', ['worktree', 'prune']],
];

const ENCODED = [...ENCODED_SPELLINGS.flatMap(cased), '-EncodedCommand', '-Enc', '-En', '-E'];
const READERS = ['cat', 'type', 'Get-Content', 'gc', 'more', 'head', 'tail', 'cp', 'copy', 'Copy-Item', 'cpi', 'mv', 'move', 'Move-Item', 'ls', 'dir', 'Get-ChildItem', 'gci', 'tree', 'rg', 'grep', 'findstr', 'Select-String', 'sls', 'sed', 'awk', 'base64', 'certutil', 'xxd', 'od'];
const PATH_FLAGS = ['-Path', '-path', '-LiteralPath', '-literalpath'];
const ENV_LISTERS = ['Get-ChildItem', 'gci', 'ls', 'dir', 'Get-Item', 'gi'];

// ERZA's data folder and its key vault, spelled as a shell takes a path.
function surfacePaths({ dataDir }: OwnPlaces, entries: string[]): string[] {
  const spelled = (p: string) => [p, p.replace(/\\/g, '/'), p.replace(/\//g, '\\')].flatMap((s) => [s, `${s.replace(/[\\/]+$/, '')}/`, `${s.replace(/[\\/]+$/, '')}\\`]);
  return [...new Set([dataDir, path.join(dataDir, 'api-provider-keys.json'), path.join(dataDir, 'token'), ...entries.map((e) => path.join(dataDir, e))].flatMap(spelled))];
}

const runKey = (hive: string, key: string, sep: string) => `${hive}${sep}\\${['Software', 'Microsoft', 'Windows', 'CurrentVersion', key].join('\\')}`;
const RUN_KEYS = ['HKCU', 'HKLM', 'HKEY_CURRENT_USER', 'HKEY_LOCAL_MACHINE'].flatMap((h) => ['Run', 'RunOnce'].flatMap((k) => [runKey(h, k, ':'), `Registry::${runKey(h, k, '')}`, runKey(h, k, ':').replace('Software', 'SOFTWARE')]));
const REG_WRITERS = ['New-ItemProperty', 'Set-ItemProperty', 'nip', 'sp'].flatMap(cased);

// What sits in the data folder now, one and two levels down, so each name can be matched as the exact word a command is given.
export function dataEntries(dataDir: string, limit: number): string[] {
  const out: string[] = [];
  const list = (dir: string) => { try { return fs.readdirSync(dir, { withFileTypes: true }); } catch { return []; } };
  for (const top of list(dataDir)) {
    out.push(top.name);
    if (top.isDirectory()) for (const inner of list(path.join(dataDir, top.name))) out.push(path.join(top.name, inner.name));
    if (out.length >= limit) break;
  }
  return out.slice(0, limit);
}

export function policyRules(places: OwnPlaces, entries: string[] = []): PolicyRule[] {
  const own = surfacePaths(places, entries);
  return [
    ...[...LAUNCHERS].map((n) => rule('starts a system program that runs or fetches code', program(n))),
    ...[...PRIVILEGE].map((n) => rule('runs with administrator rights', program(n))),
    ...[...DISK, 'mkfs'].map((n) => rule('formats or overwrites a disk', program(n))),
    ...[...POWER].map((n) => rule('shuts down or restarts the computer', program(n))),
    rule('shuts down or restarts the computer', program('systemctl'), ['poweroff', 'reboot', 'halt', 'kexec', 'suspend', 'hibernate'].flatMap(cased)),
    // Prefix rules cannot skip a where clause, so only the plain form is matched here; ERZA's own floor reads the rest.
    rule('shuts down or restarts the computer', program('wmic'), cased('os'), cased('call'), [...WMIC_POWER].flatMap(cased).concat('Win32Shutdown', 'Win32ShutdownTracker')),
    rule('removes every scheduled job (crontab -r)', program('crontab'), ['-r', '-R', '-ri', '-ir']),
    ...[...NESTED_SHELLS].map((n) => rule('starts a shell outside the sandbox', program(n))),
    rule('starts a program that can run elevated', programs(['start-process', 'saps'])),
    rule('adds a task that runs later', programs(SCHEDULER_CMDLETS)),
    rule('adds a task that runs later', program('schtasks'), [...cased('/create'), ...cased('/change')]),
    rule('adds or removes a service', programs([...SERVICE_CMDLETS, 'new-service', 'set-service'])),
    rule('adds or removes a service', program('sc'), ['create', 'config', 'delete', 'stop', 'failure'].flatMap(cased)),
    rule('stops a service', program('net'), cased('stop')),
    rule('writes the registry', program('reg'), ['add', 'import', 'delete'].flatMap(cased)),
    ...PS_SHELLS.flatMap((shell) => [
      rule('runs an encoded command that cannot be read', program(shell), ENCODED),
      rule('runs an encoded command that cannot be read', program(shell), ['-NoProfile', '-NonInteractive', '-NoLogo', '-noprofile', '-nologo'], ENCODED),
    ]),
    ...GIT.map(([reason, rest]) => rule(reason, program('git'), ...rest)),
    rule('deletes the whole disk or your home folder', DELETERS, RECURSIVE, ROOTS),
    rule('deletes the whole disk or your home folder', DELETERS, QUIET, RECURSIVE, ROOTS),
    rule('deletes the whole disk or your home folder', DELETERS, RECURSIVE, QUIET, ROOTS),
    rule('writes a startup entry in the registry', REG_WRITERS, RUN_KEYS),
    rule('writes a startup entry in the registry', REG_WRITERS, PATH_FLAGS, RUN_KEYS),
    rule("reads ERZA's environment", program('printenv')),
    rule("reads ERZA's environment", program('env')),
    rule("reads ERZA's environment", ENV_LISTERS.flatMap(cased), ['env:', 'Env:', 'ENV:']),
    rule("reaches ERZA's data folder or key vault", READERS.flatMap(program), own),
    rule("reaches ERZA's data folder or key vault", READERS.flatMap(program), PATH_FLAGS, own),
  ];
}

export function codexRules(places: OwnPlaces, entries: string[] = []): string {
  const lines = policyRules(places, entries).map((r) => `prefix_rule(pattern=${JSON.stringify(r.pattern)}, decision="forbidden", justification=${JSON.stringify(`ERZA never runs this: ${r.reason}`)})`);
  return `${lines.join('\n')}\n`;
}

export function writeCodexPolicy(home: string, places: OwnPlaces, pathLimit: number): string {
  const file = path.join(home, POLICY_FILE);
  const text = codexRules(places, dataEntries(places.dataDir, pathLimit));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const part = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(part, text);
  fs.renameSync(part, file);
  if (fs.readFileSync(file, 'utf8') !== text) throw new Error('the rule file reads back differently from what was written');
  return file;
}

// The one place that decides whether Codex may run with no sandbox: only while ERZA's own rule file is in force.
export function codexFullAccessAllowed(policy: CodexPolicyOptions, home: string): { allowed: boolean; reason: string } {
  try {
    writeCodexPolicy(home, policy.places, policy.pathLimit);
    return { allowed: true, reason: '' };
  } catch (e) {
    return { allowed: false, reason: `ERZA's Codex command rules could not be written to ${path.join(home, POLICY_FILE)} (${e instanceof Error ? e.message : String(e)}).` };
  }
}

// Codex reads rule files only from its own home and the project, so the rules go into an ERZA-owned CODEX_HOME;
// a home the run already has (a profile's) gets them too.
export function governCodexTurn(ctx: TurnContext, policy: CodexPolicyOptions): TurnContext {
  const full = ctx.mode === FULL_ACCESS;
  const home = ctx.launch?.home ?? (full ? policy.home : undefined);
  if (!home) return ctx;
  const verdict = codexFullAccessAllowed(policy, home);
  if (!verdict.allowed) {
    if (full) throw new Error(`${ctx.mode === SANDBOXED_MODE ? 'The sandboxed mode' : 'Full access'} was not started: ${verdict.reason}`);
    ctx.emit({ kind: 'log', text: `Codex runs without ERZA's command rules: ${verdict.reason}` });
    return ctx;
  }
  return { ...ctx, launch: { ...ctx.launch, home } };
}

// ACC_* settings stay out of what a command sees; a workspace sandbox keeps its network off unless allowed.
export function codexGuardConfig(mode: string, policy: Pick<CodexPolicyOptions, 'workspaceNetwork'>): Record<string, unknown> {
  return {
    shell_environment_policy: { exclude: ['ACC_*'] },
    ...(mode === 'workspace-write' ? { sandbox_workspace_write: { network_access: policy.workspaceNetwork } } : {}),
  };
}
