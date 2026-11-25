import { describe, expect, it } from 'vitest';
import type { ManifestView } from '../../contracts/permissions.ts';
import type { WorkflowDefinition } from '../../contracts/workflows.ts';
import type { GateRequest } from '../../server/src/features/workflows/engine/port.ts';
import { ManifestGuard } from '../../server/src/features/workflows/permissions/guard.ts';
import { manifestOf } from '../../server/src/features/workflows/permissions/manifest.ts';
import { taintStore } from '../../server/src/features/workflows/permissions/taint.ts';
import { decide } from '../../server/src/features/workflows/engine/steps.ts';
import { PERMIT_PREFIX } from '../../server/src/features/workflows/permissions/permit.ts';

const scope = { kind: 'personal', id: 'me' } as GateRequest['scope'];
const req = (over: Partial<GateRequest>): GateRequest => ({ kind: 'http', runId: 'r1', nodeId: 'call', scope, projectId: null, ...over });
const edge = (from: string, to: string) => ({ from, fromPort: 'next', to, toPort: 'in' });

const webhookToHttp = (settings: WorkflowDefinition['settings'] = undefined): WorkflowDefinition => ({
  schemaVersion: 1, inputs: { type: 'object', properties: {} }, outputs: { type: 'object', properties: {} }, state: { page: { schema: {}, reducer: 'last' } }, entry: 'hook',
  nodes: [{ id: 'hook', type: 'trigger.webhook', config: { secret: 'HOOK' } }, { id: 'call', type: 'http.request', config: { method: 'POST', url: 'https://a.example.com/x', output: 'page' } }, { id: 'end', type: 'flow.end', config: {} }],
  edges: [edge('hook', 'call'), edge('call', 'end')], ...(settings ? { settings } : {}),
});
const quiet = (): WorkflowDefinition => ({ ...webhookToHttp(), nodes: [{ id: 'start', type: 'trigger.manual', config: {} }, { id: 'call', type: 'http.request', config: { method: 'GET', url: 'https://a.example.com/x', output: 'page' } }, { id: 'end', type: 'flow.end', config: {} }], entry: 'start', edges: [edge('start', 'call'), edge('call', 'end')] });

function memory() {
  const rows = new Map<string, string>();
  return { rows, store: { mark: async (r: string, n: string) => (rows.has(r) ? false : (rows.set(r, n), true)), has: async (r: string) => rows.has(r) } };
}

async function guardOf(def: WorkflowDefinition, over: { off?: boolean; parents?: Record<string, string>; taint?: ReturnType<typeof memory>['store']; audits?: string[] } = {}) {
  const t = over.taint ? { store: over.taint, rows: new Map() } : memory();
  const manifest = await manifestOf(def);
  const view: ManifestView = { manifest, hash: 'h', approval: { versionId: 'v', hash: 'h', approvedBy: 'x', approvedAt: 'n', widened: [], threeWayOff: over.off === true } };
  const g = new ManifestGuard({ runOf: async (id) => ({ workflowId: 'w', versionId: 'v', parentRunId: over.parents?.[id] ?? null }), view: async () => view, timeoutMs: 200, taint: t.store, depth: 3, audit: (n) => over.audits?.push(n.action) });
  return { g, rows: t.rows };
}

