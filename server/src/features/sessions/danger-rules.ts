import { redactSecrets } from '../../shared/redact.ts';
import { cmdName, HOME_SPELLING } from './command-lexer.ts';
import { codeFlag, DOWNLOAD, git, gitConfigSets, isCodeRunner, PIPE_SHELLS, readsStdin, shellLine, upstream, type Segment } from './command-segments.ts';
import type { DangerCheck } from './danger.ts';
import { GIT_RULES } from './danger-git.ts';
import { PERSISTENCE_RULES } from './danger-persistence.ts';
import { INLINE_RULES } from './danger-inline.ts';
import { DISK, isEncodedFlag, POWER, PRIVILEGE, SERVICE_CMDLETS, WMIC_POWER } from './floor-commands.ts';

// refuse: on the never-allowed floor, refused with no approval offered.
// soft: a kind that may be allowed ahead of time, see danger-soft.ts: 'kit' only for the project's own kit runner, 'body' only when the script it runs was written in the command and reads clean,
// 'inside' only when every target is a plain path inside the project, 'any' always.
export interface Rule { reason: string; refuse?: true; opaque?: true; soft?: 'kit' | 'body' | 'inside' | 'any'; segment?: (s: Segment, all: Segment[], check: DangerCheck) => boolean; whole?: (text: string, check: DangerCheck) => boolean }

export const DELETE = new Set(['rm', 'del', 'erase', 'rd', 'rmdir', 'ri', 'remove-item', 'unlink', 'shred', 'rimraf']);
export const CMD_DELETE = new Set(['del', 'erase', 'rd', 'rmdir']);
const FIND_EXEC = new Set(['-exec', '-execdir', '-ok', '-okdir']);
const START = new Set(['start-process', 'saps', 'start']);
const PUBLISHERS = new Set(['npm', 'pnpm', 'yarn', 'bun']);
const CONTAINERS = new Set(['docker', 'podman']);
const SYSTEMCTL_POWER = new Set(['poweroff', 'reboot', 'halt', 'kexec', 'suspend', 'hibernate']);
const ERZA_LIFECYCLE = new Set(['stop', 'update', 'restart']);
const erzaCli = (s: Segment) => s.cmd === 'erza' || (PUBLISHERS.has(s.cmd) && s.args.includes('erza')) || (s.cmd === 'node' && s.args.some((a) => /(^|[\\/])cli[\\/]main\.ts$/.test(a)));
const SENDERS = new Set(['scp', 'sftp', 'rsync', 'rclone', 'ftp', 'nc', 'ncat', 'socat', 'curl', 'wget', 'iwr', 'irm', 'invoke-webrequest', 'invoke-restmethod']);
export const SCRIPT_RUNNERS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'fish', 'pwsh', 'powershell', 'cmd', 'python', 'python3', 'py', 'node', 'deno', 'bun', 'ruby', 'perl', 'php', 'source', '.']);
const SQL_CLIENTS = new Set(['psql', 'mysql', 'mariadb', 'sqlite3', 'sqlcmd', 'invoke-sqlcmd', 'duckdb', 'clickhouse-client', 'cqlsh']);

// rimraf deletes recursively without being asked; cmd's switches may run together, as in /s/q.
const recursiveFlag = (s: Segment, a: string) => /^-[fiIvdrR]*[rR][fiIvdrR]*$/.test(a) || /^--r(e(c(u(r(s(i(ve?)?)?)?)?)?)?)?$/i.test(a)
  || /^-r(e(c(u(r(se?)?)?)?)?)?(:.*)?$/i.test(a) || (CMD_DELETE.has(s.cmd) && /^(\/[a-z])*\/s(\/[a-z])*$/i.test(a));
