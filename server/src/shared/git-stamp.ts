import fs from 'node:fs';
import path from 'node:path';
import { folderWatch } from './folder-watch.ts';

// What a status read depends on, cheaply: the folder watch's count for the working tree, and the times of git's HEAD,
// index and HEAD log (moved by a commit, checkout, reset, pull or stage). null when the folder is not watched.
// A folder with no .git yet is stamped with zero times, so a git init moves the stamp.
export function gitStamp(folder: string, root: string | null): string | null {
  const generation = folderWatch.generation(folder);
  if (generation === null) return null;
  const base = root ?? folder;
  let gitDir = path.join(base, '.git');
  try {
    if (fs.statSync(gitDir).isFile()) {
      const pointer = /^gitdir:\s*(.+)$/m.exec(fs.readFileSync(gitDir, 'utf8'));
      if (!pointer) return null;
      gitDir = path.resolve(base, pointer[1].trim());
    }
  } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') return null; }
  const times = ['HEAD', 'index', path.join('logs', 'HEAD')].map((f) => { try { return fs.statSync(path.join(gitDir, f)).mtimeMs; } catch { return 0; } });
  return `${generation}|${times.join('|')}`;
}
