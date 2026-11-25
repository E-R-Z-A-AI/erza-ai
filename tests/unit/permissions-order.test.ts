import { describe, expect, it, vi } from 'vitest';
import type { ApprovalPolicy, SessionEvent, SessionEventBody, SessionRecord } from '../../contracts/api.ts';
import { ApprovalCoordinator, type TurnGate } from '../../server/src/features/sessions/approval-coordinator.ts';
import type { CommandRules } from '../../server/src/features/sessions/command-rules.ts';
import type { Live } from '../../server/src/features/sessions/live.ts';
import { evaluateRequest, type Step } from '../../server/src/features/sessions/permissions/evaluate.ts';
import { decideRequest, type RequestFacts } from '../../server/src/features/sessions/policy.ts';
import type { McpLaunch } from '../../server/src/features/sessions/providers/types.ts';
import { WrittenPaths } from '../../server/src/features/sessions/written-paths.ts';
import type { DataGuard } from '../../server/src/features/data-guard/index.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { isolatedEnv } from '../support/app.ts';
import { tempDir } from '../support/fixture.ts';

const refuse = (layer: Step['layer']): Step => ({ allow: false, layer, reason: `${layer} said no`, fact: `${layer} fact` });

describe('evaluateRequest walks the layers in a fixed order (AC-1)', () => {
  it('names the floor when the floor and the persona both refuse', () => {
    const calls: string[] = [];
    const probe = (layer: Step['layer'], step: Step | null) => () => { calls.push(layer!); return step; };
    const { step, trail } = evaluateRequest({ floor: probe('floor', refuse('floor')), persona: probe('persona', refuse('persona')), policy: probe('policy', { allow: true, layer: 'policy', reason: 'ok', fact: 'ok' }) }, 'request');
    expect(step?.layer).toBe('floor');
    expect(calls).toEqual(['floor']);
    expect(trail).toEqual([{ layer: 'floor', said: 'refuse', fact: 'floor fact' }]);
  });

  it('checks floor, data guard, persona, team scope, MCP, then policy and rules, and a refusal beats a later allow', () => {
    const calls: string[] = [];
    const probe = (layer: string, step: Step | null = null) => () => { calls.push(layer); return step; };
    const { step } = evaluateRequest({ policy: probe('policy', { allow: true, layer: 'rule', reason: 'ok', fact: 'ok' }), teamScope: probe('teamScope'), dataGuard: probe('dataGuard'), mcp: probe('mcp'), persona: probe('persona', refuse('persona')), floor: probe('floor') }, 'request');
    expect(calls).toEqual(['floor', 'dataGuard', 'persona']);
    expect(step).toMatchObject({ allow: false, layer: 'persona' });
  });

  it('asks when nothing decides, and marks layers that do not apply here as n/a', () => {
    const { step, trail } = evaluateRequest({ floor: () => null }, 'request');
    expect(step).toBeNull();
    expect(trail.map((t) => t.said)).toEqual(['pass', 'n/a', 'n/a', 'n/a', 'n/a', 'n/a']);
  });
});

describe('a thrown check refuses and is named error, never an allow (AC-3)', () => {
  it('in a probe', () => {
    const { step } = evaluateRequest({ persona: () => { throw new Error('boom'); }, policy: () => ({ allow: true, layer: 'policy', reason: 'ok', fact: 'ok' }) }, 'call');
    expect(step).toMatchObject({ allow: false, layer: 'error', reason: 'ERZA could not check this call, so it was refused: boom', outcome: 'refused: check failed' });
  });

  it('in the request path: the policy cannot be read', () => {
    const f = facts({ tool: 'Bash', tier: 'shell', command: 'npm test' });
    Object.defineProperty(f, 'policy', { get() { throw new Error('no policy'); } });
    expect(decideRequest(f)).toMatchObject({ allow: false, decidedBy: 'error', ref: { layer: 'error' } });
  });
});