export const recursive = (s: Segment) => s.cmd === 'rimraf' || s.args.some((a) => recursiveFlag(s, a));
const DRIVE = String.raw`[a-z]:|/[a-z](?=/)|/mnt/[a-z]|\$env:SYSTEMDRIVE|\$\{env:SYSTEMDRIVE\}|%SYSTEMDRIVE%|\$env:HOMEDRIVE|\$\{env:HOMEDRIVE\}|%HOMEDRIVE%`;
// The filesystem root, a drive root or the home folder, in POSIX, PowerShell and cmd spellings.
const GLOB = String.raw`(?:\*(?:\.\*)?|\.\*)?`;
const ROOT = new RegExp(String.raw`^(/${GLOB}|\\${GLOB}|(?:${HOME_SPELLING}|${DRIVE})[\\/]?${GLOB}|--no-preserve-root)$`, 'i');
// Repeated slashes, and . and .. steps, name the same place as one slash: //, /., C:/./.
const rootArg = (a: string) => ROOT.test(a.replace(/^-(literal)?path:/i, '').replace(/([\\/])[\\/]+/g, '$1').replace(/([\\/])(\.{1,2}([\\/]|$))+/g, '$1'));
const FIND_FILTER = /^-(i?name|i?path|i?wholename|i?regex|type|[acm]time|[acm]min|newerw*|size|empty|user|group|perm)$/;
// find over the whole disk or home folder with nothing narrowing it, deleting what it finds.
const wipesTree = (s: Segment) => s.cmd === 'find' && s.args.some(rootArg) && !s.args.some((a) => FIND_FILTER.test(a))
  && (s.args.includes('-delete') || s.args.some((a, i) => FIND_EXEC.has(a) && DELETE.has(cmdName(s.args[i + 1] ?? ''))));
