import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = path.resolve(import.meta.dirname, '../..');
const LANE = ['server/src/features/board', 'web/src/features/work'];
const MAX_LINES = 300;

function files(d: string): string[] {
  return fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(path.join(d, e.name)) : /\.tsx?$/.test(e.name) ? [path.join(d, e.name)] : []));
}

describe('the board lane stays small and inside its feature (AC-12)', () => {
  const all = LANE.flatMap((d) => files(path.join(ROOT, d)));

  it('has no file over the line cap', () => {
    expect(all.filter((f) => fs.readFileSync(f, 'utf8').split('\n').length > MAX_LINES).map((f) => path.relative(ROOT, f))).toEqual([]);
  });

  it('imports another feature only through its index', () => {
    const bad = all.flatMap((f) => [...fs.readFileSync(f, 'utf8').matchAll(/from\s+'(\.[^']*features\/[^']+|\.\.\/[a-z-]+\/[^']+)'/g)]
      .map((m) => ({ f, to: path.resolve(path.dirname(f), m[1]) }))
      .filter(({ f: from, to }) => /\/features\//.test(to.split(path.sep).join('/')) && path.dirname(to) !== path.dirname(from) && path.basename(to, path.extname(to)) !== 'index' && !to.split(path.sep).join('/').endsWith('/index.ts'))
      .map(({ f: from, to }) => `${path.relative(ROOT, from)} -> ${path.relative(ROOT, to)}`));
    expect(bad).toEqual([]);
  });
});
