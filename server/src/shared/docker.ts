import type { Config } from './config.ts';
import { runProcess } from './process.ts';

export function hostEnv(config: Config): NodeJS.ProcessEnv {
  const wanted = new Set(['PATH', 'PATHEXT', 'SYSTEMROOT', 'WINDIR', 'COMSPEC', 'USERPROFILE', 'HOME', 'APPDATA', 'DOCKER_HOST', 'DOCKER_CONTEXT', 'DOCKER_CONFIG'].concat(config.executorEnvAllow).map((n) => n.toUpperCase()));
  return Object.fromEntries(Object.entries(process.env).filter(([n, v]) => v !== undefined && wanted.has(n.toUpperCase())));
}

const docker = (config: Config, args: string[], cwd: string) =>
  runProcess(config.executorSandboxDocker, args, { cwd, timeoutMs: config.executorSandboxHealthTimeoutMs, outputLimitChars: config.executorResultChars, env: hostEnv(config) });

// Null when docker answers and the image is there; otherwise why a sandboxed command cannot run.
export async function sandboxProblem(config: Config): Promise<string | null> {
  if (config.executorSandbox !== 'docker') return 'ACC_EXECUTOR_SANDBOX is not docker.';
  const cwd = process.cwd();
  const up = await docker(config, ['version', '--format', '{{.Server.Version}}'], cwd);
  if (up.outcome !== 'exited' || up.exitCode !== 0) return `Docker is not reachable (${config.executorSandboxDocker}); ERZA does not start it.`;
  const image = await docker(config, ['image', 'inspect', '--format', '{{.Id}}', config.executorSandboxImage], cwd);
  if (image.outcome !== 'exited' || image.exitCode !== 0) return `The sandbox image ${config.executorSandboxImage} is not present; run: docker pull ${config.executorSandboxImage}`;
  return null;
}

// Killing the docker client does not stop the container.
export async function removeContainer(config: Config, name: string): Promise<void> {
  await docker(config, ['rm', '-f', name], process.cwd());
}
