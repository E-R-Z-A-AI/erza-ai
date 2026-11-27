import fs from 'node:fs';
import path from 'node:path';
import type { Config } from '../../shared/config.ts';
import { isWithin } from '../../shared/paths.ts';
import { isProtected } from '../sessions/index.ts';
import type { Git } from './git.ts';

const CHUNK = 100;

export interface Seeded { files: number; bytes: number; dirs: string[]; left: string[] }

const slash = (p: string) => p.split(path.sep).join('/');

function findDirs(config: Config, repo: string): string[] {
  const names = new Set(config.isolationSeedDirs);
  const skip = new Set(config.isolationSeedSkipDirs);
  const found: string[] = [];
  const walk = (dir: string, depth: number) => {
    let entries: fs.Dirent[];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (!e.isDirectory() || e.isSymbolicLink()) continue;
      if (names.has(e.name)) found.push(path.join(dir, e.name));
      else if (depth < config.isolationSeedDepth && !skip.has(e.name)) walk(path.join(dir, e.name), depth + 1);
    }
  };
  walk(repo, 0);
  return found;
}

function plainFiles(config: Config, repo: string, dir: string): { rel: string; size: number }[] {
  const out: { rel: string; size: number }[] = [];
  const walk = (d: string) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const full = path.join(d, e.name);
      if (e.isDirectory()) walk(full);
      else if (e.isFile()) { const rel = path.relative(repo, full); if (!isProtected(rel, repo, config.protectedPaths)) out.push({ rel, size: fs.statSync(full).size }); }
    }
  };
  walk(dir);
  return out;
}

// Build outputs git ignores, from the main checkout into a fresh copy, so its first build is not a cold one.
// Only listed folder names, only what git ignores, no links and no protected files; a folder over the limits stays out whole.
export async function seedBuildOutputs(git: Git, config: Config, repo: string, copy: string): Promise<Seeded> {
  const out: Seeded = { files: 0, bytes: 0, dirs: [], left: [] };
  if (!config.isolationSeedDirs.length) return out;
  const candidates = findDirs(config, repo).map((d) => slash(path.relative(repo, d)));
  if (!candidates.length) return out;
  const ignored = new Set<string>();
  for (let i = 0; i < candidates.length; i += CHUNK) {
    const checked = await git(repo, ['check-ignore', '--', ...candidates.slice(i, i + CHUNK).map((d) => `${d}/`)]);
    for (const line of checked.stdout.split(/\r?\n/)) if (line) ignored.add(line.replace(/\/$/, ''));
  }
  const realCopy = fs.realpathSync(copy);
  for (const rel of candidates) {
    if (!ignored.has(rel)) { out.left.push(rel); continue; }
    const files = plainFiles(config, repo, path.join(repo, rel));
    const bytes = files.reduce((n, f) => n + f.size, 0);
    if (out.files + files.length > config.isolationSeedMaxFiles || out.bytes + bytes > config.isolationSeedMaxBytes) { out.left.push(rel); continue; }
    for (const f of files) {
      const to = path.join(copy, f.rel);
      fs.mkdirSync(path.dirname(to), { recursive: true });
      if (!isWithin(realCopy, fs.realpathSync(path.dirname(to)))) continue;
      const from = path.join(repo, f.rel);
      fs.copyFileSync(from, to, fs.constants.COPYFILE_EXCL | fs.constants.COPYFILE_FICLONE);
      const { atime, mtime } = fs.statSync(from);
      fs.utimesSync(to, atime, mtime);
    }
    out.files += files.length;
    out.bytes += bytes;
    out.dirs.push(rel);
  }
  return out;
}
