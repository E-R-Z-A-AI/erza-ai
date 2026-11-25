import { loopbackProjectOn } from './private-hosts.ts';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { WorkflowDefinition } from '../../contracts/workflows.ts';
import type { ServerProcess } from './server-process.ts';

export const str = { type: 'string' };
export const edge = (from: string, to: string, fromPort = 'next') => ({ from, fromPort, to, toPort: 'in' });
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export const expr = (src: string) => ({ lang: 'cel', src });

export function definition(nodes: WorkflowDefinition['nodes'], edges: WorkflowDefinition['edges'], state: string[] = []): WorkflowDefinition {
  return {
    schemaVersion: 1, inputs: { type: 'object', properties: {} }, outputs: { type: 'object', properties: {} },
    state: Object.fromEntries(state.map((k) => [k, { schema: {}, reducer: 'last' }])), entry: 'start',
    nodes: [{ id: 'start', type: 'trigger.manual', config: {} }, ...nodes, { id: 'end', type: 'flow.end', config: {} }], edges,
  };
}

export async function publish(s: ServerProcess, name: string, def: WorkflowDefinition): Promise<string> {
  const made = await s.api<{ workflow: { id: string }; draft: { revision: number } }>('/api/workflows', { method: 'POST', body: { name } });
  const id = made.body.workflow.id;
  const saved = await s.api(`/api/workflows/${id}/draft`, { method: 'PUT', body: { revision: made.body.draft.revision, definition: def } });
  if (saved.status !== 200) throw new Error(`draft: ${JSON.stringify(saved.body)}`);
  const pub = await s.api<{ approval?: string; version: { id: string }; manifestHash?: string }>(`/api/workflows/${id}/publish`, { method: 'POST', body: {} });
  if (pub.status !== 200) throw new Error(`publish: ${JSON.stringify(pub.body)}`);
  if (pub.body.approval === 'required') {
    const ok = await s.api(`/api/workflows/${id}/versions/${pub.body.version.id}/approve`, { method: 'POST', body: { manifestHash: pub.body.manifestHash } });
    if (ok.status !== 200) throw new Error(`approve: ${JSON.stringify(ok.body)}`);
  }
  return id;
}

export async function startRun(s: ServerProcess, workflowId: string, extra: Record<string, unknown> = {}): Promise<string> {
  const r = await s.api<{ runId: string }>(`/api/workflows/${workflowId}/runs`, { method: 'POST', body: { input: {}, projectId: await loopbackProjectOn(s), ...extra } });
  if (r.status !== 201) throw new Error(`run: ${JSON.stringify(r.body)}`);
  return r.body.runId;
}

export async function runState(s: ServerProcess, runId: string): Promise<Record<string, any> & { status: string; openInterrupts: { id: string; question: string }[] }> {
  return (await s.api<{ run: any }>(`/api/workflow-runs/${runId}`)).body.run;
}

export async function until<T>(read: () => Promise<T | false | undefined | null>, ms = 30_000, what = 'condition'): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await read();
    if (v) return v;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await sleep(100);
  }
}

// A local endpoint that counts every request by path and can hold some of them open.
export async function counter(holdMs: Record<string, number> = {}): Promise<{ origin: string; hits: Record<string, number>; close: () => Promise<void> }> {
  const hits: Record<string, number> = {};
  const server = http.createServer((req, res) => {
    const key = `${req.method} ${req.url}`;
    hits[key] = (hits[key] ?? 0) + 1;
    setTimeout(() => { res.setHeader('content-type', 'application/json'); res.end('{"ok":true}'); }, holdMs[req.url ?? ''] ?? 0);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return { origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, hits, close: async () => { server.closeAllConnections(); await new Promise((r) => server.close(r)); } };
}
