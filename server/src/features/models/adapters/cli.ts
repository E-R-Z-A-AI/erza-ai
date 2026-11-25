import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { SubscriptionRuntime } from '../../../../../contracts/api.ts';
import type { Config } from '../../../shared/config.ts';
import { resolveExecutable } from '../../../shared/executables.ts';
import { killTree } from '../../../shared/process.ts';
import { ModelCallError } from '../failure.ts';

// files: written into the empty folder before the start; output: a file there the program writes its reply to.
export interface CliJob { runtime: SubscriptionRuntime; args: (dir: string) => string[]; input: string; files?: Record<string, string>; output?: string }
export interface CliResult { stdout: string; stderr: string; output: string | null; code: number | null }

export const CLI_LABEL: Record<SubscriptionRuntime, string> = { claude: 'Claude Code', codex: 'Codex' };
export const SUBSCRIPTION_LABEL: Record<SubscriptionRuntime, string> = { claude: 'Claude subscription', codex: 'Codex subscription' };
// Where each program keeps its own sign-in; key variables are never passed.
const SIGN_IN_ENV: Record<SubscriptionRuntime, string[]> = { claude: ['CLAUDE_CONFIG_DIR', 'CLAUDE_CODE_OAUTH_TOKEN'], codex: ['CODEX_HOME'] };

export const executableOf = (runtime: SubscriptionRuntime, config: Pick<Config, 'claudePath' | 'codexPath'>): string | null =>
  resolveExecutable(runtime === 'claude' ? config.claudePath : config.codexPath, runtime);

export function cliEnv(runtime: SubscriptionRuntime, config: Pick<Config, 'agentEnvBase'>, source: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const wanted = new Set([...config.agentEnvBase, ...SIGN_IN_ENV[runtime]].map((n) => n.toUpperCase()));
  return Object.fromEntries(Object.entries(source).filter(([name, value]) => value !== undefined && wanted.has(name.toUpperCase())));
}

// command: given only by tests; otherwise the program a terminal would run, or the configured path.
export async function runCli(job: CliJob & { command?: string }, config: Config, signal?: AbortSignal): Promise<CliResult> {
  const label = CLI_LABEL[job.runtime];
  const command = job.command ?? executableOf(job.runtime, config);
  if (!command) throw new ModelCallError(`${label} is not installed on this computer.`, 'unreachable');
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'erza-chat-'));
  const limit = AbortSignal.timeout(config.modelTimeoutMs);
  const stop = signal ? AbortSignal.any([signal, limit]) : limit;
  try {
    for (const [name, text] of Object.entries(job.files ?? {})) await fs.promises.writeFile(path.join(dir, name), text);
    const run = await new Promise<Omit<CliResult, 'output'>>((resolve, reject) => {
      const child = spawn(command, job.args(dir), { cwd: dir, env: cliEnv(job.runtime, config), stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, detached: process.platform !== 'win32' });
      let stdout = '';
      let stderr = '';
      const kill = () => { if (child.pid) killTree(child.pid); };
      stop.addEventListener('abort', kill, { once: true });
      child.stdout.on('data', (c: Buffer) => { if (stdout.length < config.modelMaxFileBytes) stdout += c.toString('utf8'); });
      child.stderr.on('data', (c: Buffer) => { stderr = `${stderr}${c.toString('utf8')}`.slice(-config.auditDetailChars); });
      child.stdin.on('error', () => {});
      child.stdin.end(job.input);
      child.on('error', (e: NodeJS.ErrnoException) => {
        stop.removeEventListener('abort', kill);
        reject(new ModelCallError(e.code === 'ENOENT' ? `${label} is not installed on this computer.` : `${label} could not be started: ${e.message}`, 'unreachable'));
      });
      child.on('close', (code) => {
        stop.removeEventListener('abort', kill);
        if (limit.aborted) reject(new ModelCallError(`${label} did not answer within ${config.modelTimeoutMs} ms.`, 'timeout'));
        else if (signal?.aborted) reject(signal.reason);
        else resolve({ stdout, stderr, code });
      });
    });
    const output = job.output ? await fs.promises.readFile(path.join(dir, job.output), 'utf8').catch(() => null) : null;
    return { ...run, output };
  } finally {
    await fs.promises.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}
