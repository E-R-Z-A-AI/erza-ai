import fs from 'node:fs';
import path from 'node:path';
import { plainRepo } from './fixture.ts';
import type { ServerProcess } from './server-process.ts';
import { definition, edge, publish, runState, startRun, until } from './workflow-http.ts';

export interface Populated { projectId: string; workflowId: string; runId: string; memoryId: string }

// Touches every area that keeps its own file, so a corruption or upgrade test has something of each to lose.
export async function populate(s: ServerProcess): Promise<Populated> {
  const repo = plainRepo('populate');
  const p = await s.api<{ project: { id: string } }>('/api/projects', { method: 'POST', body: { path: repo } });
  const projectId = p.body.project.id;
  const memory = await s.api<{ entry?: { id: string }; id?: string }>('/api/memory/entries', { method: 'POST', body: { text: 'Prefers short answers.', kind: 'preference' } });
  const memoryId = memory.body.entry?.id ?? memory.body.id ?? '';
  await s.api('/api/personas', { method: 'POST', body: { name: 'Writer', instructions: 'Writes plainly.' } });
  await s.api(`/api/projects/${projectId}/items`, { method: 'POST', body: { title: 'First card' } });
  await s.api('/api/schedules', { method: 'POST', body: { projectId, title: 'Morning', prompt: 'Summarize.', providerId: 'claude', mode: 'plan', cadence: { kind: 'interval', hours: 24 }, enabled: false, connections: [], timeZone: 'UTC' } });
  await s.api('/api/background/setting', { method: 'PUT', body: { enabled: false } });
  const workflowId = await publish(s, 'Populated', definition([{ id: 'set', type: 'data.set', config: { key: 'k', value: { lang: 'cel', src: '"v"' } } }], [edge('start', 'set'), edge('set', 'end')], ['k']));
  const runId = await startRun(s, workflowId);
  await until(async () => (await runState(s, runId)).status === 'finished', 20_000, 'populated run');
  fs.writeFileSync(path.join(repo, 'note.md'), '# note\n');
  return { projectId, workflowId, runId, memoryId };
}
