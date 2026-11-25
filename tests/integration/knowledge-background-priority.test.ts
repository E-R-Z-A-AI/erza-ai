import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ArtifactIndex } from '../../server/src/features/artifacts/index.ts';
import { KnowledgeSearch } from '../../server/src/features/knowledge/index.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { isolatedEnv } from '../support/app.ts';
import { tempDir } from '../support/fixture.ts';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('background indexing', () => {
  it('waits between batches while a search of the person is being answered, and finishes after it', async () => {
    const config = loadConfig({ ...isolatedEnv(tempDir('kprio-data')), ACC_KNOWLEDGE_INDEX_BATCH: '5', ACC_KNOWLEDGE_BACKGROUND_YIELD_MS: '30000' });
    const big = { id: 'big', path: tempDir('kprio-big') };
    const small = { id: 'small', path: tempDir('kprio-small') };
    for (let i = 0; i < 200; i++) fs.writeFileSync(path.join(big.path, `n${i}.md`), `Note ${i} about the harbour.`);
    fs.writeFileSync(path.join(small.path, 'a.md'), 'The lighthouse keeper.');
    let release!: () => void;
    const held = new Promise<void>((r) => { release = r; });
    const search = new KnowledgeSearch(config, new ArtifactIndex(config), { embeddings: () => null, ocr: () => null, transcriber: () => null });
    // A request of the person's held open, as a slow model answer would hold it.
    const person = (search as unknown as { forPerson: <T>(run: () => Promise<T>) => Promise<T> }).forPerson.bind(search);
    await search.reindex(small);

    let indexed = false;
    const background = search.reindex(big, true).then(() => { indexed = true; });
    while (!search.progress('big')) await sleep(2);
    const asked = person(async () => { await held; return search.search(small, 'lighthouse keeper', 5, []); });
    await sleep(100);
    const paused = search.progress('big')!.done;
    await sleep(300);
    expect(search.progress('big')!.done).toBe(paused);
    expect(indexed).toBe(false);

    release();
    expect((await asked).hits.map((h) => h.path)).toEqual(['a.md']);
    await background;
    expect(search.state('big').files).toBe(200);
  });
});
