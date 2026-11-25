import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseInlineArm, resolveArms } from '../support/context-bench-arms.ts';
import { ParentCheckout, parentCases, stripNamedFiles, wordCount } from '../support/context-bench-parent.ts';
import { charsToFirstRight, type Arm, pairedInterval, recallAt, score } from '../support/context-bench-score.ts';
import { git, plainRepo, tempDir } from '../support/fixture.ts';

describe('stripNamedFiles', () => {
  it('removes the changed files by path, by name and without extension', () => {
    const q = 'Fix the ranking in server/src/features/knowledge/search/rank.ts so rank.ts keeps ties, see server/src/features/knowledge/search/rank';
    const out = stripNamedFiles(q, ['server/src/features/knowledge/search/rank.ts']);
    expect(out).toBe('Fix the ranking in so keeps ties, see');
  });

  it('removes path-like tokens that are not among the changed files and keeps ordinary slashes', () => {
    const out = stripNamedFiles('Move helpers from web/src/shared/ui.tsx into a client/server split and update README.md', []);
    expect(out).toBe('Move helpers from into a client/server split and update');
  });

  it('keeps words that only share a stem with a file and drops empty backtick pairs', () => {
    const out = stripNamedFiles('Teach `config.ts` about the config layer', ['config.ts']);
    expect(out).toBe('Teach about the config layer');
    expect(wordCount(out)).toBe(5);
  });

  it('keeps each line and Arabic text', () => {
    expect(stripNamedFiles('أضف تصدير في export.ts\nand tests', ['export.ts'])).toBe('أضف تصدير في\nand tests');
  });
});

describe('charsToFirstRight', () => {
  const sizes: Record<string, number> = { a: 100, b: 2000, c: 30, d: 5 };
  const size = (f: string) => sizes[f] ?? 0;

  it('sums the files above the first right one and that one', () => {
    expect(charsToFirstRight(['a', 'b', 'c', 'd'], ['c', 'd'], size)).toEqual({ chars: 2130, found: true });
  });

  it('counts the whole list as read when nothing in it is right', () => {
    expect(charsToFirstRight(['a', 'b'], ['z'], size)).toEqual({ chars: 2100, found: false });
  });

  it('feeds median, p90 and the miss share of a score', () => {
    const cases = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((i) => ({ id: String(i), date: '', query: '', relevant: ['hit'] }));
    const arm: Arm = new Map(cases.map((c, i) => [c.id, { files: i < 9 ? ['pad', 'hit'] : ['pad', 'pad', 'pad'], ms: 1, chars: 0 }]));
    const s = score(cases, arm, (f) => (f === 'pad' ? 1000 : 10));
    expect(s.firstP50).toBe(1010);
    expect(s.firstP90).toBe(3000);
    expect(s.missed).toBeCloseTo(0.1);
    expect(s.r3).toBe(0.9);
  });
});

describe('hit share and the interval between two arms', () => {
  const cases = Array.from({ length: 40 }, (_, i) => ({ id: `c${i}`, date: '', query: '', relevant: ['right.ts', 'also.ts'] }));
  const arm = (files: (i: number) => string[]): Arm => new Map(cases.map((c, i) => [c.id, { files: files(i), ms: 1, chars: 1 }]));

  it('counts a case as a hit when any right file is in the first k, where recall counts each file', () => {
    const s = score(cases, arm((i) => (i < 10 ? ['right.ts', 'x.ts'] : ['x.ts', 'y.ts', 'z.ts', 'also.ts'])));
    expect(s.h1).toBe(0.25);
    expect(s.h3).toBe(0.25);
    expect(s.h10).toBe(1);
    expect(s.r3).toBe(0.125);
  });

  it('holds 0 when two arms differ on no case, and stays above 0 when one finds more on most', () => {
    const base = arm(() => ['x.ts', 'right.ts']);
    const same = pairedInterval(cases, base, arm(() => ['right.ts', 'x.ts']), (c, a) => recallAt(c, a, 3));
    expect(same).toEqual({ diff: 0, low: 0, high: 0 });
    const better = pairedInterval(cases, base, arm((i) => (i < 30 ? ['right.ts', 'also.ts'] : ['x.ts', 'right.ts'])), (c, a) => recallAt(c, a, 3));
    expect(better.diff).toBeCloseTo(0.375, 3);
    expect(better.low).toBeGreaterThan(0);
    expect(better.high).toBeLessThanOrEqual(0.5);
    expect(pairedInterval(cases, base, arm((i) => (i < 30 ? ['right.ts', 'also.ts'] : ['x.ts', 'right.ts'])), (c, a) => recallAt(c, a, 3))).toEqual(better);
  });
});

