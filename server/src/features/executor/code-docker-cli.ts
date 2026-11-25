import { spawn } from 'node:child_process';
import type { Config } from '../../shared/config.ts';
import { hostEnv } from '../../shared/docker.ts';

export function docker(config: Config, args: string[]): Promise<{ code: number | null; out: string }> {
  return new Promise((resolve) => {
    let out = '';
    const child = spawn(config.executorSandboxDocker, args, { env: hostEnv(config), stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { out += d; });
    child.on('error', (e) => resolve({ code: null, out: e.message }));
    child.on('close', (code) => resolve({ code, out }));
  });
}

// "rm -f" answers at once when docker's own --rm removal is already under way; wait until the container is really gone.
export async function removeContainer(config: Config, name: string): Promise<void> {
  await docker(config, ['rm', '-f', name]);
  const until = Date.now() + config.executorSandboxRemoveWaitMs;
  while (Date.now() < until) {
    const left = await docker(config, ['ps', '-aq', '--filter', `name=^${name}$`]);
    if (left.code !== 0 || !left.out.trim()) return;
    await new Promise((r) => setTimeout(r, 100));
  }
}
