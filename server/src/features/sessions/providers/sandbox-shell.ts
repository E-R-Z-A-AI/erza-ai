import { runProcess } from '../../../shared/process.ts';

// Still refused when a sandbox lets the shell run: they send data or work out of the project.
export const SANDBOXED_SHELL_DENY = ['git push', 'curl', 'wget', 'ssh', 'scp', 'sftp', 'nc'];

export interface DockerCheck { command: string; timeoutMs: number; cacheMs: number }

let held: { key: string; at: number; ok: Promise<boolean> } | null = null;

// Healthy means the daemon answers, not only that the program exists. Kept for cacheMs so a turn does not wait for it each time.
export function dockerHealthy({ command, timeoutMs, cacheMs }: DockerCheck): Promise<boolean> {
  if (held && held.key === command && Date.now() - held.at < cacheMs) return held.ok;
  const ok = runProcess(command, ['info', '--format', '{{.ServerVersion}}'], { cwd: process.cwd(), timeoutMs, outputLimitChars: 1_000 })
    .then((r) => r.outcome === 'exited' && r.exitCode === 0 && r.stdout.trim().length > 0);
  held = { key: command, at: Date.now(), ok };
  return ok;
}

export const resetDockerCheck = (): void => { held = null; };

export interface ShellChoice { sandbox: boolean; shell: boolean; note: string | null }

// The shell is offered only inside a sandbox that is confirmed to work; anything short of that keeps it denied, and an unhealthy Docker also drops a sandbox that would stop the CLI.
export function shellChoice(i: { requested: boolean; study?: boolean; dockerOk: boolean; policyReachable: boolean }): ShellChoice {
  if (!i.requested) return { sandbox: false, shell: false, note: null };
  if (!i.dockerOk) return { sandbox: false, shell: false, note: 'Docker is not answering, so the sandbox is off and the shell stays denied.' };
  if (i.study) return { sandbox: true, shell: false, note: null };
  if (!i.policyReachable) return { sandbox: true, shell: false, note: "The sandbox cannot be handed ERZA's policy files from a Windows path, so the shell stays denied." };
  return { sandbox: true, shell: true, note: null };
}
