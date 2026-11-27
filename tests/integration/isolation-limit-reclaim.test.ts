import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { copyFinished, copyLimitItems, Isolation } from '../../server/src/features/isolation/index.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { Store } from '../../server/src/shared/store.ts';
import { isolatedEnv } from '../support/app.ts';
import { git, plainRepo, tempDir } from '../support/fixture.ts';

function world(limit: number) {
  const repo = plainRepo('reclaim');
  const audits: string[] = [];
  const config = loadConfig({ ...isolatedEnv(tempDir('reclaim-data')), ACC_ISOLATION_WORKTREE_LIMIT: String(limit) });
  const isolation = new Isolation(config, new Store(config.dataDir), (r) => audits.push(r.action));
  const open = new Set<string>();
  isolation.reclaimWhen((w) => !open.has(w.sessionId));
  const project = { id: 'p', name: 'p', path: repo } as never;
  const copy = async (name: string, commit = false) => {
    const made = await isolation.prepare(project, name);
    if (commit) { fs.writeFileSync(path.join(made.cwd, `${name}.txt`), name); git(made.cwd, 'add', '-A'); git(made.cwd, 'commit', '-qm', name); }
    return made;
  };
  const states = () => isolation.active().map((w) => w.sessionId);
  return { repo, isolation, copy, open, audits, project, states };
}

describe('the copy limit reclaims only copies with nothing to lose', () => {
  it('discards a finished, merged, clean copy and then makes the new one', async () => {
    const w = world(2);
    const merged = await w.copy('merged', true);
    git(w.repo, 'merge', '--ff-only', w.isolation.active().find((c) => c.sessionId === merged.sessionId)!.branch);
    const other = await w.copy('other');
    const fresh = await w.isolation.prepare(w.project, 'fresh');
    expect(w.states()).not.toContain(merged.sessionId);
    expect(w.states()).toEqual(expect.arrayContaining([other.sessionId, fresh.sessionId]));
    expect(fs.existsSync(merged.cwd)).toBe(false);
    expect(w.audits).toContain('copy reclaimed at the limit');
  }, 90_000);

  it('never discards unmerged, dirty or still-running copies, and refuses with a list', async () => {
    const w = world(3);
    const unmerged = await w.copy('unmerged', true);
    const dirty = await w.copy('dirty');
    fs.writeFileSync(path.join(dirty.cwd, 'loose.txt'), 'keep me');
    const running = await w.copy('running');
    w.open.add(running.sessionId);
    await expect(w.isolation.prepare(w.project, 'blocked')).rejects.toThrow(/3 separate copies exist, the limit is 3\..*not merged.*uncommitted changes.*session has not finished/s);
    expect(w.states()).toEqual(expect.arrayContaining([unmerged.sessionId, dirty.sessionId, running.sessionId]));
    expect(fs.readFileSync(path.join(dirty.cwd, 'loose.txt'), 'utf8')).toBe('keep me');
    expect(w.audits).toContain('copy limit reached');
    const [item] = await copyLimitItems(w.isolation, 5);
    expect(item).toMatchObject({ kind: 'health', tone: 'bad' });
    expect(item!.detail).toContain('uncommitted changes');
  }, 90_000);

  it('reclaims nothing until the owner of the sessions says they are over', async () => {
    const config = loadConfig({ ...isolatedEnv(tempDir('reclaim-default')), ACC_ISOLATION_WORKTREE_LIMIT: '1' });
    const isolation = new Isolation(config, new Store(config.dataDir));
    const project = { id: 'p', name: 'p', path: plainRepo('reclaim-default') } as never;
    await isolation.prepare(project, 'a');
    await expect(isolation.prepare(project, 'b')).rejects.toThrow(/limit is 1/);
  }, 60_000);

  it('reclaims a merged clean item copy once the item run ended, while its parent run is still going', async () => {
    const w = world(2);
    const ended = new Set<string>();
    w.isolation.reclaimWhen(copyFinished({ runEnded: async (id) => ended.has(id), sessionEnded: () => true }));
    const item = async (runId: string, name: string) => w.isolation.prepare(w.project, name, undefined, false, runId);
    const done = await item('item-done', 'done');
    const going = await item('item-going', 'going');
    await expect(w.isolation.prepare(w.project, 'third')).rejects.toThrow(/limit is 2/);
    ended.add('item-done');
    const third = await w.isolation.prepare(w.project, 'third');
    expect(fs.existsSync(done.cwd)).toBe(false);
    expect(w.states()).toEqual(expect.arrayContaining([going.sessionId, third.sessionId]));
    expect(fs.existsSync(going.cwd)).toBe(true);
  }, 90_000);
});
