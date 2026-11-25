import { describe, expect, it } from 'vitest';
import { listActions, type CatalogueDeps } from '../../server/src/features/workflows/actions/catalogue.ts';
import { ALL_MODULES } from '../../server/src/features/workflows/nodes/index.ts';

const ME = { kind: 'personal', id: 'me' } as const;
const byType = new Map(ALL_MODULES.map((m) => [m.spec.type, m]));
const def = (nodes: { type: string; config?: unknown }[]) => ({ schemaVersion: 1, entry: 'n0', inputs: { type: 'object', properties: { q: { type: 'string' } } }, outputs: {}, state: {}, edges: [], nodes: nodes.map((n, i) => ({ id: `n${i}`, config: {}, ...n })) });

function deps(o: Partial<CatalogueDeps> = {}): CatalogueDeps & { warnings: string[] } {
  const warnings: string[] = [];
  return {
    warnings,
    services: {
      connections: () => [{ id: 'c1', name: 'Work mail', service: 'gmail' }, { id: 'c2', name: 'Old CRM', service: 'crm' }],
      definition: (id) => (id === 'gmail' ? { name: 'Gmail', actions: [{ id: 'send', title: 'Send', summary: 'Sends mail', risky: 'send', input: { type: 'object', properties: {} } }, { id: 'list', title: 'List', summary: 'Lists mail', input: { type: 'object', properties: {} } }] } : { name: 'CRM', actions: [{ id: 'find', title: 'Find', summary: 'Finds', input: { type: 'object', properties: {} } }] }),
      problem: (cid) => (cid === 'c2' ? 'Old CRM needs to be connected again.' : null),
    },
    workflows: {
      list: async () => [
        { id: 'w1', name: 'Digest', scope: ME, publishedVersionId: 'v1', active: true },
        { id: 'w2', name: 'Mailer', scope: ME, publishedVersionId: 'v2', active: true },
        { id: 'w3', name: 'Draft', scope: ME, publishedVersionId: null, active: true },
        { id: 'w4', name: 'Theirs', scope: { kind: 'client', id: 'x' }, publishedVersionId: 'v4', active: true },
      ],
      definition: async (wid) => (wid === 'w1' ? def([{ type: 'trigger.manual' }, { type: 'model.call' }]) : def([{ type: 'trigger.manual' }, { type: 'service.action', config: { connection: 'c1', service: 'gmail', action: 'send' } }])) as never,
      module: (t) => byType.get(t),
    },
    mcp: { connections: async () => [{ id: 'gh', name: 'GitHub', health: { state: 'connected', tools: [{ name: 'create_issue', description: 'Opens an issue' }] } }, { id: 'off', name: 'Off', health: { state: 'failed', tools: [{ name: 'x', description: '' }] } }] },
    presets: [
      { id: 'slack.hook', service: 'Slack', title: 'Post', summary: 'Posts', type: 'http.request', config: { method: 'POST', url: '{{secret.SLACK_URL}}' }, fields: [] },
      { id: 'gh.issue', service: 'GitHub', title: 'Issue', summary: 'Opens', type: 'tool.mcp', config: {}, fields: [] },
    ] as never,
    max: 100,
    warn: (l) => warnings.push(l),
    ...o,
  };
}

describe('action catalogue', () => {
  it('lists the four kinds sorted by id, with the right needs and risk', async () => {
    const rows = await listActions(deps(), ME);
    expect(rows.map((r) => r.id)).toEqual([...rows.map((r) => r.id)].sort());
    const by = Object.fromEntries(rows.map((r) => [r.id, r]));
    expect(by['service:c1/send']).toMatchObject({ needs: ['network', 'secrets'], risk: 'send' });
    expect(by['service:c1/list']).toMatchObject({ risk: null });
    expect(by['workflow:w1']).toMatchObject({ needs: ['model'], risk: null, inputSchema: { type: 'object', properties: { q: { type: 'string' } } } });
    expect(by['workflow:w2'].risk).toBe('send');
    expect(by['workflow:w3'].unavailable).toMatch(/no published version/);
    expect(by['workflow:w4']).toBeUndefined();
    expect(by['mcp:gh/create_issue']).toMatchObject({ needs: ['network'], risk: null });
    expect(by['mcp:off/x'].unavailable).toMatch(/not connected/);
    expect(by['preset:slack.hook']).toMatchObject({ needs: ['network', 'secrets'], risk: 'send' });
    expect(by['preset:gh.issue'].unavailable).toBeTruthy();
  });

  it('shows an account that needs reconnecting as unavailable', async () => {
    const rows = await listActions(deps(), ME);
    expect(rows.find((r) => r.id === 'service:c2/find')?.unavailable).toBe('Old CRM needs to be connected again.');
  });

  it('keeps the other sources when one throws, and logs the failed one', async () => {
    const d = deps({ mcp: { connections: async () => { throw new Error('mcp down'); } } });
    const rows = await listActions(d, ME);
    expect(rows.some((r) => r.id.startsWith('mcp:'))).toBe(false);
    expect(rows.some((r) => r.id.startsWith('service:'))).toBe(true);
    expect(d.warnings).toEqual(['Action catalogue: the mcp source failed: mcp down']);
  });

  it('returns at most ACC_ACTION_LIST_MAX rows', async () => {
    expect(await listActions(deps({ max: 3 }), ME)).toHaveLength(3);
  });
});
