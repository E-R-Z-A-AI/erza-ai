import { minimalEnv } from '../../shared/env.ts';
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Config } from '../../shared/config.ts';
import { splitArgs } from '../../shared/config.ts';
import { isWithin } from '../../shared/paths.ts';
import { runProcess } from '../../shared/process.ts';
import type { ActionRequest, FileChange } from './contract.ts';
import { REFUSED, type Git } from '../isolation/index.ts';
import { hostEnv, removeContainer } from '../../shared/docker.ts';
import { sandboxedCommand } from './sandbox.ts';

export interface RunResult { exitCode: number | null; stdout: string; stderr: string; filesChanged: FileChange[]; filesChangedTotal: number }

// The deepest part that exists is resolved, so a link inside the sandbox cannot lead out of it.
function real(p: string): string {
  const rest: string[] = [];
  for (let at = p; ; at = path.dirname(at)) {
    try { return path.join(fs.realpathSync.native(at), ...rest); } catch { /* not there yet: try its parent */ }
    if (path.dirname(at) === at) return p;
    rest.unshift(path.basename(at));
  }
}

export function contain(root: string, base: string, target: string): string | null {
  if (target.includes('\0')) return null;
  const resolved = real(path.resolve(base, target));
  return isWithin(real(path.resolve(root)), resolved) ? resolved : null;
}

export { minimalEnv };

async function sha256(file: string): Promise<string | null> {
  try {
    if (!fs.lstatSync(file).isFile()) return null;
    const hash = createHash('sha256');
    for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
    return hash.digest('hex');
  } catch { return null; }
}

// Files git sees as changed or new (ignored ones are not seen), each with the hash it has now.
async function dirtyFiles(git: Git, sandbox: string): Promise<Map<string, string | null> | null> {
  const r = await git(sandbox, ['status', '--porcelain=v1', '-z', '--untracked-files=all', '--ignore-submodules=all']);
  if (r.error?.startsWith(REFUSED)) throw new Error(r.error);
  if (r.outcome !== 'exited' || r.exitCode !== 0 || r.truncated) return null;
  const parts = r.stdout.split('\0');
  const files: string[] = [];
  for (let i = 0; i < parts.length; i++) {
    const entry = parts[i];
    if (entry.length < 4) continue;
    files.push(entry.slice(3));
    if (entry[0] === 'R' || entry[0] === 'C' || entry[1] === 'R' || entry[1] === 'C') i++;
  }
  return new Map(await Promise.all(files.map(async (f) => [f, await sha256(path.join(sandbox, f))] as const)));
}

function changes(before: Map<string, string | null> | null, after: Map<string, string | null> | null, limit: number): { list: FileChange[]; total: number } {
  if (!after) return { list: [], total: 0 };
  const all: FileChange[] = [];
  for (const [file, hash] of after) if (!before?.has(file) || before.get(file) !== hash) all.push({ path: file.split(path.sep).join('/'), sha256: hash });
  if (before) for (const [file] of before) if (!after.has(file)) all.push({ path: file.split(path.sep).join('/'), sha256: null });
  return { list: all.slice(0, limit), total: all.length };
}

const failed = (stderr: string): RunResult => ({ exitCode: 1, stdout: '', stderr, filesChanged: [], filesChangedTotal: 0 });

export async function execute(req: ActionRequest, sandbox: string, config: Config, git: Git): Promise<RunResult> {
  if (contain(sandbox, sandbox, req.cwd) === null) return failed(`The working folder ${req.cwd} is outside the session's worktree.`);
  if (req.kind === 'command') return runCommand(req.command, req.cwd, sandbox, config, git);
  const target = contain(sandbox, req.cwd, req.path);
  if (target === null) return failed(`${req.path} is outside the session's worktree.`);
  if (req.kind === 'write') {
    if (Buffer.byteLength(req.content) > config.executorWriteMaxBytes) return failed(`The file is larger than the ${config.executorWriteMaxBytes} bytes ERZA lets an agent write at once.`);
    return writeFile(target, req.content, req.path);
  }
  let text: string;
  try { text = fs.readFileSync(target, 'utf8'); } catch { return failed(`${req.path} does not exist.`); }
  if (!req.search) return failed('search must be the text to replace.');
  const first = text.indexOf(req.search);
  if (first < 0) return failed(`The text to replace was not found in ${req.path}.`);
  if (text.indexOf(req.search, first + 1) >= 0) return failed(`The text to replace occurs more than once in ${req.path}; include more around it.`);
  const next = text.slice(0, first) + req.replace + text.slice(first + req.search.length);
  if (Buffer.byteLength(next) > config.executorWriteMaxBytes) return failed(`The result is larger than the ${config.executorWriteMaxBytes} bytes ERZA lets an agent write at once.`);
  return writeFile(target, next, req.path);
}

async function writeFile(target: string, content: string, shown: string): Promise<RunResult> {
  try {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content);
  } catch (error) { return failed(`Could not write ${shown}: ${(error as Error).message}`); }
  return { exitCode: 0, stdout: `Wrote ${shown} (${Buffer.byteLength(content)} bytes).`, stderr: '', filesChanged: [{ path: shown, sha256: await sha256(target) }], filesChangedTotal: 1 };
}

// PowerShell's -Command reports 1 for any failed native program; the receipt needs the program's own exit code.
const POWERSHELL = /(^|[\\/])(powershell|pwsh)(\.exe)?$/i;
export const shellCommand = (shell: string, command: string): string =>
  POWERSHELL.test(shell) ? `${command}\n$erzaOk = $?; $erzaCode = $LASTEXITCODE; if ($erzaCode) { exit $erzaCode } elseif (-not $erzaOk) { exit 1 }` : command;

function runOnHost(command: string, cwd: string, config: Config) {
  const [shell, ...args] = splitArgs(config.executorShell);
  return runProcess(shell, [...args, shellCommand(shell, command)], { cwd, timeoutMs: config.executorTimeoutMs, outputLimitChars: config.executorOutputChars, env: minimalEnv(process.env, config.executorEnvAllow) });
}

async function runInContainer(command: string, cwd: string, sandbox: string, config: Config) {
  const name = `erza-${randomUUID()}`;
  const { program, args } = sandboxedCommand(config, name, real(sandbox), real(cwd), command);
  const r = await runProcess(program, args, { cwd: sandbox, timeoutMs: config.executorTimeoutMs, outputLimitChars: config.executorOutputChars, env: hostEnv(config) });
  if (r.outcome !== 'exited') await removeContainer(config, name);
  return r;
}

async function runCommand(command: string, cwd: string, sandbox: string, config: Config, git: Git): Promise<RunResult> {
  const before = await dirtyFiles(git, sandbox);
  const r = config.executorSandbox === 'docker' ? await runInContainer(command, cwd, sandbox, config) : await runOnHost(command, cwd, config);
  const after = await dirtyFiles(git, sandbox);
  const { list, total } = changes(before, after, config.executorFilesListed);
  const note = r.outcome === 'timeout' ? `\nStopped after ${config.executorTimeoutMs} ms.` : r.error ? `\n${r.error}` : '';
  return { exitCode: r.exitCode, stdout: r.stdout, stderr: r.stderr + note + (after ? '' : '\n(Changed files could not be read.)'), filesChanged: list, filesChangedTotal: total };
}
