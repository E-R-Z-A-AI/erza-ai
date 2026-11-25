import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const WORKFLOWS = path.resolve(import.meta.dirname, '../../server/src/features/workflows');
const PROJECT_NODES = path.join(WORKFLOWS, 'nodes/project');
const files = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(path.join(dir, e.name)) : e.name.endsWith('.ts') ? [path.join(dir, e.name)] : []));

describe('the project nodes keep the structure rules', () => {
  it('AC-18: no file under nodes/project passes 300 lines, and none holds a literal limit or folder name', () => {
    for (const f of files(PROJECT_NODES)) {
      const text = fs.readFileSync(f, 'utf8');
      expect(text.split('\n').length, f).toBeLessThanOrEqual(300);
      if (!/(step|shared)\.ts$/.test(f)) continue;
      expect(text, f).not.toMatch(/process\.env|ACC_|\.agents\/specs/);
      expect(text.replace(/\.(max|min)\(\d+\)/g, ''), f).not.toMatch(/\b\d{2,}\b/);
    }
  });

  it('AC-18: workflows imports nothing of board, tasks or isolation but their index.ts', () => {
    const reach = /from '((?:\.\.\/)+(board|tasks|isolation)\/[^']+)'/g;
    for (const f of files(WORKFLOWS)) {
      for (const m of fs.readFileSync(f, 'utf8').matchAll(reach)) expect(m[1].endsWith(`${m[2]}/index.ts`), `${path.relative(WORKFLOWS, f)} imports ${m[1]}`).toBe(true);
    }
  });
});
