import { describe, expect, it } from 'vitest';
import type { ApprovalPolicy, SessionEventBody, SessionRecord } from '../../contracts/api.ts';
import { ApprovalCoordinator, BROWSER_GRANT, type TurnGate } from '../../server/src/features/sessions/approval-coordinator.ts';
import type { CommandRules } from '../../server/src/features/sessions/command-rules.ts';
import type { Live } from '../../server/src/features/sessions/live.ts';
import type { McpLaunch } from '../../server/src/features/sessions/providers/types.ts';
import { WrittenPaths } from '../../server/src/features/sessions/written-paths.ts';
import type { DataGuard } from '../../server/src/features/data-guard/index.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { isolatedEnv } from '../support/app.ts';
import { tempDir } from '../support/fixture.ts';

const ALLOW_ALL: ApprovalPolicy = { read: 'allow-logged', write: 'allow-logged', shell: 'allow-logged', network: 'allow-logged', external: 'allow-logged' } as ApprovalPolicy;

function setup(policy: ApprovalPolicy | undefined = undefined, mcpRules?: Record<string, 'allow' | 'deny'>) {
  const config = loadConfig({ ...isolatedEnv(tempDir('browser-approvals')), ACC_APPROVAL_TIMEOUT_MS: '600000', ACC_GUARD_BREAKER_REFUSALS: '0' });
  const events: SessionEventBody[] = [];
  const live = {
    record: { id: 's1', projectId: 'p1', root: tempDir('browser-approvals-root'), status: 'running', events: [], turn: 1 } as unknown as SessionRecord,
    abort: new AbortController(), approvals: new Map(), listeners: new Set(), grants: new Set<string>(), written: new WrittenPaths(),
    guard: { screen: () => null } as unknown as DataGuard,
  } as Live;
  const rules = { match: () => null, used: () => {}, offer: () => null, kindOf: () => null } as unknown as CommandRules;
  const coordinator = new ApprovalCoordinator({ config, audit: () => {}, policy: () => policy, trusted: () => false, runUnreadable: () => false, rules, emit: (_l, body) => { events.push(body); (live.record.events as unknown[]).push(body); }, asks: () => true, breaker: () => {} });
  const erza: McpLaunch = { name: 'erza-tools', transport: 'stdio', command: config.nodePath, args: [config.erzaToolsServer], env: {}, ...(mcpRules ? { toolRules: mcpRules } : {}) };
  const gate = (over: Partial<TurnGate> = {}): TurnGate => ({ unattended: false, servers: [erza], signal: new AbortController().signal, open: () => true, runtime: { name: 'Test', approvals: true }, policy: { deniedTiers: [], dataGuard: { on: true, mode: 'block' } }, ...over });
  const pending = () => events.findLast((e) => e.kind === 'approval' && e.state === 'pending') as Extract<SessionEventBody, { kind: 'approval' }> | undefined;
  return { coordinator, live, gate, events, pending };
}

const signal = () => new AbortController().signal;

