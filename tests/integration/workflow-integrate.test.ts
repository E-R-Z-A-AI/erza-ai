import { describe, expect, it } from 'vitest';
import { git } from '../support/fixture.ts';
import { integrateWorld, RUN_BRANCH } from '../support/integrate-repo.ts';

describe('git.integrate', () => {
  it('AC-24: check changes no ref; merge merges a clean branch into the run\'s branch; a conflict merges nothing and names the files; undo adds a revert commit', async () => {
    const w = integrateWorld();
    const start = w.ref(RUN_BRANCH);
    expect(await w.integrate(`${RUN_BRANCH}-a`, 'check')).toEqual({ outcome: 'clean', files: ['src/shared.txt'] });
    expect(w.ref(RUN_BRANCH)).toBe(start);

    expect(await w.integrate('item-a', 'merge')).toEqual({ outcome: 'merged', files: ['src/shared.txt'] });
    const merged = w.ref(RUN_BRANCH);
    expect(git(w.repo, 'rev-parse', `${merged}^1`, `${merged}^2`).trim().split(/\s+/)).toEqual([start, w.ref(`${RUN_BRANCH}-a`)]);

    expect(await w.integrate(`${RUN_BRANCH}-b`, 'merge')).toEqual({ outcome: 'conflict', files: ['src/shared.txt'] });
    expect(w.ref(RUN_BRANCH)).toBe(merged);

    expect(await w.integrate(`${RUN_BRANCH}-c`, 'merge')).toEqual({ outcome: 'merged', files: ['docs/c.txt'] });
    const both = w.ref(RUN_BRANCH);
    expect(await w.integrate(`${RUN_BRANCH}-a`, 'undo')).toEqual({ outcome: 'undone', files: ['src/shared.txt'] });
    const reverted = w.ref(RUN_BRANCH);
    expect(git(w.repo, 'rev-parse', `${reverted}^1`).trim()).toBe(both);
    expect(git(w.repo, 'log', '-1', '--format=%s', reverted).trim()).toBe(`Revert the merge of ${RUN_BRANCH}-a into ${RUN_BRANCH}`);
    expect(git(w.repo, 'ls-tree', '-r', '--name-only', reverted).split('\n')).toEqual(expect.arrayContaining(['docs/c.txt']));
    expect(git(w.repo, 'ls-tree', '-r', '--name-only', reverted).split('\n')).not.toContain('src/shared.txt');
    expect(w.audit.map((a) => a.action)).toEqual(['item integrated', 'integration conflict', 'item integrated', 'integration undone']);
  }, 60_000);

  it('AC-25: two runs integrating in one project never overlap; a lock not taken in time fails the step', async () => {
    let inside = 0;
    let most = 0;
    const slow = async () => { inside++; most = Math.max(most, inside); await new Promise((r) => setTimeout(r, 150)); inside--; return { outcome: 'clean' as const, files: [] }; };
    const w = integrateWorld({ integrate: slow, lockMs: 2_000 });
    await Promise.all([w.integrate('item-a', 'check'), w.integrate('item-b', 'check'), w.integrate('item-c', 'check')]);
    expect(most).toBe(1);

    const tight = integrateWorld({ integrate: slow, lockMs: 50 });
    const results = await Promise.allSettled([tight.integrate('item-a', 'check'), tight.integrate('item-c', 'check')]);
    expect(results[0].status).toBe('fulfilled');
    expect(results[1]).toMatchObject({ status: 'rejected', reason: { message: expect.stringContaining('ACC_WORKFLOW_INTEGRATE_LOCK_MS') } });
  }, 60_000);
});
