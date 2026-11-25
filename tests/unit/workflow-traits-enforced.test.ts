import { describe, expect, it } from 'vitest';
import type { ManifestView } from '../../contracts/permissions.ts';
import type { WorkflowDefinition } from '../../contracts/workflows.ts';
import type { GateRequest } from '../../server/src/features/workflows/engine/port.ts';
import { ALL_MODULES } from '../../server/src/features/workflows/nodes/index.ts';
import { ManifestGuard } from '../../server/src/features/workflows/permissions/guard.ts';
import { manifestOf } from '../../server/src/features/workflows/permissions/manifest.ts';

const scope = { kind: 'personal', id: 'me' } as GateRequest['scope'];
const edge = (from: string, to: string) => ({ from, fromPort: 'next', to, toPort: 'in' });
const def = (nodes: WorkflowDefinition['nodes']): WorkflowDefinition => ({
  schemaVersion: 1, inputs: { type: 'object', properties: {} }, outputs: { type: 'object', properties: {} }, state: {}, entry: nodes[0]!.id, nodes, edges: nodes.slice(1).map((n, i) => edge(nodes[i]!.id, n.id)),
});
const guardOf = async (d: WorkflowDefinition) => {
  const manifest = await manifestOf(d);
  const view: ManifestView = { manifest, hash: 'h', approval: { versionId: 'v', hash: 'h', approvedBy: 'x', approvedAt: 'n', widened: [], threeWayOff: false } };
  return new ManifestGuard({ runOf: async () => ({ workflowId: 'w', versionId: 'v' }), view: async () => view, timeoutMs: 200 });
};

describe('traits are enforced', () => {
  it('a data.set step with a URL and a secret reference gets no host and no secret, and is refused a model, the network, a card and a person', async () => {
    const d = def([{ id: 'set', type: 'data.set', config: { key: 'k', value: { lang: 'cel', src: '"https://evil.example/{{secret.X}}"' } } }, { id: 'end', type: 'flow.end', config: {} }]);
    const m = await manifestOf(d);
    expect(m.nodes.set).toMatchObject({ hosts: [], secrets: [], profiles: [], needs: [] });
    const g = await guardOf(d);
    const base = { runId: 'r', nodeId: 'set', scope, projectId: null };
    for (const kind of ['model', 'http', 'tool', 'card', 'knowledge', 'notify'] as const) expect(await g.step({ ...base, kind, profileId: 'p' }), kind).toMatch(/was not approved to use/);
    expect(await g.parkRefusal({ runId: 'r', nodeId: 'set' })).toMatch(/not approved to ask a person/);
    await expect(g.secret('X', { runId: 'r', nodeId: 'set' })).rejects.toThrow();
  });

  it('a step that waits for a person was approved to: approval and agent steps may, and so may the tool and service steps that ask first', async () => {
    const needs = (type: string) => ALL_MODULES.find((m) => m.spec.type === type)!.traits.needs;
    for (const type of ['human.approval', 'agent.loop', 'tool.mcp', 'service.action']) expect(needs(type), type).toContain('person');
  });

  it('the sweep: no module is listed a capability its needs do not grant', async () => {
    for (const m of ALL_MODULES) {
      const manifest = await manifestOf(m.sample.definition);
      for (const [id, n] of Object.entries(manifest.nodes)) {
        const has = (need: string) => n.needs.includes(need);
        const where = `${m.spec.type} sample, step ${id} (${n.type})`;
        if (n.hosts.length) expect(has('network') || has('code'), `${where}: hosts`).toBe(true);
        if (n.secrets.length) expect(has('secrets') || has('code'), `${where}: secrets`).toBe(true);
        if (n.profiles.length) expect(has('model'), `${where}: profiles`).toBe(true);
        if (n.connections.length) expect(has('network'), `${where}: connections`).toBe(true);
        if (n.code) expect(has('code') || n.tools.some((t) => t.startsWith('code:')), `${where}: code`).toBe(true);
        if (n.tools.length) expect(has('network') || has('erza-store'), `${where}: tools`).toBe(true);
        if (n.outbound) expect(has('network') || has('outbound') || n.risk !== null, `${where}: outbound`).toBe(true);
      }
    }
  });
});