describe('the agent browser in the approvals (spec 44, G3 and G4)', () => {
  it('every browser tool that sends an address or text out is a data guard sink, under both runtime names', () => {
    const sinks = loadConfig({}).dataGuardSinks;
    for (const tool of ['browser_open', 'browser_navigate', 'browser_tabs', 'browser_type', 'browser_select']) for (const name of [`mcp__erza-tools__${tool}`, `erza-tools/${tool}`]) expect(sinks, name).toContain(name);
  });


  it("counts ERZA's own browser tools as network, so a project's network policy answers them like WebFetch", async () => {
    const { coordinator, live, gate } = setup({ ...ALLOW_ALL, external: 'ask' } as ApprovalPolicy);
    const decision = await coordinator.request(live, gate())('mcp__erza-tools__browser_click', 'e12', signal());
    expect(decision.allow).toBe(true);
  });

  it('a browser tool from another server of the same name stays external', async () => {
    const { coordinator, live, gate, pending } = setup({ ...ALLOW_ALL, external: 'ask' } as ApprovalPolicy);
    const other: McpLaunch = { name: 'erza-tools', transport: 'stdio', command: 'node', args: ['somewhere-else.js'], env: {} };
    void coordinator.request(live, gate({ servers: [other] }))('mcp__erza-tools__browser_click', 'e12', signal());
    await Promise.resolve();
    expect(pending()?.tier).toBe('external');
  });

  it('offers one grant for every browser tool in the session', async () => {
    const { coordinator, live, gate, pending } = setup();
    const first = coordinator.request(live, gate())('mcp__erza-tools__browser_navigate', 'https://example.com', signal());
    await Promise.resolve();
    const asked = pending()!;
    expect(asked).toMatchObject({ tier: 'network', scope: 'session', reason: 'browsing in the ERZA browser for the rest of this session' });
    coordinator.decide(live, asked.approvalId, 'allow-session');
    expect((await first).allow).toBe(true);
    expect(live.grants.has(BROWSER_GRANT)).toBe(true);
    expect((await coordinator.request(live, gate())('mcp__erza-tools__browser_type', 'e3', signal())).allow).toBe(true);
    expect((await coordinator.request(live, gate())('erza-tools/browser_click', 'e4', signal())).allow).toBe(true);
  });

  it('an always-ask request goes to the person whatever the policy, an MCP allow rule or an earlier grant says', async () => {
    const { coordinator, live, gate, pending } = setup(ALLOW_ALL, { browser_click: 'allow' });
    live.grants.add(BROWSER_GRANT);
    const asked = coordinator.request(live, gate())('mcp__erza-tools__browser_click', 'Pay now on shop.example', signal(), undefined, { ask: 'person' });
    await Promise.resolve();
    expect(pending()).toBeDefined();
    coordinator.decide(live, pending()!.approvalId, 'deny');
    expect((await asked).allow).toBe(false);
  });

  it('a server-side ask keeps the approval id it chose, so the panel can point at the question', async () => {
    const { coordinator, live, gate, pending } = setup();
    void coordinator.request(live, gate())('ERZA browser', 'Pay now', signal(), undefined, { ask: 'person', approvalId: 'chosen-1' });
    await Promise.resolve();
    expect(pending()?.approvalId).toBe('chosen-1');
    coordinator.decide(live, 'chosen-1', 'deny');
  });

  it('a question the browser puts to the person is labelled network, and a team member is not offered the web-reading grant for it', async () => {
    const { coordinator, live, gate, pending } = setup();
    live.record.memberAsks = [];
    void coordinator.request(live, gate())('ERZA browser', 'Pay now', signal(), { covers: 'acting on shop.example', keys: ['domain:shop.example'] }, { ask: 'person', approvalId: 'tier-1' });
    await Promise.resolve();
    expect(pending()).toMatchObject({ approvalId: 'tier-1', tier: 'network', reason: 'acting on shop.example' });
    coordinator.decide(live, 'tier-1', 'deny');
  });

  it('a supplied approval id already used in the session is not reused, so an old answer cannot settle the new question', async () => {
    const { coordinator, live, gate, pending } = setup();
    const first = coordinator.request(live, gate())('ERZA browser', 'Pay now', signal(), undefined, { ask: 'person', approvalId: 'chosen-1' });
    await Promise.resolve();
    coordinator.decide(live, 'chosen-1', 'allow');
    expect((await first).allow).toBe(true);
    const second = coordinator.request(live, gate())('ERZA browser', 'Send it', signal(), undefined, { ask: 'person', approvalId: 'chosen-1' });
    await Promise.resolve();
    expect(pending()?.approvalId).not.toBe('chosen-1');
    coordinator.decide(live, pending()!.approvalId, 'deny');
    expect((await second).allow).toBe(false);
  });

  it('an always-ask request in an unattended turn is refused: nobody is there to ask', async () => {
    const { coordinator, live, gate } = setup(ALLOW_ALL);
    const decision = await coordinator.request(live, gate({ unattended: true }))('ERZA browser', 'Pay now', signal(), undefined, { ask: 'person' });
    expect(decision.allow).toBe(false);
  });

  it('a persona that may not use network tools cannot browse', () => {
    const { coordinator, live, gate } = setup(ALLOW_ALL);
    const g = gate();
    expect(coordinator.floor(live, { ...g, policy: { ...g.policy, deniedTiers: ['network'] } })('mcp__erza-tools__browser_open', 'https://example.com')).toMatch(/may not use network tools/);
  });

  it('a team member asks for browsing unless the person allowed browsing for its session', () => {
    const { coordinator, live, gate } = setup();
    live.record.memberAsks = [];
    const g = gate();
    const member = { servers: g.servers, granted: (k: string) => live.grants.has(k) };
    expect(coordinator.risky(live.record, 'mcp__erza-tools__browser_click', null, undefined, member)).toBe(true);
    live.grants.add(BROWSER_GRANT);
    expect(coordinator.risky(live.record, 'mcp__erza-tools__browser_click', null, undefined, member)).toBe(false);
  });
});
