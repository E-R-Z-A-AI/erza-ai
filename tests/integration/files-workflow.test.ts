import fs from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import type { WorkflowDefinition, WorkflowVersion } from '../../contracts/workflows.ts';
import { PERSONAL_SCOPE, type Actor } from '../../server/src/features/access/index.ts';
import { DiskFileStore } from '../../server/src/features/files/index.ts';
import { ChildParseHost } from '../../server/src/features/files/extract/host.ts';
import { FileExtractor } from '../../server/src/features/files/extract/service.ts';
import { OwnRunner } from '../../server/src/features/workflows/engine/own/runner.ts';
import type { FileBindings, RuntimeBindings } from '../../server/src/features/workflows/engine/port.ts';
import { RunStore } from '../../server/src/features/workflows/engine/run-store.ts';
import { RunService } from '../../server/src/features/workflows/engine/service.ts';
import { celLanguage } from '../../server/src/features/workflows/expression/cel.ts';
import { DatabaseProviders } from '../../server/src/shared/infrastructure/database/index.ts';
import { tempDir } from '../support/fixture.ts';
import { docxFile } from '../support/file-fixtures.ts';
import { memoryFileStore } from '../support/memory-files.ts';

const LANG = celLanguage(2_000);
const OWNER: Actor = { id: 'owner', kind: 'person', instance: 'local' };
const edge = (from: string, to: string) => ({ from, fromPort: 'next', to, toPort: 'in' });
const def: WorkflowDefinition = {
  schemaVersion: 1, inputs: { type: 'object', properties: {} }, outputs: { type: 'object', properties: {} }, entry: 'start',
  state: { text: { schema: {}, reducer: 'last' } },
  nodes: [{ id: 'start', type: 'trigger.manual', config: {} }, { id: 'read', type: 'file.extract', config: { file: { lang: 'cel', src: 'inputs.file' }, format: 'text', output: 'text' } }, { id: 'end', type: 'flow.end', config: {} }],
  edges: [edge('start', 'read'), edge('read', 'end')],
};

const dbs: DatabaseProviders[] = [];
afterEach(async () => { await Promise.all(dbs.splice(0).map((d) => d.close())); });
const databases = () => { const d = new DatabaseProviders({ dataDir: tempDir('files-wf-db'), databaseUrl: process.env.ACC_TEST_POSTGRES_URL ?? '', databaseMaxConnections: 2 }); dbs.push(d); return d; };

async function run(files: FileBindings | undefined, input: Record<string, unknown>) {
  const runs = new RunStore({ databases: databases(), notify: () => {} });
  const engine = new OwnRunner({ runs, lang: LANG, limits: { leaseMs: 5_000, stepLimit: 50, stepTimeoutMs: 30_000, expressionSteps: 10_000, eventPage: 500 } });
  const bindings = { lang: LANG, gate: async () => null, ...(files ? { files } : {}) } as unknown as RuntimeBindings;
  const version: WorkflowVersion = { id: 'v1', workflowId: 'w1', number: 1, contentHash: 'h', definition: def, pins: [], publishedAt: new Date().toISOString(), publishedBy: 'person:owner' };
  const service = new RunService({ runs, engine, bindings, eventPage: 1_000, mayRunAs: (a, r) => r === a.id, versions: { workflow: async () => ({ scope: PERSONAL_SCOPE, publishedVersionId: 'v1' }), version: async () => version } });
  const id = await service.start({ workflowId: 'w1', input, scope: PERSONAL_SCOPE, actor: OWNER });
  for (let i = 0; i < 2_000; i++) {
    const s = await service.state(id, PERSONAL_SCOPE);
    if (['finished', 'failed'].includes(s.status)) { await engine.idle(); return s; }
    await new Promise((r) => setTimeout(r, 15));
  }
  throw new Error('The run did not end.');
}

describe('file steps in a run', () => {
  it('file.extract reads an uploaded Word file into state as fenced, untrusted text', async () => {
    const store = memoryFileStore();
    const extractor = new FileExtractor({ store, host: new ChildParseHost({ timeoutMs: 30_000, memoryMb: 256, outputChars: 1_000_000 }), limits: { chars: 10_000, maxPages: 5, minPageChars: 1, maxInflatedBytes: 1_000_000, maxZipEntries: 50, labelChars: 60 } });
    const file = store.add(PERSONAL_SCOPE, 'memo.docx', docxFile([{ text: 'Ship on Friday' }]));
    const files = { put: store.put, open: store.open, stat: store.stat, extract: (r: Parameters<typeof extractor.extract>[0]) => extractor.extract(r), convert: async () => { throw new Error('unused'); }, project: { read: async () => { throw new Error('unused'); }, write: async () => { throw new Error('unused'); } } } as unknown as FileBindings;
    const s = await run(files, { file });
    expect(s.status).toBe('finished');
    expect(s.values.text).toMatchObject({ text: 'Ship on Friday', untrusted: true, source: { kind: 'docx' } });
    expect((s.values.text as { fenced: string }).fenced).toContain('<untrusted-content source="memo.docx">');
    const foreign = memoryFileStore();
    const theirs = foreign.add({ kind: 'client', id: 'acme' }, 'x.docx', docxFile([{ text: 'no' }]));
    expect((await run(files, { file: theirs })).failure).toContain('There is no such file');
  }, 60_000);

  it('without the files binding the step fails with a plain reason, never falling back', async () => {
    expect((await run(undefined, {})).failure).toBe('read: Files are not available here.');
  });

  it('a removed run takes its stored files with it', async () => {
    const dir = tempDir('files-runs');
    const store = new DiskFileStore({ databases: databases(), dir, limits: { maxBytes: 1_000, maxTotalBytes: 10_000, maxPerRun: 5, retentionHours: 1, sweepMinutes: 10, types: ['txt'] } });
    const kept = await store.put(PERSONAL_SCOPE, 'k.txt', 'text/plain', new Response('keep').body!, { source: 'step', runId: 'run-keep' });
    await store.put(PERSONAL_SCOPE, 'g.txt', 'text/plain', new Response('go').body!, { source: 'step', runId: 'run-gone' });
    expect(await store.removeRuns(['run-gone'])).toBe(1);
    expect(fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile())).toHaveLength(1);
    expect((await store.stat(PERSONAL_SCOPE, kept.fileId)).name).toBe('k.txt');

    const removed: string[][] = [];
    const runs = new RunStore({ databases: databases(), removed: (ids) => removed.push(ids) });
    const { id } = await runs.create({ workflowId: 'w', versionId: 'v', adapter: 'own', input: {}, opts: { scope: PERSONAL_SCOPE, runAs: 'owner', trigger: null } });
    await runs.commit(id, { finish: { status: 'finished', output: {} } });
    expect(await runs.pruneFinished(new Date(Date.now() + 60_000).toISOString(), 10)).toBe(1);
    expect(removed).toEqual([[id]]);
  });
});
