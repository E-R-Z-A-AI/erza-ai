import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { Isolation } from '../../server/src/features/isolation/index.ts';
import { gitRunner } from '../../server/src/features/isolation/git.ts';
import { carryUncommitted } from '../../server/src/features/isolation/uncommitted.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { Store } from '../../server/src/shared/store.ts';
import { isolatedEnv } from '../support/app.ts';
import { plainRepo, tempDir } from '../support/fixture.ts';

const world = (limit?: number) => {
  const repo = plainRepo('iso-conc');
  const config = loadConfig({ ...isolatedEnv(tempDir('iso-conc-data')), ...(limit ? { ACC_ISOLATION_WORKTREE_LIMIT: String(limit) } : {}) });
  const isolation = new Isolation(config, new Store(config.dataDir));
  return { repo, config, isolation, project: { id: 'p', name: 'p', path: repo } as never };
};

describe('exclusive', () => {
  it('runs actions on one session one after another, and lets another session run alongside', async () => {
    const { isolation } = world();
    const log: string[] = [];
    const slow = (name: string, ms: number) => async () => { log.push(`${name}:start`); await new Promise((r) => setTimeout(r, ms)); log.push(`${name}:end`); };
    await Promise.all([isolation.exclusive('s', slow('a', 40)), isolation.exclusive('s', slow('b', 1)), isolation.exclusive('other', slow('c', 1))]);
    expect(log.indexOf('a:end')).toBeLessThan(log.indexOf('b:start'));
    expect(log.indexOf('c:end')).toBeLessThan(log.indexOf('a:end'));
  });

  it('keeps going after an action fails', async () => {
    const { isolation } = world();
    await expect(isolation.exclusive('s', async () => { throw new Error('first'); })).rejects.toThrow('first');
    expect(await isolation.exclusive('s', async () => 'second')).toBe('second');
  });
});

describe('release', () => {
  it('keeps the record when the copy could not be removed', async () => {
    const { isolation, project } = world();
    const made = await isolation.prepare(project, 'x');
    fs.writeFileSync(path.join(made.cwd, 'loose.txt'), 'uncommitted');
    await isolation.release(made.sessionId);
    expect(isolation.active().map((w) => w.sessionId)).toEqual([made.sessionId]);
    expect(fs.existsSync(made.cwd)).toBe(true);
  }, 60_000);
});

describe('throwaway copies', () => {
  it('count against the copy limit until released', async () => {
    const { isolation, project } = world(1);
    const copy = await isolation.throwaway(project);
    await expect(isolation.prepare(project, 'x')).rejects.toThrow(/limit is 1/);
    await copy.release();
    await copy.release();
    const made = await isolation.prepare(project, 'x');
    expect(made.sessionId).toBeTruthy();
  }, 60_000);
});

describe('carryUncommitted', () => {
  it('creates no folder outside the copy when a path runs through a link to elsewhere', async () => {
    const { repo, config, isolation, project } = world();
    const made = await isolation.prepare(project, 'x');
    const outside = tempDir('iso-outside');
    fs.symlinkSync(outside, path.join(made.cwd, 'out'), 'junction');
    fs.mkdirSync(path.join(repo, 'out/sub'), { recursive: true });
    fs.writeFileSync(path.join(repo, 'out/sub/new.txt'), 'x');
    const carried = await carryUncommitted(gitRunner(config), config, repo, made.cwd);
    expect(carried.left).toContain('out/sub/new.txt');
    expect(fs.readdirSync(outside)).toEqual([]);
  }, 60_000);
});
