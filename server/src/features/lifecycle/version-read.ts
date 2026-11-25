import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Config } from '../../shared/config.ts';
import { runProcess } from '../../shared/process.ts';
import { readBuildStamp } from './build-stamp.ts';
import { buildState } from './checks.ts';
import { lockDiffers, type Dependencies, type History, type Snapshot } from './version.ts';

export type Git = (args: string[]) => Promise<string | null>;

export const gitIn = (config: Config, root: string): Git => async (args) => {
  const r = await runProcess(config.git, args, { cwd: root, timeoutMs: config.probeTimeoutMs, outputLimitChars: config.outputLimitChars });
  return r.outcome === 'exited' && r.exitCode === 0 ? r.stdout : null;
};

const mtime = (file: string) => { try { const s = fs.statSync(file); return `${s.mtimeMs}:${s.size}`; } catch { return 'gone'; } };

// The listed paths with their times and sizes, so editing an already-changed file changes the fingerprint too.
function fingerprint(root: string, porcelain: string): string {
  const lines = porcelain.split('\n').filter(Boolean);
  if (!lines.length) return '';
  const hash = createHash('sha1');
  for (const line of lines) hash.update(`${line}\0${mtime(path.join(root, line.slice(3).split(' -> ').pop()!.replace(/^"|"$/g, '')))}\n`);
  return hash.digest('hex');
}

export async function readSnapshot(config: Config, root: string, git: Git): Promise<Snapshot> {
  const build = readBuildStamp(config.webDist);
  const head = (await git(['rev-parse', 'HEAD']))?.trim() || null;
  const staleFiles = buildState(root, config.webDist) !== 'fresh';
  if (!head) return { git: false, commit: null, subject: null, dirty: false, fingerprint: '', build, pageStale: staleFiles };
  const [subject, status] = await Promise.all([git(['log', '-1', '--format=%s']), git(['status', '--porcelain', '--untracked-files=no'])]);
  const kept = (status ?? '').split('\n').filter((l) => !config.updateIgnoredPaths.some((p) => l.slice(3).replace(/^"/, '').startsWith(p))).join('\n');
  const print = fingerprint(root, kept);
  return { git: true, commit: head, subject: subject?.trim() || null, dirty: print !== '', fingerprint: print, build, pageStale: staleFiles || build?.commit !== head };
}

export async function readHistory(git: Git, from: string | null, to: string | null, limit: number): Promise<History> {
  if (!from || !to || from === to) return { ahead: 0, behind: 0, shown: [] };
  const counts = (await git(['rev-list', '--left-right', '--count', `${from}...${to}`]))?.trim().split(/\s+/).map(Number);
  if (!counts || counts.length !== 2 || counts.some(Number.isNaN)) return { ahead: null, behind: null, shown: [] };
  const [behind, ahead] = counts;
  const log = ahead > 0 && behind === 0 ? await git(['log', '--format=%h%x09%s', '-n', String(limit), `${from}..${to}`]) : null;
  const shown = (log ?? '').split('\n').filter(Boolean).map((l) => { const [hash, ...rest] = l.split('\t'); return { hash, subject: rest.join('\t') }; });
  return { ahead, behind, shown };
}

let lockCache: { key: string; value: Dependencies } | null = null;

// npm writes node_modules/.package-lock.json as it installs; without it there is no honest answer.
export function readDependencies(root: string): Dependencies {
  const lock = path.join(root, 'package-lock.json');
  const installed = path.join(root, 'node_modules', '.package-lock.json');
  const key = `${root}|${mtime(lock)}|${mtime(installed)}`;
  if (lockCache?.key === key) return lockCache.value;
  let value: Dependencies;
  try {
    const read = (file: string) => (JSON.parse(fs.readFileSync(file, 'utf8')) as { packages?: Record<string, { version?: string; optional?: boolean }> }).packages ?? {};
    value = lockDiffers(read(lock), read(installed)) ? 'changed' : 'same';
  } catch { value = 'unknown'; }
  lockCache = { key, value };
  return value;
}
