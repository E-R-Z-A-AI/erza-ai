import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import type { Scope } from '../../server/src/features/access/index.ts';
import { RUN_MIGRATIONS } from '../../server/src/features/workflows/engine/migrations.ts';
import { RunStore } from '../../server/src/features/workflows/engine/run-store.ts';
import { DatabaseProviders } from '../../server/src/shared/infrastructure/database/index.ts';
import { tempDir } from '../support/fixture.ts';

const TREE = `WITH RECURSIVE tree(id) AS (
  SELECT r.id FROM run r WHERE r.scope_kind = $1 AND r.scope_id = $2 AND r.trigger_ref->>'kind' = 'schedule' AND r.started_at >= $3
  UNION SELECT c.id FROM run c JOIN tree t ON c.parent_run_id = t.id
) SELECT COALESCE(SUM(s.cost_usd), 0) AS total FROM run_step s JOIN tree t ON t.id = s.run_id`;

const open: DatabaseProviders[] = [];
afterEach(async () => { await Promise.all(open.splice(0).map((d) => d.close())); });

describe('scheduledSpend', () => {
  it('gives the same sums as walking the run tree, for new runs and for rows the migration filled in', async () => {
    const databases = new DatabaseProviders({ dataDir: tempDir('scheduled-spend'), databaseUrl: process.env.ACC_TEST_POSTGRES_URL ?? '', databaseMaxConnections: 2 });
    open.push(databases);
    const runs = new RunStore({ databases });
    const scope: Scope = { kind: 'client', id: `c-${randomUUID()}` } as Scope;
    const other: Scope = { kind: 'client', id: `c-${randomUUID()}` } as Scope;
    const make = (trigger: { kind: string; id: string | null }, parentRunId?: string, s: Scope = scope) => runs.create({ workflowId: 'w', versionId: 'v', adapter: 'own', input: {}, opts: { scope: s, runAs: 'owner', trigger: trigger as never, ...(parentRunId ? { parentRunId } : {}) } });
    const price = (id: string, costUsd: number) => runs.commit(id, { steps: [{ visit: 1, attempt: 1, nodeId: 'm', state: 'done', costUsd }] });
    const root = await make({ kind: 'schedule', id: null });
    const child = await make({ kind: 'event', id: `subworkflow:${root.id}` }, root.id);
    const grandchild = await make({ kind: 'event', id: `subworkflow:${child.id}` }, child.id);
    const manual = await make({ kind: 'manual', id: null });
    const manualChild = await make({ kind: 'event', id: `subworkflow:${manual.id}` }, manual.id);
    const elsewhere = await make({ kind: 'schedule', id: null }, undefined, other);
    for (const [r, usd] of [[root, 0.25], [child, 0.5], [grandchild, 1], [manual, 4], [manualChild, 8], [elsewhere, 16]] as const) await price(r.id, usd);
    const since = new Date(Date.now() - 60_000).toISOString();
    const future = new Date(Date.now() + 60_000).toISOString();
    const db = await runs.database();
    const viaTree = async (s: Scope, at: string) => Number((await db.query<{ total: number }>(TREE, [s.kind, s.id, at]))[0].total);

    for (const at of [since, future]) {
      expect(await runs.scheduledSpend(scope, at)).toBeCloseTo(await viaTree(scope, at), 10);
      expect(await runs.scheduledSpend(other, at)).toBeCloseTo(await viaTree(other, at), 10);
    }
    expect(await runs.scheduledSpend(scope, since)).toBeCloseTo(1.75, 10);

    await db.run('UPDATE run SET schedule_root_at = NULL');
    expect(await runs.scheduledSpend(scope, since)).toBe(0);
    await db.exec(RUN_MIGRATIONS.find((m) => m.id.startsWith('009'))!.up.replace(/^ALTER TABLE[^;]*;\s*/, '').replace(/CREATE INDEX[^;]*;\s*$/, ''));
    expect(await runs.scheduledSpend(scope, since)).toBeCloseTo(await viaTree(scope, since), 10);
    expect(await runs.scheduledSpend(other, since)).toBeCloseTo(16, 10);
  }, 60_000);
});
