import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = path.resolve(import.meta.dirname, '../..');
const files = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(path.join(dir, e.name)) : [path.join(dir, e.name)]));

describe('personas structure (AC-22)', () => {
  const owned = ['server/src/features/personas', 'web/src/features/personas'].flatMap((d) => files(path.join(ROOT, d))).filter((f) => /\.tsx?$/.test(f));

  it('no file passes 300 lines', () => {
    const long = owned.filter((f) => fs.readFileSync(f, 'utf8').split('\n').length > 300).map((f) => path.relative(ROOT, f));
    expect(long).toEqual([]);
  });

  it('the compiler reads no clock, randomness, environment, file or model', () => {
    const source = ['compile.ts', 'phrases.ts'].map((f) => fs.readFileSync(path.join(ROOT, 'server/src/features/personas/compiler', f), 'utf8')).join('\n');
    expect(source).not.toMatch(/Date\.|Math\.random|process\.env|node:fs|fetch\(|randomUUID/);
  });
});

describe('persona teams structure (spec 42 AC-21)', () => {
  const team = files(path.join(ROOT, 'server/src/features/team')).filter((f) => f.endsWith('.ts'));
  const agent = files(path.join(ROOT, 'server/src/features/workflows/nodes/agent')).filter((f) => f.endsWith('.ts'));
  const workflows = files(path.join(ROOT, 'server/src/features/workflows')).filter((f) => f.endsWith('.ts'));

  it('no file under nodes/agent or team passes 300 lines', () => {
    expect([...team, ...agent].filter((f) => fs.readFileSync(f, 'utf8').split('\n').length > 300).map((f) => path.relative(ROOT, f))).toEqual([]);
  });

  it('team and workflows import nothing from each other', () => {
    expect(team.filter((f) => /from '\.\.\/workflows\//.test(fs.readFileSync(f, 'utf8'))).map((f) => path.relative(ROOT, f))).toEqual([]);
    expect(workflows.filter((f) => /from '(\.\.\/)+team\//.test(fs.readFileSync(f, 'utf8'))).map((f) => path.relative(ROOT, f))).toEqual([]);
  });

  it('holds no literal team limit: they come from settings', () => {
    const source = [...team, ...agent, path.join(ROOT, 'server/src/features/workflows/team-routes.ts')].map((f) => fs.readFileSync(f, 'utf8')).join('\n');
    expect(source).not.toMatch(/MAX_ROUNDS|maxParallel: \d|budget: \d|budgetUsd: \d/);
  });
});

