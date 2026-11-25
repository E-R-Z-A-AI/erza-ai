import type { Config } from '../../../shared/config.ts';
import { runProcess } from '../../../shared/process.ts';

export interface Ignored { dirs: string[]; files: Set<string> }

// What git ignores in a repository, a folder ending in "/"; null outside one, or when git cannot tell in time.
export async function gitIgnored(config: Config, root: string): Promise<Ignored | null> {
  const r = await runProcess(config.git, ['-c', 'core.quotepath=off', 'ls-files', '-z', '--others', '--ignored', '--exclude-standard', '--directory'], { cwd: root, timeoutMs: config.probeTimeoutMs, outputLimitChars: config.outputLimitChars });
  if (r.outcome !== 'exited' || r.exitCode !== 0 || r.truncated) return null;
  const paths = r.stdout.split('\0').filter(Boolean);
  return { dirs: paths.filter((p) => p.endsWith('/')), files: new Set(paths.filter((p) => !p.endsWith('/'))) };
}

export const isIgnored = (file: string, ignored: Ignored | null): boolean => ignored !== null && (ignored.files.has(file) || ignored.dirs.some((d) => file.startsWith(d)));
