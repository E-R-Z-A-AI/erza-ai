import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import type { KitReplacePlan, KitSource } from '../../../../contracts/api.ts';
import { BUNDLED_KIT_DIR, type Config } from '../../shared/config.ts';
import { minimalEnv } from '../../shared/env.ts';
import { runProcess, type ProcessResult } from '../../shared/process.ts';

// The kit is read where it lives (the copy bundled with this app, or ACC_KIT_DIR) and installed with its own installer.
export const INSTALLER = 'install.ps1';
// Written by scripts/kit-release.ts beside the bundled kit, which has no git history of its own.
export const VERSION_FILE = 'VERSION';
export const COMMITS_FILE = 'COMMITS';

export const isBundled = (dir: string): boolean => fs.existsSync(path.join(dir, VERSION_FILE));

// Same UTF-8 console switch as the workflow wrapper. Both paths travel in environment variables, not in the command.
const INSTALLER_COMMAND = '[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false); & $env:ACC_WORKFLOW_PWSH -NoProfile -NonInteractive -File $env:ACC_KIT_INSTALLER -Target $env:ACC_KIT_TARGET @args; exit $LASTEXITCODE';

// Windows PowerShell refuses script files by default, PowerShell 7 does not: allowed for this process only.
export const scriptPolicyEnv = (pwsh: string): NodeJS.ProcessEnv => (/^powershell(\.exe)?$/i.test(path.win32.basename(pwsh)) ? { PSExecutionPolicyPreference: 'Bypass' } : {});

export async function kitSource(config: Config): Promise<KitSource> {
  const dir = config.kitDir;
  const builtIn = path.resolve(dir) === BUNDLED_KIT_DIR;
  if (!fs.existsSync(path.join(dir, INSTALLER)) || !fs.existsSync(path.join(dir, 'kit'))) {
    return { dir, builtIn, available: false, version: null, error: `No Agent Harness Kit at ${dir}. Set ACC_KIT_DIR to the folder that holds ${INSTALLER} and kit/.` };
  }
  // The installer stamps a project with this same version (VERSION, else git describe), so the two compare directly.
  if (isBundled(dir)) {
    return { dir, builtIn, available: true, version: fs.readFileSync(path.join(dir, VERSION_FILE), 'utf8').split(/\r?\n/)[0].trim() || null, error: null };
  }
  const r = await runProcess(config.git, ['-C', dir, 'describe', '--always', '--dirty'], { cwd: dir, timeoutMs: config.probeTimeoutMs, outputLimitChars: config.listOutputChars });
  return { dir, builtIn, available: true, version: r.exitCode === 0 ? r.stdout.trim() || null : null, error: null };
}

// args are allowlist constants (OPERATIONS, or the plan below); nothing from a request reaches them.
export async function runInstaller(config: Config, root: string, args: readonly string[], initGit: boolean, signal?: AbortSignal): Promise<ProcessResult> {
  const timing = { cwd: root, timeoutMs: config.diagnosticTimeoutMs, signal, outputLimitChars: config.outputLimitChars };
  // The kit's workflow reads git history; a plain folder becomes a repository first, with nothing committed.
  let prefix = '';
  if (initGit && !fs.existsSync(path.join(root, '.git'))) {
    const init = await runProcess(config.git, ['init', '--quiet', root], timing);
    if (init.outcome !== 'exited' || init.exitCode !== 0) return init;
    prefix = 'git init: the folder is now a git repository (nothing was committed).\n';
  }
  const installer = path.join(config.kitDir, INSTALLER);
  const invocation = process.platform === 'win32'
    ? { args: ['-NoProfile', '-NonInteractive', '-Command', `& { ${INSTALLER_COMMAND} }`, ...args], env: { ...minimalEnv(process.env, config.agentEnvBase), ...scriptPolicyEnv(config.pwsh), ACC_WORKFLOW_PWSH: config.pwsh, ACC_KIT_INSTALLER: installer, ACC_KIT_TARGET: root } }
    : { args: ['-NoProfile', '-NonInteractive', '-File', installer, '-Target', root, ...args], env: minimalEnv(process.env, config.agentEnvBase) };
  const result = await runProcess(config.pwsh, invocation.args, { ...timing, env: invocation.env, cwd: config.kitDir });
  return { ...result, stdout: prefix + result.stdout };
}

const planSchema = z.object({
  found: z.preprocess((v) => (v == null ? [] : Array.isArray(v) ? v : [v]), z.array(z.string())),
  archive: z.string(),
  dirty: z.preprocess((v) => (v == null ? [] : Array.isArray(v) ? v : [v]), z.array(z.string())),
  refusal: z.string().nullable(),
  // An earlier kit's installer sends neither.
  mentions: z.preprocess((v) => (v == null ? [] : Array.isArray(v) ? v : [v]), z.array(z.object({ file: z.string(), line: z.number(), path: z.string(), runs: z.boolean() }))),
  mentionsTotal: z.number().default(0),
});

// The installer is the one place that knows what an agent setup is, so the list shown is the list it will move.
export async function replacePlan(config: Config, root: string, signal?: AbortSignal): Promise<KitReplacePlan> {
  const r = await runInstaller(config, root, ['-Replace', '-Plan'], false, signal);
  let json: unknown;
  try { json = JSON.parse(r.stdout.slice(r.stdout.indexOf('{'))); } catch { json = undefined; }
  const parsed = r.outcome === 'exited' && r.exitCode === 0 ? planSchema.safeParse(json) : null;
  if (!parsed?.success) throw new Error(`The kit's installer could not list the agent setup here: ${(r.stderr || r.error || r.stdout).trim().slice(0, 500) || `exit ${r.exitCode}`}`);
  return parsed.data;
}

// install.ps1 -Replace ends with "archive <folder>/" when it moved anything.
export function archivedTo(stdout: string): string | null {
  return /^archive (\S.*?)\s*$/m.exec(stdout)?.[1] ?? null;
}