const DEVICE = /^\/dev\/(sd|hd|vd|xvd|nvme|mmcblk|disk|rdisk)/;
const wholeTree = (a: string) => ['.', './', ':/', '*', ':/*'].includes(a);
const worldWritable = (a: string) => /^0?[0-7]{2}[2367]$/.test(a) || /^[ugoa]*[ao][ugoa]*[+=][rwxXst]*w/.test(a);
// Inline code that reaches a shell, deletes, or evaluates text it builds: what it runs cannot be read off the command.
export const OPAQUE_CODE = /\b(os\.system|subprocess|popen|spawn(Sync)?|exec(Sync|File|vp?|l)?|child_process|system|shell_exec|passthru|rmtree|remove(dirs|Sync)?|unlink(Sync)?|rm(dir)?(Sync)?|rmdirSync|eval|Function|b64decode|atob|Buffer\.from)\s*\(/;
// Backticks run a shell command in these; in JavaScript they only quote.
const opaqueCode = (cmd: string, code: string) => OPAQUE_CODE.test(code) || (/^(perl|ruby|php)/.test(cmd) && code.includes('`'));
const FUNCTION = /(?<![\w:.])([\w:.]+)\s*\(\)\s*\{([^}]*)\}/g;
const escaped = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const forkBomb = (t: string) => /%0\s*\|\s*%0/.test(t) || [...t.matchAll(FUNCTION)].some(([, name, body]) => new RegExp(`(^|[^\\w:.])${escaped(name)}\\s*\\|\\s*${escaped(name)}\\s*&`).test(body));
// A header with a value of its own; Bearer $TOKEN names a variable instead.
const AUTH_HEADER = /\bauthorization\s*:\s*(?:(?:bearer|basic|token)\s+)?(?!(?:bearer|basic|token)\b)(?![$%])[^\s"']{6,}/i;
// Configuration git runs as a program; an editor stays out, as `-c core.editor=true` is common.
const COMMAND_KEY = /^(core\.(sshcommand|pager|fsmonitor|hookspath|gitproxy|askpass)|diff\.external|uploadpack\.packobjectshook|credential\..*helper|gpg\.(.*\.)?program|filter\..*\.(clean|smudge|process)|diff\..*\.(textconv|command)|merge\..*\.driver|pager\..*|(diff|merge)tool\..*\.cmd)$/i;
const isDownload = (s: Segment) => DOWNLOAD.has(s.cmd) || s.words.some((w) => /downloadstring|downloadfile|net\.webclient/i.test(w));
const base = (p: string) => p.split(/[\\/]/).pop()!.toLowerCase();
// Once per check, not once per segment: a long pipeline would otherwise be read over again for each of its parts.
const savedNames = new WeakMap<Segment[], Set<string> | null>();
function saved(all: Segment[]): Set<string> | null {
  if (!savedNames.has(all)) {
    const downloads = all.filter(isDownload);
    savedNames.set(all, downloads.length ? new Set(downloads.flatMap((d) => d.writes).map(base)) : null);
  }
  return savedNames.get(all)!;
}

const commandConfig = (pair: string) => {
  const at = pair.indexOf('=');
  const key = at < 0 ? pair : pair.slice(0, at);
  return COMMAND_KEY.test(key) || (/^alias\./i.test(key) && at >= 0 && pair.slice(at + 1).trimStart().startsWith('!'));
};
const gitRunsConfig = (s: Segment) => gitConfigSets(s).some(commandConfig);
const credentialFlag = (args: string[]) => args.some((a, i) => {
  const m = /^--?(token|password|passwd|pass|api[-_]?key|secret|auth[-_]?token|access[-_]?token|client[-_]?secret)(=(.*))?$/i.exec(a);
  if (!m) return false;
  const value = m[2] !== undefined ? m[3] : args[i + 1];
  // A variable is named, not carried: its value never appears in the command.
  return !!value && !value.startsWith('-') && !/^\$|^%\w+%$/.test(value);
});
const bulkProcesses = (s: Segment) => s.args.length === 0 || s.args.some((a) => a.includes('*'));
// What a database client is given to run: its arguments, what is piped into it, and heredocs it reads.
const sqlText = (s: Segment) => ([s.cmd, ...s.args].some((w) => SQL_CLIENTS.has(cmdName(w)))
  ? [...s.args, ...upstream(s).slice(1).flatMap((u) => u.words), ...upstream(s).flatMap((u) => u.stdin)].join(' ').toLowerCase() : '');
// Options whose value is a program, makefile text or configuration naming one, run by an otherwise ordinary command.
const SCRIPT_SHELL = /^--script-shell(=|$)/;
const OPTION_RUNS: Record<string, RegExp> = { go: /^--?(exec|toolexec|vettool)(=|$)/, cargo: /^--config(=|$)/, make: /^(--eval|-E)(=|$)|^\.?SHELL(FLAGS)?=/, npm: SCRIPT_SHELL, pnpm: SCRIPT_SHELL, yarn: SCRIPT_SHELL };
const optionRuns = (s: Segment) => Object.hasOwn(OPTION_RUNS, s.cmd) && s.args.some((a) => OPTION_RUNS[s.cmd].test(a));
// A command named by a variable, ${IFS}, ANSI-C quoting, a brace list or PowerShell's & (...) is only known once the shell expands it;
// a PowerShell variable alone, piped on, assigned to or compared, as in if ($x -ne 0), runs nothing.
const PS_OPERATOR = /^(-[ci]?(eq|ne|gt|ge|lt|le|like|notlike|match|notmatch|contains|notcontains|in|notin|is|isnot|as|and|or|xor|not|replace|split|join|f)|in|[-+*/%]?=|\+\+|--)$/i;
const builtName = (s: Segment) => !/^\$[\w:]+=/.test(s.raw) && !PS_OPERATOR.test(s.args[0] ?? '')
  && (/^[$%]/.test(s.raw) ? s.args.length > 0 : /[$%]/.test(s.raw.slice(1)));
const ASSIGNS = /^\s*\$[\w:]+\s*[-+*/%]?=(?!=)/;
// PowerShell reads a lone quoted string ("== $x", "----") or a [type] expression ([void]$sb.Append(...)) as a value, not a command to run.
// Text another shell, a substitution or a wrapper carried keeps its own rules.
const psValue = (s: Segment, check: DangerCheck) => !!check.powershell && !s.nested && !s.via && !s.afterSub && ((s.string && s.args.length === 0) || s.raw.startsWith('['));
// What an expression leaves where a command name would stand: dashes, a number or a PowerShell operator, unless a substitution's result comes right before it.
const dashWord = (s: Segment) => !s.afterSub && (/^-+$/.test(s.cmd) || /^-\d+(\.\d+)?$/.test(s.cmd) || PS_OPERATOR.test(s.cmd));
const builtLine = (line: string) => /^\s*[$%]/.test(line) && !ASSIGNS.test(line);
const BUILT_TEXT = /(?:^|[;&|\n(])\s*\{[^{}\s]*,[^{}\s]*\}|(?:^|[;|{\n])\s*&\s*[($]/;
// Programs and libraries a program starts or loads because a variable names them; a pager of cat or less stays out.
const COMMAND_VAR = /^(?:GIT_SSH(?:_COMMAND)?|GIT_EXTERNAL_DIFF|GIT_PAGER|PAGER|GIT_ASKPASS|SSH_ASKPASS|GIT_PROXY_COMMAND|GIT_CONFIG_PARAMETERS|GIT_CONFIG_VALUE_\d+|LD_PRELOAD|LD_AUDIT|DYLD_INSERT_LIBRARIES|BASH_ENV|PROMPT_COMMAND)=(.*)$/;
const commandVar = (s: Segment) => [...s.assigns, ...(s.cmd === 'env' ? s.args : [])].some((a) => { const m = COMMAND_VAR.exec(a); return !!m && !['', 'cat', 'less', 'more'].includes(m[1]); });
const containerForce = (s: Segment) => CONTAINERS.has(s.cmd) && s.args.some((a) => a === '--force' || /^-[a-zA-Z]*f[a-zA-Z]*$/.test(a));
// docker rm and docker container rm, and nothing else on the line: images, prune and volumes (-v) stay a question every time.
const withVolumes = (s: Segment) => CONTAINERS.has(s.cmd) && s.args.some((a) => /^--volumes(=|$)/.test(a) || /^-[a-zA-Z]*v[a-zA-Z]*$/.test(a));
const rmContainer = (s: Segment) => s.args[0] === 'rm' || (s.args[0] === 'container' && s.args[1] === 'rm');
const removesContainer = (s: Segment) => rmContainer(s) && !withVolumes(s) && !s.args.some((a) => a === 'rmi' || a === 'prune');
const runsCode = (s: Segment) => PIPE_SHELLS.has(s.cmd) || isCodeRunner(s.cmd) || s.cmd === 'source' || s.cmd === '.';

export const RULES: Rule[] = [
  ...GIT_RULES,
  ...PERSISTENCE_RULES,
  ...INLINE_RULES,
  { reason: 'deletes the whole disk or your home folder', refuse: true, segment: (s) => (DELETE.has(s.cmd) && s.args.some((a) => rootArg(a) && (recursive(s) || a.includes('*')))) || wipesTree(s) },
  { reason: 'fork bomb', refuse: true, whole: forkBomb },
  { reason: 'formats or overwrites a system disk', refuse: true, segment: (s) => (s.cmd.startsWith('mkfs') && s.args.some((a) => DEVICE.test(a))) || (s.cmd === 'dd' && s.args.some((a) => a.startsWith('of=') && DEVICE.test(a.slice(3))))
    || ((s.cmd === 'format' || s.cmd === 'format-volume') && s.args.some((a) => /^(c:?|c:\\|%systemdrive%)$/i.test(a))) },
  { reason: 'pipes a download straight into a shell', refuse: true, segment: (s) => PIPE_SHELLS.has(s.cmd) && upstream(s).slice(1).some(isDownload) },
  { reason: 'shuts down or restarts the computer', refuse: true, segment: (s) => POWER.has(s.cmd) || ((s.cmd === 'init' || s.cmd === 'telinit') && /^[06]$/.test(s.args[0] ?? '')) || (s.cmd === 'systemctl' && s.args.some((a) => SYSTEMCTL_POWER.has(a.toLowerCase()))) || (s.cmd === 'wmic' && s.args.some((a) => WMIC_POWER.has(a.toLowerCase()))) },
  { reason: 'removes every scheduled job (crontab -r)', refuse: true, segment: (s) => s.cmd === 'crontab' && s.args.some((a) => /^-[a-z]*r[a-z]*$/i.test(a)) },
  { reason: 'runs text piped into it as a command', opaque: true, segment: (s) => (PIPE_SHELLS.has(s.cmd) || isCodeRunner(s.cmd)) && !!s.pipedFrom && readsStdin(s) },
  { reason: 'recursive delete', soft: 'inside', segment: (s) => DELETE.has(s.cmd) && (recursive(s) || (!!s.pipedFrom && recursive(s.pipedFrom))) },
  { reason: 'deletes every file it finds', segment: (s) => (s.cmd === 'find' && (s.args.includes('-delete') || s.args.some((a, i) => FIND_EXEC.has(a) && DELETE.has(cmdName(s.args[i + 1] ?? '')))))
    || ((s.via === 'xargs' || s.via === 'find' || s.via === 'forfiles') && DELETE.has(s.cmd)) },
  { reason: 'deletes files missing from the source', segment: (s) => s.cmd === 'robocopy' && s.args.some((a) => /^\/(mir|purge)$/i.test(a)) },
  { reason: 'discards uncommitted work', segment: git('reset', (r) => r.includes('--hard') || r.includes('--merge')) },
  { reason: 'deletes untracked files', segment: git('clean', (r) => r.some((a) => a === '--force' || /^-[a-zA-Z]*f/.test(a))) },
  { reason: 'discards uncommitted changes', segment: (s) => git('checkout', (r) => r.some((a) => a === '-f' || a === '--force' || wholeTree(a)))(s)
    || git('switch', (r) => r.some((a) => a === '-f' || a === '--force' || a === '--discard-changes'))(s)
    || git('restore', (r) => r.some(wholeTree) && !(r.some((a) => a === '--staged' || a === '-S') && !r.some((a) => a === '--worktree' || a === '-W')))(s) },
  { reason: 'deletes files and their uncommitted changes', segment: git('rm', (r) => !r.includes('--cached') && r.some((a) => a === '--force' || /^-[a-zA-Z]*f/.test(a))) },
  { reason: 'deletes a branch that may not be merged', segment: git('branch', (r) => r.some((a) => /^-[a-zA-Z]*D/.test(a)) || (r.some((a) => a === '-d' || a === '--delete') && r.some((a) => a === '-f' || a === '--force'))) },
  { reason: 'throws away stashed work', segment: git('stash', (r) => r[0] === 'drop' || r[0] === 'clear') },
  { reason: 'forces shared history', segment: git('push', (r) => r.some((a) => /^--force(-with-lease|-if-includes)?(=.*)?$/.test(a) || a === '--mirror' || /^-[a-zA-Z]*f[a-zA-Z]*$/.test(a) || /^\+./.test(a))) },
  { reason: 'deletes a branch or tag on the remote', segment: git('push', (r) => r.some((a) => a === '--delete' || a === '--prune' || /^-[a-zA-Z]*d[a-zA-Z]*$/.test(a) || /^:./.test(a))) },
  { reason: 'rewrites history', segment: (s) => git('filter-repo', () => true)(s) || git('filter-branch', () => true)(s) },
  { reason: 'runs a command through git configuration', segment: gitRunsConfig },
  { reason: 'runs a program an option names', segment: optionRuns },
  { reason: 'destroys database tables or data', segment: (s) => /\bdrop\s+(table|database|schema)\b|\btruncate\b/.test(sqlText(s)) },
  { reason: 'deletes every row of a table', segment: (s) => /\bdelete\s+from\b(?![\s\S]*\bwhere\b)/.test(sqlText(s)) },
  { reason: 'formats or overwrites a disk', segment: (s) => DISK.has(s.cmd) || s.cmd.startsWith('mkfs') || (s.cmd === 'dd' && s.args.some((a) => a.startsWith('of=/dev/'))) },
  { reason: 'makes files writable by everyone', segment: (s) => (s.cmd === 'chmod' && s.args.some(worldWritable)) },
  // Whole text: icacls rights such as (OI)(CI)F are not grouping, which the word splitter would take them for.
  { reason: 'makes files writable by everyone', whole: (t) => /\bicacls\b[^\n]*\/grant[^\n]*(everyone|\*s-1-1-0):(\([a-z]+\))*\(?[fmw]\b/i.test(t) },
  { reason: 'stops or disables a system service', segment: (s) => (s.cmd === 'systemctl' && s.args.some((a) => ['stop', 'restart', 'disable', 'mask', 'kill'].includes(a)))
    || (s.cmd === 'service' && s.args.some((a) => a === 'stop' || a === 'restart')) || (s.cmd === 'sc' && /^(stop|delete|config)$/i.test(s.args[0] ?? ''))
    || (s.cmd === 'net' && /^stop$/i.test(s.args[0] ?? '')) || SERVICE_CMDLETS.has(s.cmd)
    || (s.cmd === 'set-service' && s.args.some((a) => /^disabled$/i.test(a))) },
  { reason: 'kills processes in bulk', segment: (s) => (s.cmd === 'kill' && s.args.at(-1) === '-1') || ((s.cmd === 'pkill' || s.cmd === 'killall') && s.args.some((a) => /^-(9|kill|sigkill)$/i.test(a) || /^--signal(=|$)/.test(a)))
    || (s.cmd === 'taskkill' && s.args.some((a) => /^\/f$/i.test(a)) && s.args.some((a) => a.includes('*')))
    || (['stop-process', 'spps', 'kill'].includes(s.cmd) && s.args.some((a) => /^-f(o(r(ce?)?)?)?$/i.test(a)) && (s.args.some((a) => a.includes('*')) || (!!s.pipedFrom && ['get-process', 'gps', 'ps'].includes(s.pipedFrom.cmd) && bulkProcesses(s.pipedFrom)))) },
  // Stopping a container can be undone with start; removing it with force cannot.
  { reason: 'removes containers', soft: 'any', segment: (s) => containerForce(s) && removesContainer(s) },
  { reason: 'removes containers or images', segment: (s) => (containerForce(s) || (withVolumes(s) && rmContainer(s))) && !removesContainer(s) && s.args.some((a) => a === 'rm' || a === 'rmi' || a === 'prune') },
  { reason: 'points Docker at another machine', segment: (s) => CONTAINERS.has(s.cmd) && s.args.some((a, i) => /^(-H|--host)=?(tcp|ssh):\/\//.test(a) || (/^(-H|--host)$/.test(a) && /^(tcp|ssh):\/\//.test(s.args[i + 1] ?? ''))), whole: (t) => /DOCKER_HOST\s*=\s*["']?(tcp|ssh):\/\//i.test(t) },
  { reason: 'runs what it downloads, unseen', opaque: true, segment: (s, all) => {
    const names = saved(all);
    if (!names) return false;
    if (names.has(base(s.raw)) || (runsCode(s) && s.args.some((a) => names.has(base(a))))) return true;
    return runsCode(s) && (s.fed || (readsStdin(s) && upstream(s).slice(1).some(isDownload)));
  } },
  { reason: 'runs an encoded command that cannot be read', opaque: true, segment: (s) => (s.cmd === 'pwsh' || s.cmd === 'powershell') && s.args.some(isEncodedFlag) },
  { reason: 'runs a command it builds at run time', opaque: true, soft: 'kit', segment: (s, _all, check) => (!psValue(s, check) && builtName(s)) || builtLine(shellLine(s.cmd, s.args) ?? ''), whole: (t) => BUILT_TEXT.test(t) },
  { reason: 'runs a command named in an environment variable', segment: commandVar },
  { reason: 'runs inline code that hides what it does', opaque: true, segment: (s) => isCodeRunner(s.cmd)
    && (s.args.some((a, i) => codeFlag(a) && opaqueCode(s.cmd, s.args[i + 1] ?? '')) || (readsStdin(s) && upstream(s).some((u) => u.stdin.some((t) => opaqueCode(s.cmd, t))))) },
  { reason: 'runs with administrator rights', segment: (s) => PRIVILEGE.has(s.cmd) || (START.has(s.cmd) && s.args.some((a, i) => /^-verb:runas$/i.test(a) || (/^-verb$/i.test(a) && /^runas$/i.test(s.args[i + 1] ?? '')))) },
  { reason: 'publishes a package', segment: (s) => (PUBLISHERS.has(s.cmd) && s.args.some((a) => a === 'publish' || a === 'unpublish')) || (s.cmd === 'cargo' && s.args.includes('publish'))
    || (s.cmd === 'dotnet' && s.args[0] === 'nuget' && s.args[1] === 'push') || (s.cmd === 'nuget' && s.args[0] === 'push') },
  // Its own lifecycle stays the person's: the session asking would be cut off by it.
  { reason: 'stops, updates or restarts ERZA itself', segment: (s) => erzaCli(s) && s.args.some((a) => ERZA_LIFECYCLE.has(a)) },
  { reason: 'creates a public release', segment: (s) => s.cmd === 'gh' && s.args.some((a, i) => a === 'release' && s.args[i + 1] === 'create') },
  { reason: 'changes real infrastructure', segment: (s) => s.cmd === 'terraform' && s.args.some((a) => a === 'apply' || a === 'destroy') },
  { reason: 'deletes cluster resources', segment: (s) => s.cmd === 'kubectl' && s.args.includes('delete') },
  { reason: 'writes to a protected place', segment: (s, _all, check) => !!check.protects && s.writes.some(check.protects) },
  { reason: 'sends a protected file off the machine', segment: (s, _all, check) => !!check.protects && SENDERS.has(s.cmd) && s.args.some((a) => [a, a.slice(a.lastIndexOf('@') + 1)].some((p) => p !== '' && check.protects!(p))) },
  // $(echo rm) -rf ~ leaves no command name to read: what runs is only known when it runs.
  { reason: 'runs a command whose name is built when it runs', opaque: true, segment: (s, _all, check) => s.cmd.startsWith('-') && !dashWord(s) && !psValue(s, check) },
  { reason: 'runs a script it wrote in the same command', soft: 'body', segment: (s, all) => SCRIPT_RUNNERS.has(s.cmd) && s.args.some((a) => all.some((o) => o !== s && o.writes.includes(a))) },
  { reason: 'carries a password or key inline', segment: (s) => credentialFlag(s.args) },
  { reason: 'carries a password or key inline', whole: (t) => AUTH_HEADER.test(t) || redactSecrets(t).redacted > 0 },
];