describe('the three-way rule', () => {
  it('an untrusted webhook body followed by an outbound step asks; a run with no untrusted input does not', async () => {
    const audits: string[] = [];
    const { g } = await guardOf(webhookToHttp(), { audits });
    expect(await g.threeWay(req({}))).toBeNull();
    await g.taint({ runId: 'r1', nodeId: 'hook' });
    expect(await g.threeWay(req({}))).toMatch(/can send data out/);
    expect(audits).toEqual(expect.arrayContaining(['taint marked', 'three-way approval requested']));
    const calm = await guardOf(quiet());
    await calm.g.taint({ runId: 'r1', nodeId: 'start' });
    expect(await calm.g.threeWay(req({}))).toBeNull();
  });

  it('a manifest with no private data never asks', async () => {
    const def = webhookToHttp();
    def.nodes[0] = { id: 'hook', type: 'trigger.manual', config: {} };
    const { g, rows } = await guardOf({ ...def, entry: 'hook' });
    rows.set('r1', 'x');
    expect(await g.threeWay(req({}))).toBeNull();
  });

  it('an agent tool call that sends asks whatever its approval setting is, and a read-only knowledge call does not', async () => {
    const agent: WorkflowDefinition = {
      ...webhookToHttp(),
      nodes: [{ id: 'hook', type: 'trigger.webhook', config: { secret: 'HOOK' } }, { id: 'ag', type: 'agent.loop', config: { v: 2, profileId: 'p', prompt: 'x', output: 'page', tools: [{ id: 'm', approval: 'never', kind: 'mcp', connectionId: 'slack', tool: 'post' }], knowledge: [], memory: { conversationWindow: null, erza: { read: false, write: 'off' } }, guards: [], limits: {}, authority: { defaultApproval: 'never', remember: null } } }, { id: 'end', type: 'flow.end', config: {} }],
      edges: [edge('hook', 'ag'), edge('ag', 'end')],
    };
    const { g } = await guardOf(agent);
    await g.taint({ runId: 'r1', nodeId: 'hook' });
    expect(await g.threeWay(req({ nodeId: 'ag', kind: 'tool', toolKey: 'mcp:slack/post' }))).toMatch(/the agent's tool mcp:slack\/post/);
    expect(await g.threeWay(req({ nodeId: 'ag', kind: 'knowledge', toolKey: 'knowledge:x' }))).toBeNull();
  });

  it('a child run of a tainted parent starts tainted, to the ancestor depth', async () => {
    const { g, rows } = await guardOf(webhookToHttp(), { parents: { child: 'parent', grand: 'child' } });
    rows.set('parent', 'hook');
    expect(await g.threeWay(req({ runId: 'child' }))).toMatch(/Run/);
    expect(await g.threeWay(req({ runId: 'grand' }))).toMatch(/Run/);
    expect(await g.threeWay(req({ runId: 'other' }))).toBeNull();
  });

  it('the opt-out takes effect only when the approval row carries it', async () => {
    const asked = await guardOf(webhookToHttp({ threeWayOff: true }));
    await asked.g.taint({ runId: 'r1', nodeId: 'hook' });
    expect(await asked.g.threeWay(req({}))).toMatch(/Run/);
    const off = await guardOf(webhookToHttp({ threeWayOff: true }), { off: true });
    await off.g.taint({ runId: 'r1', nodeId: 'hook' });
    expect(await off.g.threeWay(req({}))).toBeNull();
  });

  it('fails closed: a taint write that fails fails the step, and a check that cannot run asks', async () => {
    const broken = { mark: async () => { throw new Error('disk'); }, has: async () => false };
    const { g } = await guardOf(webhookToHttp(), { taint: broken });
    await expect(g.taint({ runId: 'r1', nodeId: 'hook' })).rejects.toThrow('disk');
    const lost = new ManifestGuard({ runOf: async () => null, view: async () => { throw new Error('x'); }, timeoutMs: 100 });
    expect(await lost.threeWay(req({}))).toMatch(/could not be checked/);
  });

  it('the taint store keeps the first mark and answers for the run', async () => {
    const rows: { run: string }[] = [];
    const db = { run: async (sql: string, p: unknown[]) => { const fresh = !rows.some((r) => r.run === p[0]); if (fresh) rows.push({ run: String(p[0]) }); return { changes: fresh ? 1 : 0 }; }, query: async (_s: string, p: unknown[]) => rows.filter((r) => r.run === p[0]) };
    const s = taintStore(async () => db as never);
    expect(await s.mark('r', 'n', 'step')).toBe(true);
    expect(await s.mark('r', 'n2', 'step')).toBe(false);
    expect(await s.has('r')).toBe(true);
    expect(await s.has('q')).toBe(false);
  });

  it('answering a permit requeues the node as permitted and keeps its own approval; a decline goes by the rejected port', () => {
    const node = { id: 'call', type: 'tool.mcp', config: {} } as never;
    const id = `${PERMIT_PREFIX}abc`;
    expect(decide(node, { kind: 'approve', by: 'me' } as never, id)).toEqual({ port: null, requeue: 'permitted' });
    expect(decide(node, { kind: 'reject', by: 'me' } as never, id)).toEqual({ port: 'rejected' });
    expect(decide(node, { kind: 'approve', by: 'me' } as never, 'plain')).toEqual({ port: null, requeue: 'approved' });
  });
});
