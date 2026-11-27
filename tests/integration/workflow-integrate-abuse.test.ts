import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { itemCopy } from '../../server/src/features/workflows/engine/item-copy.ts';
import { git } from '../support/fixture.ts';
import { integrateWorld, RUN_BRANCH } from '../support/integrate-repo.ts';

const SOURCE = path.resolve(import.meta.dirname, '../../server/src/features/isolation/integrate.ts');

function snapshot(repo: string): string {
  const files = git(repo, 'ls-files').split('\n').filter(Boolean).map((f) => `${f}:${createHash('sha256').update(fs.readFileSync(path.join(repo, f))).digest('hex')}`);
  return [git(repo, 'symbolic-ref', 'HEAD'), git(repo, 'rev-parse', 'HEAD'), git(repo, 'status', '--porcelain'), ...files].join('|');
}

describe('git.integrate abuse', () => {
  it('AC-S20: the person\'s checkout and branch are byte-identical before and after a run with merge; no call forces, resets or pushes', async () => {
    const w = integrateWorld();
    const before = snapshot(w.repo);
    await w.integrate('item-a', 'merge');
    await w.integrate('item-c', 'merge');
    await w.integrate('item-b', 'merge');
    await w.integrate('item-a', 'undo');
    expect(snapshot(w.repo)).toBe(before);
    const source = fs.readFileSync(SOURCE, 'utf8');
    for (const bad of [/'push'/, /'reset'/, /--force/, /'-f'/, /'checkout'/]) expect(source).not.toMatch(bad);
  }, 60_000);

  it('AC-S21: a copy folder taken from state or inputs is refused; a branch that is not a card branch of this run is refused', async () => {
    const w = integrateWorld();
    git(w.repo, 'branch', 'card/other-run-x', RUN_BRANCH);
    for (const name of ['main', 'card/other-run-x', `${RUN_BRANCH}-a/../../main`]) await expect(w.integrate(name, 'merge')).rejects.toThrow(/not the branch of an item of this run/);
    expect(w.audit.filter((a) => a.action === 'integration refused')).toHaveLength(3);

    const asked: unknown[] = [];
    const copy = itemCopy({
      runs: { get: async (id: string) => (id === 'item' ? { parentRunId: 'parent-run', input: { cwd: 'C:/elsewhere' }, vars: { copy: '/tmp/x' } } : { parentRunId: null }) as never },
      isolation: { prepare: async (...a: unknown[]) => { asked.push(a.slice(2)); return { sessionId: 's1', cwd: 'D:/copies/p-1' }; }, release: async () => {}, ofRuns: () => [] },
      prefix: 'card', segment: 'run', audit: () => {},
    });
    const project = { id: 'p', name: 'p', path: w.repo } as never;
    expect(await copy({ runId: 'item', project, item: { index: 0, label: null, parallel: true }, name: 'n' })).toMatchObject({ cwd: 'D:/copies/p-1', id: 's1' });
    expect(asked).toEqual([[{ branch: 'card/run-parent-r-item', from: 'card/run-parent-r' }, false, 'item']]);
    await expect(copy({ runId: 'orphan', project, item: { index: 0, label: null, parallel: true }, name: 'n' })).rejects.toThrow(/needs the run that started the item/);
  }, 60_000);

  it('a merge releases the item copy; a check, a conflict or an undo does not', async () => {
    const released: string[] = [];
    const w = integrateWorld({ releaseMerged: async (id: string) => { released.push(id); return 1; } });
    await w.integrate('item-a', 'check');
    await w.integrate('item-b', 'merge');
    await w.integrate('item-a', 'merge');
    await w.integrate('item-b', 'undo');
    expect(released).toEqual(['item-b']);
  }, 60_000);
});
