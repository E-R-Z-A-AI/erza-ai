// A process that drives a fixed set of workflows on one data folder and is killed from outside. Usage: node scripts/stress/crash-worker.ts <dataDir> [runsPerFlow]
import fs from 'node:fs';
import path from 'node:path';
import { PERSONAL_SCOPE } from '../../server/src/features/access/index.ts';
import { dynamicWorld } from '../../tests/support/dynamic-world.ts';
import { FLOWS, TOP } from './crash-flows.ts';

const dataDir = process.argv[2];
const perFlow = Number(process.argv[3] ?? 12);
const effects = path.join(dataDir, 'effects.log');
const pause = (min: number, max: number) => new Promise((r) => setTimeout(r, min + Math.random() * (max - min)));
const log = (kind: string, runId: string, nodeId: string, attempt: number) => fs.appendFileSync(effects, `${kind}|${runId}|${nodeId}|${attempt}\n`);

const w = await dynamicWorld(async (req) => { log('model', req.runId, req.nodeId, req.attempt); await pause(20, 150); if (req.nodeId === 'rm' && req.attempt === 1) { const first = !seen.has(req.runId); seen.add(req.runId); if (first) throw new Error('model busy'); } return 'ok'; }, {
  dataDir, mapMax: 10, mapConcurrency: 3, mapConcurrencyMax: 5, engine: { leaseMs: 500, stepLimit: 100 },
  http: async (req) => { log('http', req.runId, req.nodeId, req.attempt); await pause(20, 200); return { status: 200, ok: true, headers: {}, body: 'ok' }; },
});
const seen = new Set<string>();
for (const [id, def] of Object.entries(FLOWS)) w.publish(def, id, PERSONAL_SCOPE, id, `v-${id}`);

const started: string[] = [];
for (const flow of TOP) for (let i = 0; i < perFlow; i++) started.push(await w.run(flow, { n: i }, { idempotencyKey: `${flow}-${i}` }));

fs.writeFileSync(path.join(dataDir, 'ready'), String(Date.now()));
const owner = { id: 'owner', kind: 'person', instance: 'local' } as const;
const terminal = new Set(['finished', 'failed', 'cancelled']);
for (let tick = 0; ; tick++) {
  for (const i of await w.runs.openIn(PERSONAL_SCOPE)) await w.service.answer(i.runId, PERSONAL_SCOPE, i.id, 'approve', undefined, owner).catch(() => {});
  if (tick % 3 === 0) await w.service.sweep();
  const states = await Promise.all(started.map(async (id) => (await w.state(id)).status));
  if (states.every((s) => terminal.has(s))) break;
  await pause(100, 200);
}
fs.writeFileSync(path.join(dataDir, 'done'), 'ok');
await w.close();
process.exit(0);
