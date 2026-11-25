import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ChildParseHost } from '../../server/src/features/files/extract/host.ts';
import { FileExtractor } from '../../server/src/features/files/extract/service.ts';
import { DocumentIngest, type IngestProject } from '../../server/src/features/files/ingest.ts';
import type { NodeContext } from '../../server/src/features/workflows/engine/steps.ts';
import { step } from '../../server/src/features/workflows/nodes/knowledge/ingest/step.ts';
import { docxFile } from '../support/file-fixtures.ts';
import { tempDir } from '../support/fixture.ts';
import { memoryFileStore } from '../support/memory-files.ts';

const ME = { kind: 'personal' as const, id: 'me' };
const signal = new AbortController().signal;

function world(index: (p: IngestProject) => Promise<unknown> = async () => ({})) {
  const roots = { research: tempDir('ingest-research'), code: tempDir('ingest-code') };
  const projects: Record<string, IngestProject> = { research: { id: 'research', name: 'Research', path: roots.research, kind: 'general' }, code: { id: 'code', name: 'Code', path: roots.code, kind: 'software' } };
  const store = memoryFileStore();
  const indexed: string[] = [];
  const extractor = new FileExtractor({ store, host: new ChildParseHost({ timeoutMs: 30_000, memoryMb: 256, outputChars: 1_000_000 }), limits: { chars: 10_000, maxPages: 5, minPageChars: 1, maxInflatedBytes: 1_000_000, maxZipEntries: 50, labelChars: 40 } });
  const ingest = new DocumentIngest({ store, extractor, projects: { get: (id) => projects[id] }, index: (p) => { indexed.push(p.id); return index(p); }, limits: { dir: 'ingested', waitMs: 200, documentTypes: ['md', 'pdf', 'docx'], maxDocumentBytes: 1_000 } });
  return { roots, store, ingest, indexed };
}

describe('knowledge.ingest (AC-27)', () => {
  it('writes a file as Markdown into the project documents and has the index read it; a second one gets a suffix', async () => {
    const w = world();
    const file = w.store.add(ME, 'Q3 plan.docx', docxFile([{ text: 'Launch in March', heading: 1 }]));
    const first = await w.ingest.ingest({ scope: ME, projectId: 'research', file, as: 'markdown', signal });
    expect(first).toMatchObject({ path: 'ingested/Q3 plan.md', indexed: 'queued' });
    expect(fs.readFileSync(path.join(w.roots.research, 'ingested', 'Q3 plan.md'), 'utf8')).toBe('# Launch in March');
    expect(w.indexed).toEqual(['research']);
    expect((await w.ingest.ingest({ scope: ME, projectId: 'research', file, as: 'markdown', signal })).path).toBe('ingested/Q3 plan-2.md');
    expect(fs.readFileSync(path.join(w.roots.research, 'ingested', 'Q3 plan.md'), 'utf8')).toBe('# Launch in March');
  }, 30_000);

  it('waits for the index when asked, and reports a failed index without losing the file', async () => {
    const done = world();
    expect((await done.ingest.ingest({ scope: ME, projectId: 'research', file: done.store.add(ME, 'a.md', '# a'), as: 'original', wait: true, signal })).indexed).toBe('done');
    const broken = world(async () => { throw new Error('No embedding model is set up.'); });
    const r = await broken.ingest.ingest({ scope: ME, projectId: 'research', file: broken.store.add(ME, 'b.md', '# b'), as: 'original', wait: true, signal });
    expect(r).toMatchObject({ indexed: 'failed', reason: 'No embedding model is set up.' });
    expect(fs.existsSync(path.join(broken.roots.research, r.path))).toBe(true);
  });

  it('refuses a software project, a client run, a type the index does not read and an oversized file', async () => {
    const w = world();
    const md = w.store.add(ME, 'a.md', '# a');
    await expect(w.ingest.ingest({ scope: ME, projectId: 'code', file: md, as: 'markdown', signal })).rejects.toThrow('software project');
    await expect(w.ingest.ingest({ scope: { kind: 'client', id: 'acme' }, projectId: 'research', file: md, as: 'markdown', signal })).rejects.toThrow('not a client');
    await expect(w.ingest.ingest({ scope: ME, projectId: 'research', file: w.store.add(ME, 'notes.txt', 'plain'), as: 'original', signal })).rejects.toThrow('does not read .txt');
    await expect(w.ingest.ingest({ scope: ME, projectId: 'research', file: w.store.add(ME, 'big.md', 'x'.repeat(2_000)), as: 'original', signal })).rejects.toThrow('larger than 1000 bytes');
    expect(fs.readdirSync(w.roots.code)).toEqual([]);
    expect(w.indexed).toEqual([]);
  });

  it('a web address is fetched through the HTTP binding with save, never a second fetch', async () => {
    const w = world();
    const fetched: unknown[] = [];
    const page = w.store.add(ME, 'page.md', '# From the web');
    const bindings = {
      http: async (req: unknown) => { fetched.push(req); return { status: 200, ok: true, headers: {}, body: page }; },
      files: { ingest: (r: Parameters<typeof w.ingest.ingest>[0]) => w.ingest.ingest(r) },
    };
    const node = { id: 'add', type: 'knowledge.ingest', config: { source: 'https://example.com/page.md', projectId: 'research', as: 'original', output: 'added' } };
    const out = await step.run({ node, bindings, run: { scope: ME }, request: { runId: 'r', nodeId: 'add' }, signal, evaluate: () => null } as unknown as NodeContext);
    expect(fetched).toEqual([expect.objectContaining({ method: 'GET', url: { literal: 'https://example.com/page.md' }, save: {} })]);
    expect((out as unknown as { writes: { added: { path: string } } }).writes.added.path).toBe('ingested/page.md');
  });
});
