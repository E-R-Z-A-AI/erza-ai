import path from 'node:path';
import type { ProjectIsolation } from '../../../../contracts/api.ts';
import { HttpError } from '../../shared/http.ts';
import { networkEntry } from '../../shared/net-guard/index.ts';
import { caseInsensitiveFs } from '../../shared/paths.ts';

// What no project may open to its agents, whatever the person confirms.
export interface IsolationBounds { secrets: string[]; dataDir: string; appRoot: string; others: string[]; reservedPorts: number[]; limit: number; folder: (input: unknown) => string }

const norm = (p: string) => (caseInsensitiveFs ? path.resolve(p).toLowerCase() : path.resolve(p));
const within = (p: string, dir: string) => { const rel = path.relative(norm(dir), norm(p)); return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel)); };
const overlaps = (a: string, b: string) => within(a, b) || within(b, a);
const unique = (items: string[]) => items.filter((x, i) => items.findIndex((y) => norm(y) === norm(x)) === i);

function list(input: unknown, field: string, limit: number): string[] {
  if (!Array.isArray(input) || input.some((x) => typeof x !== 'string')) throw new HttpError(`isolation.${field} must be a list of text.`);
  if (input.length > limit) throw new HttpError(`isolation.${field} holds at most ${limit} entries.`);
  return input as string[];
}

function folders(input: unknown, field: string, b: IsolationBounds): string[] {
  if (input === undefined) return [];
  return unique(list(input, field, b.limit).map((raw) => {
    // A share or device path (\\server, \\?\, \\.\) is reached past the drive rules the sandbox and the checks read.
    if (/^[\\/]{2}/.test(raw)) throw new HttpError(`${raw} is a network share or device path; open a folder on a local drive.`);
    const dir = b.folder(raw);
    if (process.platform === 'win32' ? !/^[a-z]:\\/i.test(dir) : !dir.startsWith('/')) throw new HttpError(`${raw} resolves to ${dir}, which is not a local drive path; open a folder on a local drive.`);
    const why = b.secrets.some((s) => overlaps(dir, s)) ? 'holds sign-ins or keys'
      : overlaps(dir, b.dataDir) ? "holds ERZA's data folder (its token and keys)"
        : overlaps(dir, b.appRoot) ? "holds ERZA itself and its .env"
          : b.others.some((o) => overlaps(dir, o)) ? 'holds another registered project' : null;
    if (why) throw new HttpError(`${dir} ${why}, so no project may open it to its agents.`);
    return dir;
  }));
}

function addresses(input: unknown, b: IsolationBounds): string[] {
  if (input === undefined) return [];
  return [...new Set(list(input, 'privateNetwork', b.limit).map((text) => {
    const entry = networkEntry(text);
    if (typeof entry === 'string') throw new HttpError(entry);
    if (entry.port !== undefined && b.reservedPorts.includes(entry.port)) throw new HttpError(`${text.trim()} names port ${entry.port}, which is ERZA's own and never opened.`);
    return text.trim().toLowerCase();
  }))];
}

// The whole setting replaces the old one; null or an empty object clears it.
export function projectIsolation(input: unknown, b: IsolationBounds): ProjectIsolation | undefined {
  if (input === null) return undefined;
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new HttpError('isolation must be an object with readPaths, writePaths, docker, privateNetwork and codexNetwork.');
  const { readPaths, writePaths, docker, privateNetwork, codexNetwork } = input as Record<string, unknown>;
  if (docker !== undefined && typeof docker !== 'boolean') throw new HttpError('isolation.docker must be true or false.');
  if (codexNetwork !== undefined && codexNetwork !== null && typeof codexNetwork !== 'boolean') throw new HttpError('isolation.codexNetwork must be true, false or null.');
  const out: ProjectIsolation = {};
  const read = folders(readPaths, 'readPaths', b);
  const write = folders(writePaths, 'writePaths', b);
  const reach = addresses(privateNetwork, b);
  if (read.length) out.readPaths = read;
  if (write.length) out.writePaths = write;
  if (docker) out.docker = true;
  if (reach.length) out.privateNetwork = reach;
  if (typeof codexNetwork === 'boolean') out.codexNetwork = codexNetwork;
  return Object.keys(out).length ? out : undefined;
}