describe('arm definitions', () => {
  it('parses inline arms and the embeddings switch', () => {
    expect(parseInlineArm('x:ACC_A=1,ACC_B=two,embeddings=on')).toEqual({ name: 'x', env: { ACC_A: '1', ACC_B: 'two' }, embeddings: true });
    expect(() => parseInlineArm('x:oops')).toThrow(/KEY=VALUE/);
  });

  it('resolves presets, file arms and inline arms by name and rejects unknown ones', () => {
    const dir = tempDir('bench-arms');
    fs.writeFileSync(path.join(dir, 'arms.json'), JSON.stringify([{ name: 'filearm', env: { K: 'v' } }]));
    const arms = resolveArms(['words', 'filearm', 'inline'], [path.join(dir, 'arms.json')], ['inline:ACC_C=3']);
    expect(arms.map((a) => a.name)).toEqual(['words', 'filearm', 'inline']);
    expect(() => resolveArms(['nope'], [], [])).toThrow(/unknown arm/);
  });
});

describe('parent cases and checkout', () => {
  const commit = (root: string, message: string, files: Record<string, string | null>) => {
    for (const [f, text] of Object.entries(files)) {
      const full = path.join(root, f);
      if (text === null) { git(root, 'rm', '-q', f); continue; }
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(full, text);
      git(root, 'add', f);
    }
    git(root, 'commit', '-qm', message);
    return git(root, 'rev-parse', 'HEAD').trim();
  };

  function history() {
    const root = plainRepo('bench-history');
    const c1 = commit(root, 'Add the first module with its notes', { 'src/a.ts': 'one', 'notes.md': 'n' });
    const c2 = commit(root, 'Rewrite the module a.ts and drop the notes file', { 'src/a.ts': 'two two', 'notes.md': null, 'src/b.ts': 'new' });
    const c3 = commit(root, 'Only add another brand new file here', { 'src/c.ts': 'c' });
    const c4 = commit(root, 'wip', { 'src/a.ts': 'three' });
    return { root, c1, c2, c3, c4 };
  }

  it('keeps commits with a parent that change an existing file and drops add-only, noise and root commits', () => {
    const { root, c1, c2 } = history();
    const cases = parentCases(root, 50, 8);
    expect(cases.map((c) => c.id)).toEqual([c2]);
    expect(cases[0].parent).toBe(c1);
    expect(cases[0].changed.map((c) => `${c.status}:${c.path}`).sort()).toEqual(['A:src/b.ts', 'D:notes.md', 'M:src/a.ts']);
  });

  it('drops commits that change more files than allowed', () => {
    const { root } = history();
    expect(parentCases(root, 50, 2)).toEqual([]);
  });

  it('moves one scratch clone between parents, removing and restoring files, and skips a repeated move', () => {
    const { root, c1, c2, c3 } = history();
    const before = git(root, 'status', '--porcelain') + git(root, 'rev-parse', 'HEAD');
    const tree = new ParentCheckout(root, path.join(tempDir('bench-tree'), 'tree'));
    expect(tree.moveTo(c1)).toBe(true);
    expect(fs.readFileSync(path.join(tree.dir, 'src/a.ts'), 'utf8')).toBe('one');
    expect(fs.existsSync(path.join(tree.dir, 'notes.md'))).toBe(true);
    expect(tree.sizeOf('src/a.ts')).toBe(3);
    expect(tree.moveTo(c1)).toBe(false);
    expect(tree.moveTo(c2)).toBe(true);
    expect(fs.existsSync(path.join(tree.dir, 'notes.md'))).toBe(false);
    expect(fs.existsSync(path.join(tree.dir, 'src/b.ts'))).toBe(true);
    expect(tree.moveTo(c3)).toBe(true);
    expect(tree.moveTo(c1)).toBe(true);
    expect(fs.existsSync(path.join(tree.dir, 'src/b.ts'))).toBe(false);
    expect(tree.moves).toBe(4);
    expect(tree.sizeOf('missing')).toBe(0);
    expect(git(root, 'status', '--porcelain') + git(root, 'rev-parse', 'HEAD')).toBe(before);
    tree.dispose();
    expect(fs.existsSync(tree.dir)).toBe(false);
  });
});
