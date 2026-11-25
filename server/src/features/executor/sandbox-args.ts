import path from 'node:path';

export interface SandboxRun {
  image: string;
  name: string;
  worktree: string;
  cwd: string;
  mountPath: string;
  network: string;
  user: string;
  pidsLimit: number;
  memory: string;
  cpus: string;
  tmpSize: string;
  env: Record<string, string>;
  shell: string[];
  command: string;
}

export function containerCwd(worktree: string, cwd: string, mountPath: string): string {
  const rel = path.relative(worktree, cwd);
  if (rel.startsWith('..') || path.isAbsolute(rel)) throw new Error(`${cwd} is outside the worktree.`);
  return path.posix.join(mountPath, ...rel.split(path.sep).filter(Boolean));
}

export type Hardening = Pick<SandboxRun, 'network' | 'user' | 'pidsLimit' | 'memory' | 'cpus' | 'tmpSize'>;

export function hardeningArgs(r: Hardening): string[] {
  return [
    '--network', r.network,
    '--user', r.user,
    '--cap-drop', 'ALL',
    '--security-opt', 'no-new-privileges',
    '--pids-limit', String(r.pidsLimit),
    '--memory', r.memory,
    '--cpus', r.cpus,
    '--read-only',
    '--tmpfs', `/tmp:rw,noexec,nosuid,size=${r.tmpSize}`,
  ];
}

// --mount splits on commas, so a path holding one could add an option.
export function bindMount(src: string, dst: string, readOnly: boolean): string[] {
  if (src.includes(',')) throw new Error('The path holds a comma, which docker cannot mount safely.');
  return ['--mount', `type=bind,src=${src},dst=${dst}${readOnly ? ',readonly' : ''}`];
}

export function dockerRunArgs(r: SandboxRun): string[] {
  if (r.worktree.includes(',')) throw new Error('The worktree path holds a comma, which docker cannot mount safely.');
  return [
    'run', '--rm', '--name', r.name,
    ...hardeningArgs(r),
    ...bindMount(r.worktree, r.mountPath, false),
    '--workdir', containerCwd(r.worktree, r.cwd, r.mountPath),
    ...Object.entries({ HOME: '/tmp', ...r.env }).flatMap(([k, v]) => ['--env', `${k}=${v}`]),
    r.image, ...r.shell, r.command,
  ];
}
