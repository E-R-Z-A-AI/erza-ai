// Prints every run of a crash-worker data folder that has not ended, with its parked state. Usage: node scripts/stress/crash-diagnose.ts <dataDir>
import { PERSONAL_SCOPE } from '../../server/src/features/access/index.ts';
import { dynamicWorld } from '../../tests/support/dynamic-world.ts';

const w = await dynamicWorld(() => 'ok', { dataDir: process.argv[2] });
const rows = (await w.runs.list(PERSONAL_SCOPE, 10_000)).filter((r) => !['finished', 'failed', 'cancelled'].includes(r.status));
console.log('open runs:', rows.length);
for (const r of rows.slice(0, 8)) {
  const interrupts = await w.runs.interruptsOf(r.id);
  console.log(JSON.stringify({ id: r.id, workflow: r.workflowId, status: r.status, vars: r.vars, interrupts: interrupts.map((i) => ({ node: i.nodeId, state: i.state, waits: i.interrupt.waits, dueAt: i.dueAt, hasDecision: !!i.decision })), steps: (await w.runs.steps(r.id)).slice(-3) }, null, 1));
}
await w.close();