// What the change opens that was closed before; empty for a change that only narrows.
export function loosened(before: ProjectIsolation | undefined, after: ProjectIsolation | undefined, codexDefault: boolean): string[] {
  const added = (k: 'readPaths' | 'writePaths' | 'privateNetwork') => (after?.[k] ?? []).filter((x) => !(before?.[k] ?? []).includes(x));
  const codex = (i: ProjectIsolation | undefined) => i?.codexNetwork ?? codexDefault;
  return [
    ...added('readPaths').map((p) => `read ${p}`), ...added('writePaths').map((p) => `write ${p}`),
    ...(after?.docker && !before?.docker ? ['Docker'] : []), ...added('privateNetwork').map((a) => `reach ${a}`),
    ...(codex(after) && !codex(before) ? ['Codex network'] : []),
  ];
}

export function describeIsolation(i: ProjectIsolation | undefined): string {
  const parts = [
    i?.readPaths?.length ? `read ${i.readPaths.join(', ')}` : '', i?.writePaths?.length ? `write ${i.writePaths.join(', ')}` : '',
    i?.docker ? 'Docker' : '', i?.privateNetwork?.length ? `reach ${i.privateNetwork.join(', ')}` : '',
    i?.codexNetwork === undefined ? '' : `Codex network ${i.codexNetwork ? 'on' : 'off'}`,
  ].filter(Boolean);
  return parts.length ? parts.join('; ') : 'the defaults';
}

// Programs that run whatever text or file they are handed: an entry starting with one would let an unattended run execute any code.
const RUNNERS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'fish', 'pwsh', 'powershell', 'cmd', 'wsl', 'python', 'py', 'pypy', 'node', 'nodejs', 'deno', 'bun', 'bunx', 'npx', 'uv', 'uvx', 'pipx', 'ruby', 'perl', 'php', 'java', 'jshell', 'cscript', 'wscript', 'mshta', 'rundll32', 'regsvr32', 'msbuild', 'make', 'nmake', 'awk', 'gawk', 'mawk', 'nawk', 'source', '.', 'eval', 'iex', 'invoke-expression', 'env', 'xargs', 'sudo', 'runas', 'start', 'start-process', 'call']);
// Tools whose subcommands do different things: an entry names one, and never one that runs a program or package it is handed.
const MULTI = new Set(['dotnet', 'npm', 'pnpm', 'yarn', 'cargo', 'go', 'git', 'docker', 'kubectl']);
const EXEC_SUB = new Set(['exec', 'run', 'fsi', 'dlx', 'x']);
const WORD = /^[\w@.:/=+,-]+\*?$/;
// python3.12, pythonw and node22 are the interpreter they name.
const runner = (name: string) => [name, name.replace(/[\d.]+$/, ''), name.replace(/w?[\d.]*$/, '')].some((n) => RUNNERS.has(n));

// Entries as ACC_EXECUTOR_ALLOWLIST reads them: words, a * only at the end of a word after the program, nothing a shell reads.
export function unattendedEntries(input: unknown, limit: number, chars: number): string[] | undefined {
  if (input === null) return undefined;
  const entries = [...new Set(list(input, 'unattendedAllow', limit).map((e) => e.trim().replace(/\s+/g, ' ')).filter(Boolean))];
  for (const e of entries) {
    const [program, ...rest] = e.split(' ');
    if (e.length > chars) throw new HttpError(`An unattended command is at most ${chars} characters: ${e.slice(0, 40)}…`);
    if (![program!, ...rest].every((w) => WORD.test(w)) || program!.includes('*')) throw new HttpError(`${e} is not a plain command: write words such as dotnet test or cargo build, with * only at the end of a later word.`);
    const name = program!.toLowerCase().replace(/\.(exe|cmd|bat|ps1)$/, '').split(/[\\/]/).pop()!;
    if (runner(name)) throw new HttpError(`${e} starts with ${program}, which runs any code it is handed; name the tool itself, such as pytest or dotnet test.`);
    const sub = rest[0]?.toLowerCase();
    if (MULTI.has(name) && (!sub || !/^[a-z][\w:-]*$/.test(sub) || EXEC_SUB.has(sub))) throw new HttpError(`${e} must name what ${program} does in full, such as ${name} test; a subcommand that runs a program or package it is handed is refused.`);
  }
  return entries.length ? entries : undefined;
}

export const addedEntries = (before: string[] | undefined, after: string[] | undefined): string[] => (after ?? []).filter((e) => !(before ?? []).includes(e));
