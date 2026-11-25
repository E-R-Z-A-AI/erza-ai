import fs from 'node:fs';
import path from 'node:path';
import type { WorkflowDefinition } from '../../contracts/workflows.ts';
import { cel, edge, flowDef, set, state, type DynamicWorld } from '../support/dynamic-world.ts';

export interface Row { area: string; scenario: string; result: string; numbers: Record<string, number | string> }
const rows: Row[] = [];
const OUT = process.env.ACC_STRESS_OUT ?? path.join(import.meta.dirname, 'last-run.jsonl');

export function record(area: string, scenario: string, result: string, numbers: Record<string, number | string>): void {
  rows.push({ area, scenario, result, numbers });
  fs.appendFileSync(OUT, `${JSON.stringify({ area, scenario, result, numbers })}\n`);
  console.log(`[stress] ${area} | ${scenario} | ${result} | ${Object.entries(numbers).map(([k, v]) => `${k}=${v}`).join(' ')}`);
}

export const scale = (n: number, fallback: number) => Number(process.env.ACC_STRESS_SCALE ?? 1) * n || fallback;

export const mb = (bytes: number) => Math.round((bytes / 1048576) * 10) / 10;
export const heapMb = () => mb(process.memoryUsage().heapUsed);
export const rssMb = () => mb(process.memoryUsage().rss);

export function dirBytes(dir: string): number {
  let total = 0;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    try { total += e.isDirectory() ? dirBytes(p) : fs.statSync(p).size; } catch { /* a file closed meanwhile */ }
  }
  return total;
}

export async function counts(w: DynamicWorld): Promise<{ runs: number; steps: number; events: number; interrupts: number }> {
  const db = await w.runs.database();
  const n = async (t: string) => Number((await db.query<{ c: number }>(`SELECT COUNT(*) AS c FROM ${t}`))[0].c);
  return { runs: await n('run'), steps: await n('run_step'), events: await n('run_event'), interrupts: await n('run_interrupt') };
}

export const percentile = (xs: number[], p: number) => { const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))] ?? 0; };

export const chain = (n: number, key = 'out'): WorkflowDefinition => flowDef(
  Array.from({ length: n }, (_, i) => set(`s${i}`, key, `${i}`)),
  [edge('start', n ? 's0' : 'end'), ...Array.from({ length: n }, (_, i) => edge(`s${i}`, i + 1 < n ? `s${i + 1}` : 'end'))],
  { [key]: { schema: {}, reducer: 'last' as const } },
);

export const leaf = () => flowDef([set('one', 'out', 'inputs.item')], [edge('start', 'one'), edge('one', 'end')], state('out'));

export const mapOf = (workflowId: string, items: string, more: Record<string, unknown> = {}) => flowDef(
  [{ id: 'fan', type: 'flow.map', config: { items: cel(items), workflowId, output: 'results', ...more } }],
  [edge('start', 'fan'), edge('fan', 'end')], { results: { schema: {}, reducer: 'last' as const } },
);
