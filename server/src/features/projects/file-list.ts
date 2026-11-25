import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { isWithin, resolveInside } from '../../shared/paths.ts';
import { runProcess } from '../../shared/process.ts';

export interface ListedFile { path: string; size: number; changedAt: string; hash: string | null }
export interface FileListQuery { folder: string; pattern?: string; exclude?: string[]; changedSince?: string }
export interface FileListOptions { filesMax: number; hashBytes: number; ignore: readonly string[]; sensitive: (root: string, relative: string) => boolean; git: { command: string; timeoutMs: number; outputLimitChars: number } }

const posix = (p: string) => p.split(path.sep).join('/');

// Paths git does not ignore, relative to root; null when the folder is not in a git work tree.
async function gitPaths(root: string, folder: string, o: FileListOptions): Promise<string[] | null> {
  const r = await runProcess(o.git.command, ['ls-files', '--cached', '--others', '--exclude-standard', '-z', '--', folder], { cwd: root, timeoutMs: o.git.timeoutMs, outputLimitChars: o.git.outputLimitChars });
  if (r.outcome === 'not-found') return null;
  if (r.outcome !== 'exited') throw new Error(`git could not list the folder (${r.outcome}).`);
  if (r.exitCode === 128) return null;
  if (r.exitCode !== 0) throw new Error('git could not list the folder.');
  if (r.truncated) throw new Error(`The folder lists more files than ${o.filesMax}, the most a step lists.`);
  return [...new Set(r.stdout.split('\0').filter(Boolean))];
}

function walk(root: string, dir: string, ignore: readonly string[], out: string[]): void {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (ignore.includes(e.name) || e.isSymbolicLink()) continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walk(root, full, ignore, out);
    else if (e.isFile()) out.push(posix(path.relative(root, full)));
  }
}

// Paths, sizes, times and hashes of a project folder, never contents; ignored, sensitive and linked files and anything outside the root are left out.
export async function listProjectFiles(root: string, q: FileListQuery, o: FileListOptions): Promise<ListedFile[]> {
  const base = resolveInside(root, q.folder);
  if (!fs.statSync(base, { throwIfNoEntry: false })?.isDirectory()) throw new Error(`The project has no folder ${q.folder}.`);
  const since = q.changedSince === undefined ? null : Date.parse(q.changedSince);
  if (since !== null && Number.isNaN(since)) throw new Error('"Changed since" is not a date and time.');
  const folder = posix(path.relative(root, base)) || '.';
  let candidates = await gitPaths(root, folder, o);
  if (!candidates) { candidates = []; walk(root, base, o.ignore, candidates); }
  const realRoot = fs.realpathSync.native(root);
  const kept: { rel: string; stat: fs.Stats }[] = [];
  for (const rel of candidates) {
    if (rel.split('/').some((part) => o.ignore.includes(part)) || o.sensitive(root, rel)) continue;
    const full = path.join(root, rel);
    if (!isWithin(base, full)) continue;
    const stat = fs.lstatSync(full, { throwIfNoEntry: false });
    if (!stat?.isFile()) continue;
    try { if (!isWithin(realRoot, fs.realpathSync.native(full))) continue; } catch { continue; }
    const inFolder = posix(path.relative(base, full));
    if (q.pattern && !path.matchesGlob(inFolder, q.pattern)) continue;
    if (q.exclude?.some((g) => path.matchesGlob(inFolder.toLowerCase(), g.toLowerCase()) || path.matchesGlob(path.posix.basename(inFolder).toLowerCase(), g.toLowerCase()))) continue;
    if (since !== null && stat.mtimeMs <= since) continue;
    kept.push({ rel, stat });
  }
  if (kept.length > o.filesMax) throw new Error(`The folder has ${kept.length} files, more than ${o.filesMax}, the most a step lists.`);
  return kept.sort((a, b) => a.rel.localeCompare(b.rel)).map(({ rel, stat }) => ({
    path: rel, size: stat.size, changedAt: stat.mtime.toISOString(),
    hash: stat.size <= o.hashBytes ? createHash('sha256').update(fs.readFileSync(path.join(root, rel))).digest('hex') : null,
  }));
}
