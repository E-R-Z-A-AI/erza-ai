import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { readTaskDetails } from '../../server/src/features/tasks/index.ts';

const roots: string[] = [];
afterEach(() => { for (const r of roots.splice(0)) fs.rmSync(r, { recursive: true, force: true }); });

function project(files: Record<string, string>): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'acc-tasks-'));
  roots.push(root);
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), text);
  }
  return root;
}

const frontmatter = (extra = '') => `---\nid: T-001\nscope: S-001\ntitle: t\nstate: active\n${extra}---\n\n## Goal\nx\n`;

test('writes and accept come from contract.json for a kit 2.0 task', () => {
  const root = project({
    '.agents/tasks/S-001-a/T-001-b/CONTRACT.md': frontmatter(),
    '.agents/tasks/S-001-a/T-001-b/contract.json': JSON.stringify({ writes: ['docs/**'], accept: ['node check.js'], updates_docs: [] }),
  });
  const [task] = readTaskDetails(root, 100000);
  expect(task.writes).toEqual(['docs/**']);
  expect(task.accept).toEqual(['node check.js']);
});

test('an older contract keeps writes in the frontmatter and accept in a block', () => {
  const root = project({ '.agents/tasks/S-001-a/T-001-b/CONTRACT.md': `${frontmatter('writes: [src/a/**]\n')}\n\`\`\`accept\nnpm test\n\`\`\`\n` });
  const [task] = readTaskDetails(root, 100000);
  expect(task.writes).toEqual(['src/a/**']);
  expect(task.accept).toEqual(['npm test']);
});

test('a broken contract.json falls back to the contract text', () => {
  const root = project({ '.agents/tasks/S-001-a/T-001-b/CONTRACT.md': frontmatter('writes: [x/**]\n'), '.agents/tasks/S-001-a/T-001-b/contract.json': '{nope' });
  expect(readTaskDetails(root, 100000)[0].writes).toEqual(['x/**']);
});