const rule = { id: 'r1', pattern: 'npm test' };
function facts(over: Partial<RequestFacts> = {}): RequestFacts {
  return { tool: 'Bash', tier: 'shell', command: 'npm test', danger: null, unattended: false, servers: [], policy: undefined, rule: () => null, offer: undefined, granted: () => false, ...over };
}
const mcp = (rules: Record<string, 'allow' | 'deny'>): McpLaunch[] => [{ name: 's', command: 'x', args: [], toolRules: rules } as unknown as McpLaunch];

describe('every row of the decision table yields its decidedBy through decideRequest (AC-2)', () => {
  const by = (f: RequestFacts) => decideRequest(f)?.ref?.layer ?? decideRequest(f)?.decidedBy;
  it.each([
    ['never-allowed command', facts({ danger: { reason: 'fork bomb', refuse: true } }), 'floor'],
    ['persona denies the tier (formerly policy)', facts({ denies: ['shell'] }), 'persona'],
    ['MCP tool deny', facts({ tool: 'mcp__s__t', tier: 'external', servers: mcp({ t: 'deny' }) }), 'mcp'],
    ['MCP tool allow', facts({ tool: 'mcp__s__t', tier: 'external', servers: mcp({ t: 'allow' }) }), 'mcp'],
    ['tier policy allow-logged', facts({ policy: { shell: 'allow-logged' } as ApprovalPolicy }), 'policy'],
    ['command rule', facts({ rule: () => rule }), 'rule'],
    ['unattended', facts({ unattended: true }), 'unattended'],
  ] as const)('%s', (_name, f, layer) => { expect(by(f)).toBe(layer); });

  it('a trusted script is a rule and its reference names it', () => {
    const v = decideRequest(facts({ command: 'W=a; $W x', trusted: true, policy: { shell: 'allow-logged' } as ApprovalPolicy, danger: { reason: 'runs a script', refuse: false, soft: ['script'] } }));
    expect(v).toMatchObject({ allow: true, decidedBy: 'rule' });
    expect(v?.ref?.fact).toMatch(/trusted/);
  });

  it('a session grant carries no layer, as before', () => {
    expect(decideRequest(facts({ offer: { covers: 'x', keys: ['k'] }, granted: () => true }))).toMatchObject({ allow: true, scope: 'session' });
    expect(decideRequest(facts({ offer: { covers: 'x', keys: ['k'] }, granted: () => true }))?.decidedBy).toBeUndefined();
  });

  it('persona beats an MCP allow and the floor beats the persona', () => {
    expect(decideRequest(facts({ tool: 'mcp__s__t', tier: 'external', servers: mcp({ t: 'allow' }), denies: ['external'] }))?.decidedBy).toBe('persona');
    expect(decideRequest(facts({ denies: ['shell'], danger: { reason: 'fork bomb', refuse: true } }))?.decidedBy).toBe('floor');
  });
});

