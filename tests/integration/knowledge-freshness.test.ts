import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { KnowledgeSearchResponse, Project } from '../../contracts/api.ts';
import { folderWatch } from '../../server/src/shared/folder-watch.ts';
import { perfCounts } from '../../server/src/shared/perf-counters.ts';
import { makeApp } from '../support/app.ts';
import { tempDir } from '../support/fixture.ts';

const count = (name: string) => perfCounts()[name] ?? 0;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function project(env: Record<string, string> = {}, dataDir = tempDir('kfresh-data')) {
  const app = makeApp({ ACC_ARTIFACT_WATCH: '1', ACC_ARTIFACT_CACHE_MS: '20', ...env }, [], dataDir);
  const made = (await app.json<{ project: Project }>('/api/projects', { method: 'POST', body: { name: 'Fresh' } })).body.project;
  const write = (rel: string, text: string) => { const file = path.join(made.path, rel); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
  const search = async (q: string) => (await app.json<KnowledgeSearchResponse>(`/api/projects/${made.id}/knowledge/search?q=${encodeURIComponent(q)}`)).body;
  const paths = async (q: string) => (await search(q)).hits.map((h) => h.path);
  return { app, made, write, search, paths, dataDir };
}

afterEach(() => { vi.restoreAllMocks(); folderWatch.configure({ enabled: false, max: 0, skip: [] }); });

describe('search over a watched project', () => {
  it('walks the folder and reads the index state no more while nothing changed', async () => {
    const { write, paths } = await project();
    write('notes/ledger.md', 'The ledger keeps every invoice.');
    expect(await paths('ledger invoice')).toEqual(['notes/ledger.md']);
    const walks = count('artifact-walk');
    const passes = count('sync-pass');
    for (let i = 0; i < 5; i++) { expect(await paths('ledger invoice')).toEqual(['notes/ledger.md']); await sleep(25); }
    expect(count('artifact-walk')).toBe(walks);
    expect(count('sync-pass')).toBe(passes);
  });

  it('finds text changed in place once the watch reports it', async () => {
    const { write, paths } = await project();
    write('a.md', 'Nothing here yet.');
    expect(await paths('zeppelin')).toEqual([]);
    write('a.md', 'The zeppelin is moored.');
    let found: string[] = [];
    for (let i = 0; i < 100 && !found.length; i++) { found = await paths('zeppelin'); if (!found.length) await sleep(20); }
    expect(found).toEqual(['a.md']);
  });

  it('finds files added, removed and renamed while the watch missed them', async () => {
    const { write, made, paths } = await project();
    vi.spyOn(folderWatch, 'generation').mockReturnValue(3);
    write('one.md', 'The walrus sleeps.');
    expect(await paths('walrus')).toEqual(['one.md']);
    write('two.md', 'Another walrus swims.');
    await sleep(30);
    expect((await paths('walrus')).sort()).toEqual(['one.md', 'two.md']);
    fs.rmSync(path.join(made.path, 'one.md'));
    await sleep(30);
    expect(await paths('walrus')).toEqual(['two.md']);
    fs.renameSync(path.join(made.path, 'two.md'), path.join(made.path, 'three.md'));
    await sleep(30);
    expect(await paths('walrus')).toEqual(['three.md']);
  });

  it('sees a change made while ERZA was not running', async () => {
    const first = await project();
    first.write('a.md', 'The heron waits.');
    expect(await first.paths('heron')).toEqual(['a.md']);
    first.write('a.md', 'The pelican waits.');
    const again = makeApp({ ACC_ARTIFACT_WATCH: '1', ACC_ARTIFACT_CACHE_MS: '20' }, [], first.dataDir);
    const hits = (await again.json<KnowledgeSearchResponse>(`/api/projects/${first.made.id}/knowledge/search?q=pelican`)).body.hits;
    expect(hits.map((h) => h.path)).toEqual(['a.md']);
  });

  it('shares one folder read between searches that arrive together', async () => {
    const { write, search } = await project();
    write('a.md', 'The otter dives.');
    await search('otter');
    write('b.md', 'The otter surfaces.');
    await sleep(40);
    const walks = count('artifact-walk');
    const passes = count('sync-pass');
    const all = await Promise.all(Array.from({ length: 8 }, () => search('otter')));
    expect(all.every((r) => r.hits.length === 2)).toBe(true);
    expect(count('sync-pass') - passes).toBe(1);
    expect(count('artifact-walk') - walks).toBe(1);
  });

  it('retries a file that could not be opened on the next search, without a change in the folder', async () => {
    const { write, paths } = await project();
    write('locked.md', 'The badger digs.');
    const real = fs.readFileSync;
    const spy = vi.spyOn(fs, 'readFileSync').mockImplementation(((file: fs.PathOrFileDescriptor, ...rest: unknown[]) => {
      if (String(file).endsWith('locked.md')) throw Object.assign(new Error('busy'), { code: 'EBUSY' });
      return (real as (...a: unknown[]) => unknown)(file, ...rest);
    }) as typeof fs.readFileSync);
    expect(await paths('badger')).toEqual([]);
    spy.mockRestore();
    expect(await paths('badger')).toEqual(['locked.md']);
  });
});
