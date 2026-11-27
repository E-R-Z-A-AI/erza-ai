import fs from 'node:fs';
import path from 'node:path';
import type { Config } from '../../shared/config.ts';
import { HttpError } from '../../shared/http.ts';
import { isWithin } from '../../shared/paths.ts';
import { isProtected } from '../sessions/index.ts';
import { ok, said, type Git } from './git.ts';

export interface Carried { copied: number; left: string[] }

const names = (out: string) => out.split('\0').filter(Boolean);

// Tracked changes against HEAD (staged or not, deletions too) plus new files; .gitignore keeps ignored files out.
async function changedPaths(git: Git, repo: string): Promise<string[]> {
  const [tracked, added] = await Promise.all([git(repo, ['diff', '--name-only', '--no-renames', '-z', 'HEAD']), git(repo, ['ls-files', '--others', '--exclude-standard', '-z'])]);
  if (!ok(tracked) || !ok(added)) throw new HttpError(`The uncommitted changes could not be read: ${said(ok(tracked) ? added : tracked)}`, 500);
  return [...new Set([...names(tracked.stdout), ...names(added.stdout)])];
}

// Protected files (secrets, keys, hooks), links, folders and oversized files stay behind and are reported.
export async function carryUncommitted(git: Git, config: Config, repo: string, copy: string): Promise<Carried> {
  const all = await changedPaths(git, repo);
  if (all.length > config.isolationCarryMaxFiles) throw new HttpError(`${all.length} uncommitted files is more than a copy takes over (${config.isolationCarryMaxFiles}). Commit some first, or start without them.`, 409);
  const realCopy = fs.realpathSync(copy);
  const out: Carried = { copied: 0, left: [] };
  for (const rel of all) {
    const from = path.join(repo, rel);
    const to = path.join(copy, rel);
    if (path.isAbsolute(rel) || rel.split(/[\\/]/).includes('..') || isProtected(rel, repo, config.protectedPaths)) { out.left.push(rel); continue; }
    const stat = fs.lstatSync(from, { throwIfNoEntry: false });
    if (stat && (!stat.isFile() || stat.size > config.isolationCarryFileBytes)) { out.left.push(rel); continue; }
    const parent = path.dirname(to);
    let probe = parent;
    while (!fs.existsSync(probe)) probe = path.dirname(probe);
    if (!isWithin(realCopy, fs.realpathSync(probe))) { out.left.push(rel); continue; }
    if (stat) fs.mkdirSync(parent, { recursive: true });
    else if (!fs.existsSync(parent)) continue;
    if (stat) fs.copyFileSync(from, to); else fs.rmSync(to, { force: true });
    out.copied++;
  }
  return out;
}