function setup(over: { screen?: () => unknown; teamWrites?: string[]; asks?: boolean; policy?: () => ApprovalPolicy | undefined; match?: () => never | null; timeoutMs?: string; denies?: readonly string[] } = {}) {
  const config = loadConfig({ ...isolatedEnv(tempDir('perm-order')), ACC_APPROVAL_TIMEOUT_MS: over.timeoutMs ?? '600000', ACC_GUARD_BREAKER_REFUSALS: '0' });
  const events: SessionEventBody[] = [];
  const touched = { teamScope: 0, dataGuard: 0, persona: 0, policy: 0, rules: 0 };
  const record = { id: 's1', projectId: 'p1', root: tempDir('perm-order-root'), status: 'running', events: [], turn: 1 } as unknown as SessionRecord;
  if (over.teamWrites) Object.defineProperty(record, 'teamWrites', { get() { touched.teamScope++; return over.teamWrites; } });
  const live = {
    record, abort: new AbortController(), approvals: new Map(), listeners: new Set(), grants: new Set(), written: new WrittenPaths(),
    guard: { screen: () => { touched.dataGuard++; return over.screen?.() ?? null; } } as unknown as DataGuard,
  } as Live;
  const rules = { match: () => { touched.rules++; return over.match?.() ?? null; }, used: () => {}, offer: () => null } as unknown as CommandRules;
  const audit = vi.fn();
  const coordinator = new ApprovalCoordinator({ config, audit, policy: () => { touched.policy++; return over.policy?.(); }, trusted: () => false, runUnreadable: () => false, rules, emit: (_l, body) => events.push(body), asks: () => over.asks ?? true, breaker: () => {} });
  const denied = over.denies ?? [];
  const gate: TurnGate = { unattended: false, servers: [], signal: new AbortController().signal, open: () => true, runtime: { name: 'Test', approvals: true }, policy: { deniedTiers: { includes: (t: string) => { touched.persona++; return denied.includes(t); } } as never, dataGuard: { on: true, mode: 'block' } } };
  return { coordinator, live, gate, events, touched, audit, config };
}
const last = (events: SessionEventBody[]) => events.findLast((e) => e.kind === 'approval') as Extract<SessionEvent, { kind: 'approval' }>;
const ask = (s: ReturnType<typeof setup>, tool: string, command: string) => s.coordinator.request(s.live, s.gate)(tool, command, new AbortController().signal, undefined, { command });

describe('a call the floor refuses never reaches a later check (AC-18)', () => {
  it('on the hook: no persona, team scope or data guard check runs', () => {
    const s = setup({ teamWrites: ['src/**'], asks: false, denies: ['shell'] });
    expect(s.coordinator.floor(s.live, s.gate)('Bash', 'rm -rf /', { command: 'rm -rf /' })).toMatch(/never runs this/);
    expect(s.touched).toMatchObject({ teamScope: 0, dataGuard: 0, persona: 0 });
    expect(last(s.events)).toMatchObject({ decidedBy: 'floor', ref: { layer: 'floor' } });
  });

  it('on the hook: a data guard block stops before the persona and team scope', () => {
    const s = setup({ teamWrites: ['src/**'], asks: false, denies: ['network'], screen: () => ({ block: true, reason: 'a secret was read' }) });
    expect(s.coordinator.floor(s.live, s.gate)('WebFetch', 'https://example.test', {})).toMatch(/data guard stopped this/);
    expect(s.touched).toMatchObject({ dataGuard: 1, persona: 0, teamScope: 0 });
    expect(last(s.events)).toMatchObject({ decidedBy: 'dataGuard' });
    expect(s.audit.mock.calls.at(-1)![0]).toMatchObject({ outcome: 'refused: data guard' });
  });

  it('on the hook: a persona refusal stops before the team scope', () => {
    const s = setup({ teamWrites: ['src/**'], asks: false, denies: ['shell'] });
    expect(s.coordinator.floor(s.live, s.gate)('Bash', 'ls', { command: 'ls' })).toMatch(/persona may not use shell/);
    expect(s.touched.teamScope).toBe(0);
    expect(last(s.events)).toMatchObject({ decidedBy: 'persona', ref: { layer: 'persona', tier: 'shell' } });
  });

  it('on the hook: a write outside the task scope is teamScope, not floor', () => {
    const s = setup({ teamWrites: ['src/**'], asks: false });
    const outside = { paths: [`${s.live.record.root}/docs/x.md`] };
    expect(s.coordinator.floor(s.live, s.gate)('Write', 'docs/x.md', outside)).toMatch(/outside the files the lead gave this task/);
    expect(last(s.events)).toMatchObject({ decidedBy: 'teamScope' });
    expect(s.audit.mock.calls.at(-1)![0]).toMatchObject({ outcome: 'refused: outside write scope' });
  });

  it('on a request: the floor refuses before the persona, the policy or the rules are read', async () => {
    const s = setup({ denies: ['shell'] });
    expect((await ask(s, 'Bash', 'rm -rf /')).allow).toBe(false);
    expect(s.touched).toMatchObject({ persona: 0, policy: 0, rules: 0 });
    expect(last(s.events)).toMatchObject({ decidedBy: 'floor' });
  });

  it('on a request: a persona refusal never reaches the policy or the rules', async () => {
    const s = setup({ denies: ['shell'], policy: () => ({ shell: 'allow-logged' } as ApprovalPolicy), match: () => ({ id: 'r', pattern: 'npm test' }) as never });
    expect((await ask(s, 'Bash', 'npm test')).allow).toBe(false);
    expect(s.touched).toMatchObject({ persona: 1, policy: 0, rules: 0 });
    expect(last(s.events)).toMatchObject({ decidedBy: 'persona', ref: { layer: 'persona', tier: 'shell' } });
    expect(s.audit.mock.calls.at(-1)![0]).toMatchObject({ outcome: 'denied by persona' });
  });
});

