import { cmdName, KEYWORDS, split, type Piece, type Word } from './command-lexer.ts';

// words: every word as written, also of a command whose arguments are kept out of args (see INERT).
// writes: files it writes to, under the folder an earlier cd in the chain moved to; stdin: heredoc bodies it reads;
// assigns: NAME=value words set for this command alone.
export interface Segment { cmd: string; raw: string; args: string[]; words: string[]; via: string | null; pipedFrom: Segment | null; writes: string[]; stdin: string[]; fed: boolean; assigns: string[];
  // string: the first word opens with a quote; nested: read out of text a shell, substitution or wrapper carried; afterSub: see Piece.
  string: boolean; nested: boolean; afterSub: boolean }
// left: characters still to be read before the check gives up on reading it completely; depth: how deep collect is inside text it read from another command.
export interface Parsed { segments: Segment[]; left: number; depth?: number }

export const DOWNLOAD = new Set(['curl', 'wget', 'iwr', 'irm', 'invoke-webrequest', 'invoke-restmethod', 'start-bitstransfer', 'certutil']);
export const PIPE_SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'fish', 'pwsh', 'powershell', 'cmd', 'iex', 'invoke-expression']);
// These run the text after their command flag (or all their arguments) as a command.
const SHELLS = new Set([...PIPE_SHELLS, 'eval', 'su']);
const EVALUATORS = new Set(['eval', 'iex', 'invoke-expression']);
const FILE_WRITERS = new Set(['tee', 'tee-object', 'out-file', 'set-content', 'add-content', 'sc', 'ac']);
const COPIERS = new Set(['cp', 'mv', 'copy', 'move', 'copy-item', 'move-item', 'cpi', 'mi', 'install', 'ln']);
const CD = new Set(['cd', 'chdir', 'pushd', 'popd', 'set-location', 'sl']);
// Their arguments are text to print or search for, never run.
const INERT = new Set(['echo', 'printf', 'grep', 'egrep', 'fgrep', 'rg', 'ag', 'findstr', 'select-string', 'sls', 'write-host', 'write-output']);
const INERT_GIT = new Set(['commit', 'log', 'show', 'grep', 'diff', 'status']);
const PRINTERS = new Set(['echo', 'printf', 'write-host', 'write-output']);
const FIND_EXEC = new Set(['-exec', '-execdir', '-ok', '-okdir']);
const SSH_VALUED = new Set(['-b', '-c', '-D', '-E', '-e', '-F', '-I', '-i', '-J', '-L', '-l', '-m', '-O', '-o', '-p', '-Q', '-R', '-S', '-W', '-w', '-B']);

// Programs that start another command: options that take a value, plain words before that command, options whose value is a command line.
interface Wrap { valued?: string[]; before?: number; lines?: string[] }
const RUN_PACKAGE: Wrap = { valued: ['-p', '--package', '-w', '--workspace'], lines: ['-c', '--call'] };
const WRAPS: Record<string, Wrap> = {
  sudo: { valued: ['-u', '-g', '-C', '-D', '-h', '-p', '-r', '-t', '-U', '-T'] }, doas: { valued: ['-u', '-C'] }, gsudo: { valued: ['-u'] },
  env: { valued: ['-u', '-C'], lines: ['-S', '--split-string'] }, nohup: {}, time: { valued: ['-f', '-o'] }, nice: { valued: ['-n'] }, exec: { valued: ['-a'] },
  command: {}, builtin: {}, call: {}, xargs: { valued: ['-I', '-n', '-L', '-P', '-s', '-d', '-E', '-a'] },
  timeout: { valued: ['-s', '-k'], before: 1 }, stdbuf: { valued: ['-i', '-o', '-e'] }, setsid: {}, busybox: {}, chroot: { before: 1 },
  flock: { valued: ['-w', '-E'], before: 1, lines: ['-c'] }, ionice: { valued: ['-c', '-n', '-t'] },
  strace: { valued: ['-o', '-e', '-p', '-s', '-u', '-E', '-a', '-b', '-I', '-O', '-P', '-S', '-X'] }, shx: {},
  npx: RUN_PACKAGE, 'npm exec': RUN_PACKAGE, 'npm x': RUN_PACKAGE, bunx: {}, 'bun x': {}, 'pnpm dlx': {}, 'pnpm exec': {}, 'yarn dlx': {}, 'yarn exec': {},
  uvx: { valued: ['--from', '--with', '-p', '--python'] }, 'uv run': { valued: ['--with', '--python', '-p', '--project', '--directory', '--package', '--extra', '--env-file', '--group'] },
  'poetry run': {}, 'pipx run': { valued: ['--spec'] }, 'conda run': { valued: ['-n', '--name', '-p', '--prefix'] }, 'pdm run': {}, 'hatch run': {},
  wsl: { valued: ['-d', '--distribution', '-u', '--user', '--cd', '--shell-type'] },
  watch: { valued: ['-n', '--interval', '-q', '--equexit'] }, unbuffer: {}, script: { lines: ['-c', '--command'] }, parallel: { valued: ['-j', '--jobs', '-S', '--sshlogin'] },
  'kubectl exec': { valued: ['-n', '--namespace', '-c', '--container', '-f', '--filename', '--context'], before: 1 },
};

