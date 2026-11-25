import { splitArgs, type Config } from '../../shared/config.ts';
import { dockerRunArgs } from './sandbox-args.ts';

export function sandboxedCommand(config: Config, name: string, worktree: string, cwd: string, command: string): { program: string; args: string[] } {
  const env = Object.fromEntries(Object.entries(process.env).filter(([n, v]) => v !== undefined && config.executorSandboxEnvAllow.some((a) => a.toUpperCase() === n.toUpperCase()))) as Record<string, string>;
  return {
    program: config.executorSandboxDocker,
    args: dockerRunArgs({
      image: config.executorSandboxImage, name, worktree, cwd,
      mountPath: config.executorSandboxMountPath, network: config.executorSandboxNetwork, user: config.executorSandboxUser,
      pidsLimit: config.executorSandboxPidsLimit, memory: config.executorSandboxMemory, cpus: config.executorSandboxCpus,
      tmpSize: config.executorSandboxTmpSize, env, shell: splitArgs(config.executorSandboxShell), command,
    }),
  };
}
