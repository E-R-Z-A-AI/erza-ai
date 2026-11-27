import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { Isolation } from '../../server/src/features/isolation/index.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { Store } from '../../server/src/shared/store.ts';
import { isolatedEnv } from '../support/app.ts';
import { git, plainRepo, tempDir } from '../support/fixture.ts';

const RUN = 'card/run-abc';

async function world() {
  const repo = plainRepo('release-merged');
  git(repo, 'branch', RUN);
  const config = loadConfig(isolatedEnv(tempDir('release-merged-data')));
  const isolation = new Isolation(config, new Store(config.dataDir));
  const project = { id: 'p', name: 'p', path: repo } as never;
  const item = async (id: string) => {
    const made = await isolation.prepare(project, id, { branch: `${RUN}-${id}`, from: RUN }, false, id);
    fs.writeFileSync(path.join(made.cwd, `${id}.txt`), id);
    git(made.cwd, 'add', '-A');
    git(made.cwd, 'commit', '-qm', id);
    return made;
  };
  const stateOf = (id: string) => isolation.ofRuns([id])[0]?.state;
  return { repo, isolation, item, stateOf };
}

describe('releaseMerged', () => {
  it('removes the folder and frees the slot once the branch is inside the run branch, keeping the branch', async () => {
    const w = await world();
    const a = await w.item('a');
    const b = await w.item('b');
    git(w.repo, 'branch', '-f', RUN, `${RUN}-a`);
    expect(await w.isolation.releaseMerged('a', RUN)).toBe(1);
    expect(fs.existsSync(a.cwd)).toBe(false);
    expect(w.stateOf('a')).toBe('merged');
    expect(git(w.repo, 'rev-parse', '--verify', `${RUN}-a`)).toBeTruthy();
    expect(w.isolation.active().map((c) => c.runId)).toEqual(['b']);
    expect(fs.existsSync(b.cwd)).toBe(true);
  }, 60_000);

  it('keeps a copy whose commits are not in the run branch, and one with uncommitted changes', async () => {
    const w = await world();
    const a = await w.item('a');
    expect(await w.isolation.releaseMerged('a', RUN)).toBe(0);
    expect(fs.existsSync(a.cwd)).toBe(true);
    git(w.repo, 'branch', '-f', RUN, `${RUN}-a`);
    fs.writeFileSync(path.join(a.cwd, 'loose.txt'), 'not committed');
    expect(await w.isolation.releaseMerged('a', RUN)).toBe(0);
    expect(w.stateOf('a')).toBe('active');
    expect(fs.readFileSync(path.join(a.cwd, 'loose.txt'), 'utf8')).toBe('not committed');
  }, 60_000);
});
