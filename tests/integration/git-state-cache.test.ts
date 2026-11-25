import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { readGitState } from '../../server/src/features/projects/index.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { folderWatch } from '../../server/src/shared/folder-watch.ts';
import { perfCounts } from '../../server/src/shared/perf-counters.ts';
import { isolatedEnv } from '../support/app.ts';
import { git, plainRepo, tempDir } from '../support/fixture.ts';

const reads = () => perfCounts()['git-read'] ?? 0;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function setup(env: Record<string, string> = {}) {
  const config = loadConfig({ ...isolatedEnv(tempDir('gcache-data')), ACC_ARTIFACT_WATCH: '1', ACC_GIT_CACHE_MS: '1', ...env });
  folderWatch.configure({ enabled: config.artifactWatch, max: config.artifactWatchMax, skip: config.artifactSkipDirs });
  return config;
}

async function settle<T>(read: () => Promise<T>, ok: (v: T) => boolean): Promise<T> {
  let v = await read();
  for (let i = 0; i < 100 && !ok(v); i++) { await sleep(20); v = await read(); }
  return v;
}

afterEach(() => folderWatch.configure({ enabled: false, max: 0, skip: [] }));

describe('git state of a watched project', () => {
  it('is read once while nothing changes, and again when a file or a commit changes it', async () => {
    const config = setup();
    const repo = plainRepo('gcache');
    const read = () => readGitState(config, repo);
    expect((await read()).changedFiles).toBe(0);
    const before = reads();
    for (let i = 0; i < 5; i++) { await sleep(5); expect((await read()).changedFiles).toBe(0); }
    expect(reads()).toBe(before);

    fs.writeFileSync(path.join(repo, 'README.md'), '# changed\n');
    expect((await settle(read, (s) => s.changedFiles === 1)).changedFiles).toBe(1);

    const head = (await read()).head!.hash;
    git(repo, 'commit', '-qam', 'second');
    const moved = await settle(read, (s) => s.head?.hash !== head);
    expect(moved.head?.subject).toBe('second');
    expect(moved.changedFiles).toBe(0);
  });

  it('is read again after the max age even when nothing seems to change', async () => {
    const config = setup({ ACC_GIT_MAX_AGE_MS: '50' });
    const repo = plainRepo('gcache-age');
    await readGitState(config, repo);
    const before = reads();
    await sleep(60);
    await readGitState(config, repo);
    expect(reads()).toBe(before + 1);
  });

  it('is reused only for the short cache when the folder is not watched', async () => {
    const config = setup({ ACC_ARTIFACT_WATCH: '0' });
    const repo = plainRepo('gcache-off');
    await readGitState(config, repo);
    const before = reads();
    await sleep(5);
    await readGitState(config, repo);
    expect(reads()).toBe(before + 1);
  });
});
