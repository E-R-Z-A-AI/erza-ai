import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ArtifactIndex } from '../../server/src/features/artifacts/index.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { folderWatch } from '../../server/src/shared/folder-watch.ts';
import { perfCounts } from '../../server/src/shared/perf-counters.ts';
import { isolatedEnv } from '../support/app.ts';
import { tempDir } from '../support/fixture.ts';

const walks = () => perfCounts()['artifact-walk'] ?? 0;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function setup(env: Record<string, string> = {}) {
  const root = tempDir('fresh');
  fs.mkdirSync(path.join(root, 'docs'), { recursive: true });
  fs.writeFileSync(path.join(root, 'docs', 'a.md'), 'alpha');
  fs.writeFileSync(path.join(root, 'b.md'), 'beta');
  const config = loadConfig({ ...isolatedEnv(tempDir('fresh-data')), ACC_ARTIFACT_WATCH: '1', ACC_ARTIFACT_CACHE_MS: '20', ...env });
  folderWatch.configure({ enabled: config.artifactWatch, max: config.artifactWatchMax, skip: config.artifactSkipDirs });
  const index = new ArtifactIndex(config);
  const paths = () => index.files(root).files.map((f) => f.path).sort();
  return { root, index, paths };
}

// The watch is taken as having missed everything: what is left is the folder-time check and the max age.
const deaf = () => vi.spyOn(folderWatch, 'generation').mockReturnValue(7);

afterEach(() => { vi.restoreAllMocks(); folderWatch.configure({ enabled: false, max: 0, skip: [] }); });

describe('a watched folder scan', () => {
  it('is not walked again while nothing changed', async () => {
    const { paths } = setup();
    paths();
    const before = walks();
    for (let i = 0; i < 5; i++) { paths(); await sleep(25); }
    expect(walks()).toBe(before);
  });

  it('sees a file the watch reported changing', async () => {
    const { root, index } = setup();
    const size = () => index.files(root).files.find((f) => f.path === 'b.md')!.bytes;
    expect(size()).toBe(4);
    fs.writeFileSync(path.join(root, 'b.md'), 'beta and more');
    for (let i = 0; i < 100 && size() === 4; i++) await sleep(20);
    expect(size()).toBe(13);
  });

  it('finds a file added, removed or renamed while the watch missed it, from the folder times', async () => {
    const { root, paths } = setup();
    deaf();
    expect(paths()).toEqual(['b.md', 'docs/a.md']);
    fs.writeFileSync(path.join(root, 'docs', 'c.md'), 'gamma');
    await sleep(30);
    expect(paths()).toEqual(['b.md', 'docs/a.md', 'docs/c.md']);
    fs.rmSync(path.join(root, 'b.md'));
    await sleep(30);
    expect(paths()).toEqual(['docs/a.md', 'docs/c.md']);
    fs.renameSync(path.join(root, 'docs', 'a.md'), path.join(root, 'docs', 'z.md'));
    await sleep(30);
    expect(paths()).toEqual(['docs/c.md', 'docs/z.md']);
  });

  it('reads a file changed in place and missed by the watch once the max age passes', async () => {
    const { root, index } = setup({ ACC_ARTIFACT_MAX_AGE_MS: '150' });
    deaf();
    const size = () => index.files(root).files.find((f) => f.path === 'b.md')!.bytes;
    expect(size()).toBe(4);
    fs.writeFileSync(path.join(root, 'b.md'), 'beta and more');
    await sleep(160);
    expect(size()).toBe(13);
  });

  it('lists nothing once the folder moved away, and its contents again where it went', async () => {
    const { root, index, paths } = setup();
    expect(paths()).toHaveLength(2);
    const moved = `${root}-moved`;
    fs.renameSync(root, moved);
    await sleep(30);
    expect(paths()).toEqual([]);
    expect(index.files(moved).files).toHaveLength(2);
    fs.rmSync(moved, { recursive: true, force: true });
  });

  it('keeps the time-based reuse when watching is off', async () => {
    const { root, paths } = setup({ ACC_ARTIFACT_WATCH: '0' });
    paths();
    fs.writeFileSync(path.join(root, 'new.md'), 'n');
    await sleep(30);
    expect(paths()).toContain('new.md');
  });

  it('holds a cut-off scan of a very large folder without walking it again', async () => {
    const { root, paths } = setup({ ACC_ARTIFACT_SCAN_LIMIT: '50' });
    for (let i = 0; i < 200; i++) fs.writeFileSync(path.join(root, `f${i}.txt`), String(i));
    await sleep(50);
    expect(paths().length).toBeLessThanOrEqual(50);
    const before = walks();
    await sleep(30);
    paths();
    expect(walks()).toBe(before);
  });
});

describe('the folder watch', () => {
  it('stops watching a deleted folder instead of reporting it forever', async () => {
    const root = tempDir('gone');
    folderWatch.configure({ enabled: true, max: 4, skip: [] });
    expect(folderWatch.generation(root)).not.toBeNull();
    fs.rmSync(root, { recursive: true, force: true });
    await sleep(200);
    expect(folderWatch.generation(root)).toBeNull();
  });

  it('ignores changes inside folders the walk never enters', async () => {
    const root = tempDir('skip');
    fs.mkdirSync(path.join(root, 'node_modules', 'x'), { recursive: true });
    folderWatch.configure({ enabled: true, max: 4, skip: ['node_modules'] });
    const first = folderWatch.generation(root);
    fs.writeFileSync(path.join(root, 'node_modules', 'x', 'i.js'), '1');
    await sleep(150);
    expect(folderWatch.generation(root)).toBe(first);
    fs.writeFileSync(path.join(root, 'seen.md'), '1');
    for (let i = 0; i < 50 && folderWatch.generation(root) === first; i++) await sleep(20);
    expect(folderWatch.generation(root)).not.toBe(first);
  });
});
