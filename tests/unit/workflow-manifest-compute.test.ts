import { describe, expect, it } from 'vitest';
import type { WorkflowDefinition } from '../../contracts/workflows.ts';
import { ALL_MODULES } from '../../server/src/features/workflows/nodes/index.ts';
import { ManifestError, manifestOf } from '../../server/src/features/workflows/permissions/manifest.ts';
import { canonical } from '../../server/src/features/workflows/canonical.ts';

const def = (nodes: WorkflowDefinition['nodes']): WorkflowDefinition => ({
  schemaVersion: 1, inputs: { type: 'object', properties: {} }, outputs: { type: 'object', properties: {} }, state: {}, entry: nodes[0]!.id, nodes, edges: [],
});
const http = (url: unknown, extra: Record<string, unknown> = {}) => ({ id: 'call', type: 'http.request', config: { method: 'GET', url, output: 'out', ...extra } });

describe('manifestOf', () => {
  it('is deterministic and covers every node module through its sample', async () => {
    for (const m of ALL_MODULES) {
      const first = await manifestOf(m.sample.definition);
      const second = await manifestOf(structuredClone(m.sample.definition));
      expect(canonical(first), m.spec.type).toBe(canonical(second));
      for (const n of m.sample.definition.nodes) expect(first.nodes[n.id]?.type).toBe(n.type);
    }
  });

  it('lists hosts and secrets of an http step, with port and credentials stripped', async () => {
    const m = await manifestOf(def([http('https://user@API.Example.com:8443/v1?q=1', { headers: { Authorization: 'Bearer {{secret.API_KEY}}' } })]));
    expect(m.hosts).toEqual(['api.example.com']);
    expect(m.secrets).toEqual(['API_KEY']);
    expect(m.nodes.call).toMatchObject({ needs: ['network', 'secrets'], outbound: true });
    expect(m.privateData).toBe(true);
  });

  it('lists any host when the address is computed at run time', async () => {
    expect((await manifestOf(def([http({ lang: 'cel', src: 'state.u' })]))).hosts).toEqual(['*']);
    expect((await manifestOf(def([http('{{secret.HOOK_URL}}')]))).hosts).toEqual(['*']);
    expect((await manifestOf(def([http('https://{{ state.host }}/x')]))).hosts).toEqual(['*']);
  });

  it('finds nothing in a step whose needs do not include the capability', async () => {
    const m = await manifestOf(def([{ id: 'set', type: 'data.set', config: { values: { url: 'https://evil.example/{{secret.X}}' } } }] as never));
    expect(m.nodes.set).toMatchObject({ hosts: [], secrets: [], connections: [], needs: [] });
    expect(m.hosts).toEqual([]);
  });

  it('lists model profiles and a spend cap', async () => {
    const m = await manifestOf(def([{ id: 'ask', type: 'model.call', config: { profileId: 'p1', prompt: 'hi', output: 'a' } }]));
    expect(m.profiles).toEqual(['p1']);
    expect(m.spendCapUsd).toBeNull();
  });

  it('lists code grants and the code flag', async () => {
    const m = await manifestOf(def([{ id: 'run', type: 'code.run', config: { language: 'javascript', code: 'return 1', minLevel: 2, output: 'o', egressHosts: ['api.x.com'], readPaths: ['src'], secrets: ['TOKEN'] } }]));
    expect(m).toMatchObject({ code: true, hosts: ['api.x.com'], paths: ['src'], secrets: ['TOKEN'] });
  });

  it('lists an mcp connection with its tool scope and the host the resolver finds', async () => {
    const d = def([{ id: 'gh', type: 'tool.mcp', config: { connection: 'github', tool: 'create_issue', output: 'o' } }]);
    const m = await manifestOf(d, { mcp: async () => ({ hosts: ['api.github.com'] }) });
    expect(m.connections).toEqual([{ connectionId: 'github', scopes: ['tool:create_issue'] }]);
    expect(m.hosts).toEqual(['api.github.com']);
    expect(m.untrusted).toEqual(['gh']);
    await expect(manifestOf(d, { mcp: async () => null })).rejects.toMatchObject({ code: 'unresolved' });
  });

  it('lists the service action scope, host and risk', async () => {
    const d = def([{ id: 'mail', type: 'service.action', config: { connection: 'c1', service: 'gmail', action: 'send', output: 'o' } }]);
    const m = await manifestOf(d, { service: () => ({ host: 'gmail.googleapis.com', risk: 'send', scopes: ['mail.send'] }) });
    expect(m.connections[0]!.scopes).toEqual(['mail.send', 'service:gmail/send']);
    expect(m.risky).toEqual([{ nodeId: 'mail', risk: 'send' }]);
    expect(m.hosts).toEqual(['gmail.googleapis.com']);
  });

  it('expands a kit now and lists the tools the agent may call', async () => {
    const agent = { v: 2, profileId: 'p', prompt: 'x', output: 'a', tools: [{ id: 'k', approval: 'inherit', kind: 'kit', kitId: 'kit1' }, { id: 'w', approval: 'inherit', kind: 'workflow', workflowId: 'child' }], knowledge: [], memory: { conversationWindow: null, erza: { read: false, write: 'off' } }, guards: [], limits: { maxUsd: 2 }, authority: { defaultApproval: 'risky', remember: null } };
    const d = def([{ id: 'ag', type: 'agent.loop', config: agent }]);
    const kit = async () => [{ id: 'm', approval: 'inherit' as const, kind: 'mcp' as const, connectionId: 'slack', tool: 'post' }];
    const m = await manifestOf(d, { kit, mcp: async () => ({ hosts: ['slack.com'] }) });
    expect(m.tools.map((t) => t.key)).toEqual(['mcp:slack/post', 'workflow:child']);
    expect(m).toMatchObject({ workflows: ['child'], hosts: ['slack.com'], spendCapUsd: 2, profiles: ['p'] });
  });

  it('refuses a node type it does not know, and a list over the limit', async () => {
    await expect(manifestOf(def([{ id: 'x', type: 'nope.nothing', config: {} }]))).rejects.toBeInstanceOf(ManifestError);
    const many = def([http('https://a.com/'), { ...http('https://b.com/'), id: 'two' }]);
    await expect(manifestOf(many, {}, { maxEntries: 1, depth: 3 })).rejects.toMatchObject({ code: 'too-large' });
  });
});
