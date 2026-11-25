import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { FoldersResponse } from '../../../../contracts/api.ts';
import { PathError } from '../../shared/paths.ts';

const DRIVE_LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';

function roots(): string[] {
  if (process.platform !== 'win32') return [path.parse(os.homedir()).root];
  return [...DRIVE_LETTERS].map((letter) => `${letter}:\\`).filter((drive) => fs.existsSync(drive));
}

const isFolder = (full: string): boolean => { try { return fs.statSync(full).isDirectory(); } catch { return false; } };

// Folder names only, one level at a time, and only where the owner asks to look.
export function listFolders(input: string | undefined, limit: number): FoldersResponse {
  let dir = input?.trim() || os.homedir();
  if (dir.includes('\0') || !path.isAbsolute(dir)) throw new PathError('The path must be absolute, for example D:\\work or /home/me.');
  // A location that does not exist yet opens at its nearest existing parent.
  while (!isFolder(dir) && path.dirname(dir) !== dir) dir = path.dirname(dir);
  let entries: fs.Dirent[];
  try {
    dir = fs.realpathSync.native(dir);
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch { throw new PathError(`The folder ${dir} cannot be read.`); }
  const hidden = (name: string) => Number(/^[.$]/.test(name));
  const names = entries
    .filter((e) => e.isDirectory() || (e.isSymbolicLink() && isFolder(path.join(dir, e.name))))
    .map((e) => e.name)
    .sort((a, b) => hidden(a) - hidden(b) || a.localeCompare(b));
  const parent = path.dirname(dir);
  return {
    path: dir,
    parent: parent === dir ? null : parent,
    home: os.homedir(),
    roots: roots(),
    folders: names.slice(0, limit).map((name) => ({ name, path: path.join(dir, name), git: fs.existsSync(path.join(dir, name, '.git')) })),
    truncated: names.length > limit,
  };
}