const codeRunnerName = /^(python[\d.]*|py|pypy[\d.]*|node|nodejs|deno|bun|perl[\d.]*|ruby[\d.]*|php[\d.]*)$/;
export const isCodeRunner = (cmd: string): boolean => codeRunnerName.test(cmd);
export const codeFlag = (a: string): boolean => /^-[a-zA-Z]*[ceEpr]$|^--(eval|print)$/.test(a);
export function shellFlag(cmd: string, a: string): boolean {
  if (cmd === 'cmd') return /^\/[ck]/i.test(a);
  if (cmd === 'pwsh' || cmd === 'powershell') return a.length >= 2 && '-command'.startsWith(a.toLowerCase());
  return /^-[a-zA-Z]*c[a-zA-Z]*$/.test(a);
}

// The command line a shell or evaluator runs from its arguments; cmd /c"rd ..." glues it to the switch.
export function shellLine(cmd: string, args: string[]): string | null {
  if (!SHELLS.has(cmd)) return null;
  if (EVALUATORS.has(cmd)) return args.length ? args.join(' ') : null;
  const at = args.findIndex((a) => shellFlag(cmd, a));
  const rest = at < 0 ? [] : [cmd === 'cmd' ? args[at].slice(2) : '', ...args.slice(at + 1)].filter(Boolean);
  return rest.length ? rest.join(' ') : null;
}

// Whether it runs what it reads on standard input: no script, inline code, module or command named, or "-".
export function readsStdin(s: Segment): boolean {
  if (EVALUATORS.has(s.cmd)) return s.args.length === 0;
  if (s.cmd === 'cmd') return !s.args.some((a) => shellFlag('cmd', a));
  if (s.args.includes('-') || (PIPE_SHELLS.has(s.cmd) && s.args.some((a) => /^-[a-zA-Z]*s/.test(a)))) return true;
  const code = isCodeRunner(s.cmd);
  return !s.args.some((a) => !a.startsWith('-') || (code ? codeFlag(a) || /^-m/.test(a) : shellFlag(s.cmd, a) || /^-f(i(le?)?)?$/i.test(a)));
}

export function upstream(s: Segment): Segment[] {
  const out: Segment[] = [];
  for (let at: Segment | null = s; at; at = at.pipedFrom) out.push(at);
  return out;
}

export function gitSub(args: string[]): { sub: string; rest: string[]; config: string[] } | null {
  const config: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (['-C', '-c', '--git-dir', '--work-tree', '--namespace'].includes(a)) { if (a === '-c' && args[i + 1]) config.push(args[i + 1]); i++; continue; }
    if (a.startsWith('-')) continue;
    return { sub: a, rest: args.slice(i + 1), config };
  }
  return null;
}

export const git = (sub: string, test: (rest: string[]) => boolean) => (s: Segment): boolean => {
  if (s.cmd === `git-${sub}`) return test(s.args);
  const found = s.cmd === 'git' ? gitSub(s.args) : null;
  return found?.sub === sub && test(found.rest);
};

// key=value for every git setting a command makes: -c options and "git config key value".
export function gitConfigSets(s: Segment): string[] {
  const found = s.cmd === 'git' ? gitSub(s.args) : null;
  if (!found) return [];
  const plain = found.sub === 'config' ? found.rest.filter((a) => !a.startsWith('-')) : [];
  return [...found.config, ...(plain.length >= 2 ? [`${plain[0]}=${plain.slice(1).join(' ')}`] : [])];
}

// The value of the first option a name matches, given as --name=value, -Name:value or the next word.
export function optionValue(args: string[], names: RegExp): string[] | null {
  for (let i = 0; i < args.length; i++) {
    const m = /^(-{1,2}[A-Za-z][\w-]*)(?:[=:](.*))?$/.exec(args[i]);
    if (m && names.test(m[1])) { const v = m[2] ?? args[i + 1]; return v ? [v] : []; }
  }
  return null;
}

