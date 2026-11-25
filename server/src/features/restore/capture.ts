import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Config } from '../../shared/config.ts';
import { caseInsensitiveFs, isWithin } from '../../shared/paths.ts';
import { ensureStore, ok, said, storeFile, storeGit, type StoreGit } from './git.ts';

export type Captured = { tree: string; git: StoreGit } | { skipped: string };

const same = (a: string, b: string) => (caseInsensitiveFs ? a.toLowerCase() === b.toLowerCase() : a === b);
const mb = (n: number) => `${Math.ceil(n / 1e6).toLocaleString()} MB`;
const escapeIgnore = (p: string) => p.replace(/[\\*?[\]!#]/g, '\\$&').replace(/ $/, '\\ ');
export const projectKey = (projectId: string): string => Buffer.from(projectId).toString('hex');

export function refusedFolder(root: string): string | null {
  const resolved = path.resolve(root);
  if (same(path.parse(resolved).root, resolved)) return `${resolved} is the root of a drive.`;
  if (same(resolved, path.resolve(os.homedir()))) return `${resolved} is your home folder.`;
  return null;
}

// Nested repositories and folders that link out of the project are left out and named in the exclude file,
// so git records neither; the limits are checked on what git would actually take.
async function scan(config: Config, root: string, git: StoreGit): Promise<{ left: string[] } | { skipped: string }> {
  const listed = await git(['ls-files', '-z', '--cached', '--others', '--exclude-standard']);
  if (listed.outcome === 'not-found') return { skipped: `git was not found ('${config.git}').` };
  if (!ok(listed)) return { skipped: `git could not list the folder: ${said(listed)}` };
  if (listed.truncated) return { skipped: `The folder holds more files than ERZA lists for a restore point (over ACC_RESTORE_MAX_FILES=${config.restoreMaxFiles}).` };
  const realRoot = await fs.promises.realpath(root);
  const insideDir = new Map<string, Promise<boolean>>();
  const inside = (dir: string): Promise<boolean> => {
    if (dir === '.') return Promise.resolve(true);
    let held = insideDir.get(dir);
    if (!held) {
      held = fs.promises.realpath(path.join(root, dir)).then((real) => isWithin(realRoot, real) && inside(path.posix.dirname(dir)), () => false);
      insideDir.set(dir, held);
    }
    return held;
  };
  const left = new Set<string>();
  const paths = [...new Set(listed.stdout.split('\0').filter(Boolean))];
  let files = 0;
  let bytes = 0;
  let skipped: string | null = null;
  let next = 0;
  // Async and a bounded number at a time: thousands of synchronous stats would hold up every request meanwhile.
  const worker = async () => {
    while (!skipped && next < paths.length) {
      const rel = paths[next++];
      if (rel.endsWith('/')) { left.add(rel.slice(0, -1)); continue; }
      const dir = path.posix.dirname(rel);
      if (!(await inside(dir))) { left.add(dir); continue; }
      const stat = await fs.promises.lstat(path.join(root, rel)).catch(() => null);
      if (!stat || skipped) continue;
      if (stat.size > config.restoreMaxFileBytes && stat.isFile()) skipped = `${rel} is ${mb(stat.size)}, over the single-file limit of ${mb(config.restoreMaxFileBytes)} (ACC_RESTORE_MAX_FILE_BYTES).`;
      files++;
      bytes += stat.isFile() ? stat.size : 0;
      if (files > config.restoreMaxFiles) skipped ??= `The folder holds more than ${config.restoreMaxFiles.toLocaleString()} files (ACC_RESTORE_MAX_FILES).`;
      if (bytes > config.restoreMaxBytes) skipped ??= `The folder holds more than ${mb(config.restoreMaxBytes)} (ACC_RESTORE_MAX_BYTES).`;
    }
  };
  await Promise.all(Array.from({ length: config.restoreScanConcurrency }, worker));
  return skipped ? { skipped } : { left: [...left].sort() };
}

// The folder's tree with these files in it even where an ignore rule hides them now, built on a copy of the index so
// later captures still follow the ignore rules.
export async function treeWith(config: Config, projectId: string, root: string, files: string[]): Promise<string | null> {
  const key = projectKey(projectId);
  const index = storeFile(config, 'tmp', `${key}.index`);
  const list = storeFile(config, 'tmp', `${key}.forced`);
  fs.mkdirSync(path.dirname(index), { recursive: true });
  fs.copyFileSync(storeFile(config, 'index', key), index);
  fs.writeFileSync(list, files.join('\0') + '\0');
  try {
    const git = storeGit(config, { root, index, excludes: storeFile(config, 'exclude', key) });
    const added = await git(['-c', 'core.bigFileThreshold=1', 'add', '-f', `--pathspec-from-file=${list}`, '--pathspec-file-nul']);
    const tree = ok(added) ? await git(['write-tree']) : added;
    return ok(tree) ? tree.stdout.trim() : null;
  } finally {
    fs.rmSync(index, { force: true });
    fs.rmSync(list, { force: true });
  }
}

// Writes the folder as it is now into the store and returns its tree; the project folder is only read.
export async function capture(config: Config, projectId: string, root: string): Promise<Captured> {
  const refused = refusedFolder(root);
  if (refused) return { skipped: `${refused} Restore points are not taken there.` };
  if (!fs.existsSync(root)) return { skipped: 'The project folder is missing.' };
  if (isWithin(path.resolve(root), storeFile(config))) return { skipped: `The restore point store (${storeFile(config)}) is inside this project. Set ACC_RESTORE_DIR to a folder outside it.` };
  const failed = await ensureStore(config);
  if (failed) return { skipped: failed.outcome === 'not-found' ? `git was not found ('${config.git}').` : `The restore point store could not be made: ${said(failed)}` };
  const key = projectKey(projectId);
  const index = storeFile(config, 'index', key);
  const excludes = storeFile(config, 'exclude', key);
  fs.mkdirSync(path.dirname(index), { recursive: true });
  fs.mkdirSync(path.dirname(excludes), { recursive: true });
  const base = config.restoreSkipDirs.map((d) => `${escapeIgnore(d)}/\n`).join('');
  fs.writeFileSync(`${excludes}.base`, base);
  const scanned = await scan(config, root, storeGit(config, { root, index, excludes: `${excludes}.base` }));
  if ('skipped' in scanned) return scanned;
  const full = base + scanned.left.map((p) => `/${escapeIgnore(p)}/\n`).join('');
  // A changed exclude list starts a fresh index: entries git already tracks would otherwise stay in.
  if (!fs.existsSync(excludes) || fs.readFileSync(excludes, 'utf8') !== full) { fs.writeFileSync(excludes, full); fs.rmSync(index, { force: true }); }
  const git = storeGit(config, { root, index, excludes });
  // An index can name objects a gc pruned since; starting it afresh once recovers.
  for (let attempt = 0; ; attempt++) {
    // Every file counts as big here only, so git streams them into one pack instead of thousands of loose object files.
    const added = await git(['-c', 'core.bigFileThreshold=1', 'add', '-A']);
    const tree = ok(added) ? await git(['write-tree']) : added;
    if (ok(tree)) return { tree: tree.stdout.trim(), git };
    if (attempt) return { skipped: `git could not read the folder: ${said(tree)}` };
    fs.rmSync(index, { force: true });
  }
}