describe('what ERZA settles itself is recorded with a reference', () => {
  it('a rule allow carries the rule id; a tier policy allow carries the tier', async () => {
    const s = setup({ match: () => ({ id: 'r9', pattern: 'npm test' }) as never });
    expect((await ask(s, 'Bash', 'npm test')).allow).toBe(true);
    expect(last(s.events)).toMatchObject({ decidedBy: 'rule', ref: { layer: 'rule', ruleId: 'r9' } });
    const p = setup({ policy: () => ({ shell: 'allow-logged' } as ApprovalPolicy) });
    expect((await ask(p, 'Bash', 'npm run build')).allow).toBe(true);
    expect(last(p.events)).toMatchObject({ decidedBy: 'policy', ref: { layer: 'policy', tier: 'shell' } });
    expect(p.audit.mock.calls.at(-1)![0]).toMatchObject({ outcome: 'allowed by policy' });
  });

  it('a check that threw is named error on the hook and on a request (AC-3)', async () => {
    const hook = setup({ screen: () => { throw new Error('boom'); } });
    expect(hook.coordinator.floor(hook.live, hook.gate)('WebFetch', 'x', {})).toBe('ERZA could not check this call, so it was refused: boom');
    expect(last(hook.events)).toMatchObject({ decidedBy: 'error', ref: { layer: 'error' } });
    const req = setup({ match: () => { throw new Error('bad rule'); } });
    expect(await ask(req, 'Bash', 'npm test')).toEqual({ allow: false, reason: 'ERZA could not check this request, so it was refused: bad rule' });
    expect(last(req.events)).toMatchObject({ decidedBy: 'error' });
    const policy = setup({ policy: () => { throw new Error('no read'); } });
    expect((await ask(policy, 'Bash', 'npm test')).allow).toBe(false);
  });

  it('the approval time limit settles as expired with decidedBy timeout (AC-4)', async () => {
    const s = setup({ timeoutMs: '20' });
    const answer = await ask(s, 'Bash', 'npm run build');
    expect(answer).toEqual({ allow: false, reason: 'No decision within the approval time limit.' });
    expect(last(s.events)).toMatchObject({ state: 'expired', decidedBy: 'timeout', ref: { layer: 'timeout' } });
  });

  it('a person answering leaves decidedBy and ref off', async () => {
    const s = setup();
    const pending = ask(s, 'Bash', 'npm run build');
    const id = (s.events.find((e) => e.kind === 'approval') as Extract<SessionEvent, { kind: 'approval' }>).approvalId;
    s.live.record.events.push({ ...(s.events.find((e) => e.kind === 'approval') as SessionEventBody), seq: 1, at: new Date().toISOString(), turn: 1 } as SessionEvent);
    s.coordinator.decide(s.live, id, 'allow');
    await pending;
    expect(last(s.events).decidedBy).toBeUndefined();
    expect(last(s.events).ref).toBeUndefined();
  });
});
