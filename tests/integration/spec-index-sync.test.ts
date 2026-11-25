import fs from 'node:fs';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { HarnessWorkspace, Operation } from '../../contracts/api.ts';
import { ownStatusOf } from '../../server/src/features/knowledge/records.ts';
import { makeApp, waitFor } from '../support/app.ts';
import { harnessRepo, KIT, removeTree } from '../support/fixture.ts';

const dirs: string[] = [];
afterAll(() => { for (const d of dirs) removeTree(d); });

describe('a spec\'s own status line', () => {
  it('reads the bold Status of the spec, tolerating a trailing fact and emphasis', () => {
    expect(ownStatusOf('# 03\n\n**Status:** draft · **Plan:** none\n')).toBe('draft');
    expect(ownStatusOf('**Depends on:** none\n**Status:** built (T-1)\n')).toBe('built (T-1)');
    expect(ownStatusOf('# 04\n\nNo status here.\n')).toBeNull();
    expect(ownStatusOf('**Status:**\n')).toBeNull();
  });
});

describe('the spec index operation', () => {
  it('asks for confirmation, then adds the missing rows, and the workspace reads the spec\'s own status', async () => {
    const app = makeApp({ ACC_KIT_DIR: KIT });
    const root = harnessRepo('spec-index');
    dirs.push(root);
    fs.writeFileSync(path.join(root, '.agents/specs/07-search.md'), '# 07 — Search\n\n**Status:** draft · **Plan:** none\n\n## 1. The decision\n\nIndex it.\n');
    const id = (await app.json<{ project: { id: string } }>('/api/projects', { method: 'POST', body: { path: root } })).body.project.id;

    const before = (await app.json<HarnessWorkspace>(`/api/projects/${id}/harness`)).body.specs.find((s) => s.number === '07')!;
    expect(before).toMatchObject({ listed: null, indexed: null, ownStatus: 'draft' });

    const refused = await app.json<{ error: string }>(`/api/projects/${id}/operations`, { method: 'POST', body: { op: 'sync-spec-index' } });
    expect(refused.status).toBe(428);
    expect(refused.body.error).toContain('rows in .agents/specs/README.md and SPEC-INDEX.md');

    const started = await app.json<{ operation: Operation }>(`/api/projects/${id}/operations`, { method: 'POST', body: { op: 'sync-spec-index', confirm: true } });
    const done = await waitFor(async () => { const r = (await app.json<{ operation: Operation }>(`/api/operations/${started.body.operation.id}`)).body.operation; return r.status !== 'running' && r; });
    expect(done.status, done.stderr || done.stdout).toBe('passed');

    const after = (await app.json<HarnessWorkspace>(`/api/projects/${id}/harness`)).body.specs.find((s) => s.number === '07')!;
    expect(after.listed).not.toBeNull();
    expect(after.indexed).not.toBeNull();
  });
});
