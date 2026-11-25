import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { WorkflowDefinition, WorkflowVersion } from '../../contracts/workflows.ts';
import { PERSONAL_SCOPE, type Actor } from '../../server/src/features/access/index.ts';
import { ProjectFileAccess } from '../../server/src/features/files/project-files.ts';
import { OwnRunner } from '../../server/src/features/workflows/engine/own/runner.ts';
import type { FileBindings, RuntimeBindings } from '../../server/src/features/workflows/engine/port.ts';
import { RunStore } from '../../server/src/features/workflows/engine/run-store.ts';
import { RunService } from '../../server/src/features/workflows/engine/service.ts';
import { celLanguage } from '../../server/src/features/workflows/expression/cel.ts';
import { validateWorkflow } from '../../server/src/features/workflows/validate.ts';
import { DatabaseProviders } from '../../server/src/shared/infrastructure/database/index.ts';
import { tempDir } from '../support/fixture.ts';
import { memoryFileStore } from '../support/memory-files.ts';

const LANG = celLanguage(2_000);
const OWNER: Actor = { id: 'owner', kind: 'person', instance: 'local' };
const edge = (from: string, to: string, fromPort = 'next') => ({ from, fromPort, to, toPort: 'in' });
const def = (overwrite: boolean): WorkflowDefinition => ({
  schemaVersion: 1, inputs: { type: 'object', properties: {} }, outputs: { type: 'object', properties: {} }, entry: 'start',
  state: { saved: { schema: {}, reducer: 'last' } },
  nodes: [
    { id: 'start', type: 'trigger.manual', config: {} },
    { id: 'save', type: 'file.write', config: { projectId: 'p', folder: 'erza-output', name: 'report.md', file: { lang: 'cel', src: 'inputs.file' }, overwrite, output: 'saved' } },
    { id: 'end', type: 'flow.end', config: {} },
  ],
  edges: [edge('start', 'save'), edge('save', 'end'), ...(overwrite ? [edge('save', 'end', 'rejected')] : [])],
});

const dbs: DatabaseProviders[] = [];
afterEach(async () => { await Promise.all(dbs.splice(0).map((d) => d.close())); });

async function world(overwrite: boolean) {
  const root = tempDir('overwrite-proj');
  fs.mkdirSync(path.join(root, 'erza-output'));
  const target = path.join(root, 'erza-output', 'report.md');
  fs.writeFileSync(target, 'the person wrote this');
  const store = memoryFileStore();
  const project = new ProjectFileAccess({ store, projects: { get: () => ({ path: root, kind: 'general' }) }, limits: { maxBytes: 10_000, writeDir: 'erza-output', protectedDirs: ['.git'] }, protects: () => false });
  const files = { put: store.put, open: store.open, stat: store.stat, extract: async () => { throw new Error('unused'); }, convert: async () => { throw new Error('unused'); }, project } as unknown as FileBindings;
  const databases = new DatabaseProviders({ dataDir: tempDir('overwrite-db'), databaseUrl: process.env.ACC_TEST_POSTGRES_URL ?? '', databaseMaxConnections: 2 });
  dbs.push(databases);
  const runs = new RunStore({ databases, notify: () => {} });
  const engine = new OwnRunner({ runs, lang: LANG, limits: { leaseMs: 5_000, stepLimit: 50, stepTimeoutMs: 10_000, expressionSteps: 10_000, eventPage: 500 } });
  const version: WorkflowVersion = { id: 'v1', workflowId: 'w1', number: 1, contentHash: 'h', definition: def(overwrite), pins: [], publishedAt: new Date().toISOString(), publishedBy: 'person:owner' };
  const service = new RunService({ runs, engine, bindings: { lang: LANG, gate: async () => null, files } as unknown as RuntimeBindings, eventPage: 1_000, mayRunAs: (a, r) => r === a.id, versions: { workflow: async () => ({ scope: PERSONAL_SCOPE, publishedVersionId: 'v1' }), version: async () => version } });
  const id = await service.start({ workflowId: 'w1', input: { file: store.add(PERSONAL_SCOPE, 'report.md', '# new report') }, scope: PERSONAL_SCOPE, actor: OWNER, trigger: { kind: 'schedule', id: 'nightly' } });
  const until = async (states: string[]) => {
    for (let i = 0; i < 1_000; i++) { const s = await service.state(id, PERSONAL_SCOPE); if (states.includes(s.status)) return s; await new Promise((r) => setTimeout(r, 15)); }
    throw new Error('The run did not settle.');
  };
  return { id, service, engine, target, until };
}

describe('an overwrite by a file step needs a person', () => {
  it('an unattended run waits in the Inbox with a delete risk and writes nothing until approved', async () => {
    const w = await world(true);
    const waiting = await w.until(['waiting', 'finished', 'failed']);
    expect(waiting.status).toBe('waiting');
    expect(waiting.openInterrupts).toHaveLength(1);
    expect(waiting.openInterrupts[0]).toMatchObject({ nodeId: 'save', risk: 'delete', allowed: ['approve', 'reject'] });
    expect(fs.readFileSync(w.target, 'utf8')).toBe('the person wrote this');
    await w.service.answer(w.id, PERSONAL_SCOPE, waiting.openInterrupts[0].id, 'approve', undefined, OWNER);
    const done = await w.until(['finished', 'failed']);
    expect(done.status).toBe('finished');
    expect(fs.readFileSync(w.target, 'utf8')).toBe('# new report');
    await w.engine.idle();
  });

  it('a declined overwrite leaves the file as it was', async () => {
    const w = await world(true);
    const waiting = await w.until(['waiting']);
    await w.service.answer(w.id, PERSONAL_SCOPE, waiting.openInterrupts[0].id, 'reject', undefined, OWNER);
    await w.until(['finished', 'failed']);
    expect(fs.readFileSync(w.target, 'utf8')).toBe('the person wrote this');
    await w.engine.idle();
  });

  it('without overwrite the step never asks and refuses to replace', async () => {
    const w = await world(false);
    const s = await w.until(['finished', 'failed', 'waiting']);
    expect(s.status).toBe('failed');
    expect(s.failure).toContain('already exists');
    expect(fs.readFileSync(w.target, 'utf8')).toBe('the person wrote this');
    await w.engine.idle();
  });

  it('the overwrite step declares that it may ask a person and has a declined exit', () => {
    expect(validateWorkflow(def(true), LANG).issues.filter((i) => i.level === 'error')).toEqual([]);
  });
});
