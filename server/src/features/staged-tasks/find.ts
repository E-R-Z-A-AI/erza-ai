import fs from 'node:fs';
import path from 'node:path';
import { KIT_REF, KIT_TASK_DONE, type KitTaskView } from '../../../../contracts/board.ts';
import { listField, splitFrontmatter } from '../../shared/markdown.ts';
import { readText } from '../../shared/paths.ts';
import { needRefs } from '../tasks/index.ts';

export const STAGED_FILE = 'CONTRACT.planned.md';
export const OPEN_FILE = 'CONTRACT.md';

export interface StagedTask { ref: string; folder: string; state: string; needs: string[] }

function walk(dir: string, found: string[]): void {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isSymbolicLink()) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) { if (entry.name !== '_TEMPLATE' && entry.name !== KIT_TASK_DONE) walk(full, found); }
    else if (entry.name === STAGED_FILE) found.push(full);
  }
}

export function stagedTasks(root: string, fileChars: number, max: number): StagedTask[] {
  const tasks = path.join(root, '.agents', 'tasks');
  if (!fs.existsSync(tasks)) return [];
  const files: string[] = [];
  walk(tasks, files);
  return files.sort().slice(0, max).flatMap((file) => {
    const text = readText(root, file, fileChars);
    if (text === null || fs.lstatSync(file).nlink > 1) return [];
    const { fields } = splitFrontmatter(text);
    const ref = `${fields.scope ?? ''}/${fields.id ?? ''}`;
    if (!KIT_REF.test(ref)) return [];
    return [{ ref, folder: path.relative(root, path.dirname(file)).split(path.sep).join('/'), state: fields.state ?? 'unknown', needs: needRefs(fields.scope ?? '', listField(fields.needs)) }];
  });
}

// Draft means an owner decision is still open, so only a task that is ready on paper opens.
export function opensNow(t: StagedTask, find: (ref: string) => KitTaskView | null): boolean {
  return t.state === 'ready' && t.needs.length > 0 && t.needs.every((n) => find(n)?.state === KIT_TASK_DONE);
}