const absolute = (p: string) => /^([\\/~$%]|[a-z]:)/i.test(p);
const under = (dir: string | null, p: string) => (dir && !absolute(p) ? `${dir}/${p}` : p);
const urlNames = (args: string[]) => args.filter((a) => /^[a-z]+:\/\//i.test(a)).map((u) => u.replace(/[?#].*$/, '').split('/').pop() ?? '').filter(Boolean);

function inPlaceFiles(args: string[]): string[] {
  const files: string[] = [];
  let script = !args.some((a) => /^(-e|-f|--expression|--file)(=|$)/.test(a));
  for (let i = 0; i < args.length; i++) {
    if (/^(-e|-f|--expression|--file)$/.test(args[i])) { i++; continue; }
    if (args[i].startsWith('-')) continue;
    if (script) { script = false; continue; }
    files.push(args[i]);
  }
  return files;
}

// Redirect targets and the files a command names as where it writes: tee and PowerShell's content cmdlets, a copy or move's
// destination, a download's saved file, sed -i, git --output, truncate and dd of=.
function writes(cmd: string, words: Word[]): string[] {
  const out: string[] = [];
  const args: string[] = [];
  for (let i = 0; i < words.length; i++) {
    const m = !words[i].quoted && /^(\d*|&)>[>|]?(?!&)(.*)$/.exec(words[i].text);
    if (!m) { if (i > 0) args.push(words[i].text); continue; }
    const target = m[2] || words[i + 1]?.text;
    if (target) out.push(target);
    if (!m[2]) i++;
  }
  const positional = args.filter((a) => !a.startsWith('-'));
  if (FILE_WRITERS.has(cmd)) out.push(...(optionValue(args, /^-(path|filepath|literalpath)$/i) ?? positional));
  if (COPIERS.has(cmd)) out.push(...(optionValue(args, /^(-t|--target-directory|-dest(i(n(a(t(i(on?)?)?)?)?)?)?)$/i) ?? (positional.length > 1 ? positional.slice(-1) : [])));
  if (cmd === 'curl') out.push(...(optionValue(args, /^(-[a-zA-Z]*o|--output)$/) ?? []), ...(args.some((a) => /^(-[a-zA-Z]*O[a-zA-Z]*|--remote-name(-all)?)$/.test(a)) ? urlNames(args) : []));
  if (cmd === 'wget') out.push(...(optionValue(args, /^(-[a-zA-Z]*O|--output-document)$/) ?? (args.some((a) => /^-[a-zA-Z]*O-$/.test(a)) ? [] : urlNames(args))).filter((f) => f !== '-'));
  if (DOWNLOAD.has(cmd) && cmd !== 'curl' && cmd !== 'wget') out.push(...(cmd === 'certutil' ? positional.slice(-1) : optionValue(args, /^-outf(i(le?)?)?$/i) ?? []));
  if (cmd === 'sed' && args.some((a) => /^(-[a-hj-zA-Z]*i|--in-place)/.test(a))) out.push(...inPlaceFiles(args));
  if (cmd === 'git') out.push(...(optionValue(args, /^--output$/) ?? []));
  if (cmd === 'truncate') out.push(...args.filter((a, i) => !a.startsWith('-') && !/^(-s|-r|--size|--reference)$/.test(args[i - 1] ?? '')));
  if (cmd === 'dd') out.push(...args.filter((a) => a.startsWith('of=')).map((a) => a.slice(3)));
  return out;
}

// Where the command a wrapper or runner starts begins among its words (-1 for none), and command lines its options carry.
function wrapped(texts: string[]): { at: number; lines: string[] } {
  const cmd = cmdName(texts[0]);
  const pair = WRAPS[`${cmd} ${texts[1]?.toLowerCase()}`];
  const spec = Object.hasOwn(WRAPS, cmd) ? WRAPS[cmd] : pair;
  const lines: string[] = [];
  if (!spec) return { at: -1, lines };
  let before = spec.before ?? 0;
  let i = spec === pair ? 2 : 1;
  for (; i < texts.length; i++) {
    const w = texts[i];
    if (w === '--') { i++; break; }
    if (w.startsWith('-') && w.length > 1) {
      if (spec.lines?.includes(w) && texts[i + 1]) lines.push(texts[i + 1]);
      if (spec.valued?.includes(w) || spec.lines?.includes(w)) i++;
      continue;
    }
    if (cmd === 'env' && w.includes('=')) continue;
    if (before-- > 0) continue;
    break;
  }
  return { at: i < texts.length ? i : -1, lines };
}

const sshCommandAt = (args: string[]) => {
  for (let i = 0; i < args.length; i++) {
    if (SSH_VALUED.has(args[i])) { i++; continue; }
    if (args[i].startsWith('-')) continue;
    const at = args[i + 1] === '--' ? i + 2 : i + 1;
    return at < args.length ? at : -1;
  }
  return -1;
};

const START_PROCESS = new Set(['start-process', 'saps']);
const START_VALUED = /^-(workingdirectory|verb|windowstyle|redirectstandard\w+|credential)$/i;
const START_LIST = /^-arg(s|u\w*)?$/i;
const POWERSHELLS = new Set(['pwsh', 'powershell']);
const PS_VALUED = /^-(executionpolicy|ep|windowstyle|w|inputformat|outputformat|workingdirectory|wd|version|v|configurationname|settingsfile)$/i;

// PowerShell runs its first word that is not an option as a command, with no -Command given.
function psPositional(args: string[]): string | null {
  for (let i = 0; i < args.length; i++) {
    if (!args[i].startsWith('-')) return args.slice(i).join(' ');
    if (PS_VALUED.test(args[i])) i++;
    else if (!/^-(nop(r(o(f(i(le?)?)?)?)?)?|noni(n(t(e(r(a(c(t(i(ve?)?)?)?)?)?)?)?)?)?|nol(o(go?)?)?|sta|mta)$/i.test(args[i])) return null;
  }
  return null;
}
const ENCODED = /^-e(n(c(o(d(e(d(c(o(m(m(a(nd?)?)?)?)?)?)?)?)?)?)?)?|c)$/i;

// Start-Process's program and ArgumentList as the one command line it starts.
function startLine(args: string[]): string | null {
  let file: string | undefined;
  let list: string | undefined;
  for (let i = 0; i < args.length; i++) {
    if (START_LIST.test(args[i])) { list = args[++i]; continue; }
    if (/^-(filepath)$/i.test(args[i])) { file = args[++i]; continue; }
    if (START_VALUED.test(args[i])) { i++; continue; }
    if (!args[i].startsWith('-') && file === undefined) file = args[i];
  }
  if (!file) return null;
  return [file, ...(list ?? '').replace(/[@()]/g, ' ').split(',')].join(' ');
}

// What -EncodedCommand carries: UTF-16LE text in base64.
export function decodedCommand(args: string[]): string | null {
  const at = args.findIndex((a) => ENCODED.test(a));
  const text = at >= 0 ? args[at + 1] : undefined;
  return text && /^[A-Za-z0-9+/]+={0,2}$/.test(text) ? Buffer.from(text, 'base64').toString('utf16le') : null;
}

export function collect(text: string, p: Parsed, via: string | null = null, dir: string | null = null): void {
  p.left -= text.length;
  if (p.left < 0) return;
  p.depth = (p.depth ?? 0) + 1;
  let previous: Segment | null = null;
  for (const piece of split(text)) {
    const s = add(piece.words, piece.piped ? previous : null, via, p, piece, dir);
    if (s && CD.has(s.cmd)) {
      const to = optionValue(s.args, /^-(path|literalpath)$/i)?.[0] ?? s.args.find((a) => a === '-' || !a.startsWith('-')) ?? '~';
      dir = s.cmd === 'popd' || to === '-' ? null : under(dir, to);
    }
    previous = s;
  }
  p.depth--;
}

const NOTHING: Pick<Piece, 'stdin' | 'fed' | 'afterSub'> = { stdin: [], fed: false, afterSub: false };

// Only what a shell would run is read again as commands: a shell's command text, a heredoc it reads, a wrapped command,
// find -exec, forfiles /c and ssh's remote command. Every other argument is data.
function add(all: Word[], pipedFrom: Segment | null, via: string | null, p: Parsed, piece: Pick<Piece, 'stdin' | 'fed' | 'afterSub'>, dir: string | null): Segment | null {
  p.left -= all.length;
  if (p.left < 0) return null;
  let words = all;
  const assigns: string[] = [];
  // A quoted value, as in FOO="a b" rm, still leaves an assignment, not the command.
  while (words.length && (KEYWORDS.has(words[0].text) || /^[A-Za-z_]\w*=/.test(words[0].text))) {
    if (!KEYWORDS.has(words[0].text)) assigns.push(words[0].text);
    words = words.slice(1);
  }
  if (words.length > 1 && words[0].text.startsWith('$') && words[1].text === '=') words = words.slice(2);
  if (!words.length) return null;
  // cmd ends a built-in's name at its first switch: rd/s/q is rd /s/q.
  const glued = !words[0].quoted && /^(rd|rmdir|del|erase)(\/.+)$/i.exec(words[0].text);
  if (glued) words = [{ ...words[0], text: glued[1] }, { ...words[0], text: glued[2] }, ...words.slice(1)];
  for (const sub of words.flatMap((w) => w.subs)) collect(sub, p, null, dir);
  const texts = words.map((w) => w.text);
  const cmd = cmdName(texts[0]);
  const args = texts.slice(1);
  const sub = cmd === 'git' ? gitSub(args) : null;
  const inert = INERT.has(cmd) || (!!sub && INERT_GIT.has(sub.sub) && !sub.config.length);
  const segment: Segment = {
    cmd, raw: texts[0], args: inert ? [] : args, words: texts, via, pipedFrom, writes: writes(cmd, words).map((w) => under(dir, w)),
    stdin: piece.stdin, fed: piece.fed || words.some((w) => w.subs.length > 0), assigns,
    string: words[0].lead, nested: (p.depth ?? 0) > 1, afterSub: piece.afterSub,
  };
  p.segments.push(segment);
  if (inert) return segment;
  const inner = wrapped(texts);
  if (inner.at > 0) add(words.slice(inner.at), pipedFrom, cmd, p, piece, dir);
  for (const line of inner.lines) collect(line, p, via, dir);
  const line = shellLine(cmd, args);
  if (line) collect(line, p, via, dir);
  const started = START_PROCESS.has(cmd) ? startLine(args) : cmd === 'start' ? args.filter((a, i) => a !== '' || i > 0).join(' ').replace(/^(?:\/\w+\s+)+/, '') : null;
  const positional = POWERSHELLS.has(cmd) && !args.some((a) => shellFlag(cmd, a)) ? psPositional(args) : null;
  if (positional) collect(positional, p, via, dir);
  if (started) collect(started, p, cmd, dir);
  const encoded = POWERSHELLS.has(cmd) ? decodedCommand(args) : null;
  if (encoded) collect(encoded, p, via, dir);
  if (PIPE_SHELLS.has(cmd) && readsStdin(segment)) for (const s of upstream(segment)) for (const body of [...s.stdin, ...(PRINTERS.has(s.cmd) ? [s.words.slice(1).join(' '), ...s.words.slice(1)] : [])]) collect(body, p, via, dir);
  if (cmd === 'find') {
    words.forEach((w, i) => {
      if (!FIND_EXEC.has(w.text)) return;
      const end = words.findIndex((x, j) => j > i && /^(\\?;|\+|\\)$/.test(x.text));
      add(words.slice(i + 1, end < 0 ? words.length : end), null, 'find', p, NOTHING, dir);
    });
  }
  const forfiles = cmd === 'forfiles' ? args.findIndex((a) => /^\/c$/i.test(a)) : -1;
  if (forfiles >= 0 && args[forfiles + 1]) collect(args[forfiles + 1], p, 'forfiles', dir);
  const remote = cmd === 'ssh' ? sshCommandAt(args) : -1;
  if (remote >= 0) collect(args.slice(remote).join(' '), p);
  return segment;
}

// The names a command answers to: each program, every plain word it is given, adjacent pairs, each with the program before it
// (npm --workspace x publish gives npm publish); null when it cannot be read: too long, or a git alias set inline.
export function programWords(text: string, parseChars: number): string[] | null {
  const p: Parsed = { segments: [], left: parseChars };
  collect(text, p);
  if (p.left < 0 || p.segments.some(inlineAlias)) return null;
  return p.segments.flatMap((s) => {
    const found = s.cmd === 'git' ? gitSub(s.words.slice(1)) : null;
    const plain = (found ? (INERT_GIT.has(found.sub) ? [found.sub] : [found.sub, ...found.rest]) : s.args).filter((a) => !a.startsWith('-')).map((a) => a.toLowerCase());
    return [s.cmd, ...plain.flatMap((w, i) => {
      const pair = i + 1 < plain.length ? [`${w} ${plain[i + 1]}`, `${s.cmd} ${w} ${plain[i + 1]}`] : [];
      return [w, `${s.cmd} ${w}`, ...pair];
    })];
  });
}

// An alias made for one command can run any word as anything, so no entry can be ruled out.
function inlineAlias(s: Segment): boolean {
  if (s.cmd !== 'git') return false;
  const found = gitSub(s.words.slice(1));
  const options = s.words.slice(1, found ? s.words.length - 1 - found.rest.length : undefined);
  return [...options, ...s.assigns].some((w) => /alias\./i.test(w));
}
