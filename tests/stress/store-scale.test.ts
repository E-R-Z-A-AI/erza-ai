import { afterEach, describe, expect, it } from 'vitest';
import { PERSONAL_SCOPE } from '../../server/src/features/access/index.ts';
import { dynamicWorld, type DynamicWorld } from '../support/dynamic-world.ts';
import { tempDir } from '../support/fixture.ts';
import { counts, dirBytes, mb, record, scale } from './kit.ts';

const worlds: DynamicWorld[] = [];
afterEach(async () => { await Promise.all(worlds.splice(0).map((w) => w.close())); });

async function timed<T>(work: () => Promise<T>): Promise<{ ms: number; value: T }> {
  const t = performance.now();
  const value = await work();
  return { ms: Math.round((performance.now() - t) * 10) / 10, value };
}

describe('the run tables as history grows', () => {
  it('keeps every read the engine makes on a hot path fast with a large history', async () => {
    const runsN = scale(20_000, 20_000);
    const waitingN = scale(2_000, 2_000);
    const dataDir = tempDir('store-scale');
    const w = await dynamicWorld(() => 'ok', { dataDir });
    worlds.push(w);
    await w.runs.list(PERSONAL_SCOPE, 1);
    const db = await w.runs.database();
    const t0 = Date.now();
    await db.exec(`
      INSERT INTO run (id, workflow_id, version_id, adapter, scope_kind, scope_id, run_as, state, input, vars, output, started_at, finished_at, trigger_ref, last_seq)
      SELECT 'r' || g, 'wf' || (g % 50), 'v1', 'own', 'personal', 'owner', 'owner', 'finished', '{}', '{}', '{}', to_char(now() - (g || ' seconds')::interval, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), to_char(now(), 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), '{"kind":"manual","id":null}', 6
      FROM generate_series(1, ${runsN}) g;
      INSERT INTO run_step (run_id, visit, attempt, node_id, state, started_at, cost_usd, ms)
      SELECT 'r' || g, v, 1, 's' || v, 'done', to_char(now() - (g || ' seconds')::interval, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), 0.001, 5 FROM generate_series(1, ${runsN}) g, generate_series(1, 5) v;
      INSERT INTO run_event (run_id, seq, at, event)
      SELECT 'r' || g, s, to_char(now(), 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), '{"kind":"node-finished","nodeId":"s1","costUsd":0.001,"ms":5}' FROM generate_series(1, ${runsN}) g, generate_series(1, 6) s;
      INSERT INTO run (id, workflow_id, version_id, adapter, scope_kind, scope_id, run_as, state, input, vars, started_at, trigger_ref)
      SELECT 'w' || g, 'wf' || (g % 50), 'v1', 'own', 'personal', 'owner', 'owner', 'waiting', '{}', '{}', to_char(now(), 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), '{"kind":"manual","id":null}' FROM generate_series(1, ${waitingN}) g;
      INSERT INTO run_interrupt (id, run_id, node_id, state, interrupt, due_at, created_at)
      SELECT 'i' || g, 'w' || g, 'ask', 'open', '{"id":"x","question":"ok?","allowed":["approve","reject"],"timeoutMs":null,"timeoutDecision":null}', ${Date.now()} + 3600000 + g, to_char(now(), 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') FROM generate_series(1, ${waitingN}) g;
    `);
    await db.exec("DELETE FROM run_spend_month; INSERT INTO run_spend_month (scope_kind, scope_id, month, usd) SELECT r.scope_kind, r.scope_id, substr(s.started_at, 1, 7), SUM(s.cost_usd) FROM run_step s JOIN run r ON r.id = s.run_id WHERE s.cost_usd IS NOT NULL GROUP BY 1, 2, 3");
    await db.exec('ANALYZE');
    const loadMs = Date.now() - t0;
    const c = await counts(w);

    const reads: Record<string, number> = {};
    const measure = async (name: string, work: () => Promise<unknown>) => { await work(); reads[name] = (await timed(work)).ms; };
    await measure('list(scope, 25)', () => w.runs.list(PERSONAL_SCOPE, 25));
    await measure('listOf(workflow, page 25)', () => w.runs.listOf('wf7', PERSONAL_SCOPE, 25, null));
    await measure('orphans()', () => w.runs.orphans());
    await measure('dueInterrupts()', () => w.runs.dueInterrupts(Date.now()));
    await measure('waitersOfEnded()', () => w.runs.waitersOfEnded());
    await measure('parentsOfEndedChildren()', () => w.runs.parentsOfEndedChildren());
    await measure('openIn(scope)', () => w.runs.openIn(PERSONAL_SCOPE));
    await measure('monthSpend (counter)', () => w.runs.monthSpend(PERSONAL_SCOPE, `${new Date().toISOString().slice(0, 7)}-01T00:00:00.000Z`));
    await measure('monthSpend (sum of steps)', () => w.runs.monthSpend(PERSONAL_SCOPE, new Date(Date.now() - 86_400_000).toISOString()));
    await measure('openIn(scope, page of 200)', () => w.runs.openIn(PERSONAL_SCOPE, { limit: 200 }));
    await measure('stateSteps(run)', () => w.runs.stateSteps('r777', 200));
    await measure('pruneFinished(batch 500, none due)', () => w.runs.pruneFinished('2000-01-01T00:00:00.000Z', 500));
    await measure('reservedSpend', () => w.runs.reservedSpend(PERSONAL_SCOPE, '2000-01-01T00:00:00.000Z'));
    await measure('routeChoice(run with 6 events)', () => w.runs.routeChoice('r5', 'x', 1));
    await measure('get(run)', () => w.runs.get('r777'));
    await measure('events(run)', () => w.runs.events('r777', 0, 500));
    await measure('sweep() with 2000 waiting runs', () => w.service.sweep());
    record('store scale', `${runsN} finished runs, ${c.steps} steps, ${c.events} events, ${waitingN} waiting`, 'reads timed (ms)', { loadMs, dbMb: mb(dirBytes(dataDir)), ...reads });
    expect(reads['list(scope, 25)']).toBeLessThan(250);
    expect(reads['listOf(workflow, page 25)']).toBeLessThan(250);
    expect(reads['dueInterrupts()']).toBeLessThan(250);
    expect(reads['monthSpend (counter)']).toBeLessThan(25);
  });
});
