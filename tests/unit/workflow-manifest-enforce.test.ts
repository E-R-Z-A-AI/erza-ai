import { describe, expect, it } from 'vitest';
import type { ManifestView, PermissionManifest } from '../../contracts/permissions.ts';
import type { Policy } from '../../server/src/features/access/index.ts';
import type { GateRequest } from '../../server/src/features/workflows/engine/port.ts';
import { policyGate } from '../../server/src/features/workflows/engine/policy-gate.ts';
import { EMPTY_MANIFEST } from '../../server/src/features/workflows/permissions/diff.ts';
import { ManifestGuard } from '../../server/src/features/workflows/permissions/guard.ts';
import { manifestOf } from '../../server/src/features/workflows/permissions/manifest.ts';
import { policyRefusal } from '../../server/src/features/workflows/permissions/policy-check.ts';
import { httpDefinition } from '../support/workflow-manifest.ts';
import type { WorkflowDefinition } from '../../contracts/workflows.ts';

const OPEN: Policy = { egressHosts: { allow: null, deny: [] }, monthlyUsdCap: null, allowedModels: null, deniedTiers: [], approvalRequired: [], dataGuard: { on: false, mode: 'warn' }, maxPeople: undefined, locked: [] } as unknown as Policy;
const scope = { kind: 'personal', id: 'me' } as GateRequest['scope'];
const req = (over: Partial<GateRequest>): GateRequest => ({ kind: 'http', runId: 'r1', nodeId: 'call', scope, projectId: null, ...over });

async function guardOf(definition: WorkflowDefinition, approved = true, audits: string[] = [], view?: () => Promise<ManifestView>, privateHosts: string[] = []) {
  const manifest = await manifestOf(definition);
  const v: ManifestView = { manifest, hash: 'h', approval: approved ? { versionId: 'v1', hash: 'h', approvedBy: 'x', approvedAt: 'n', widened: [], threeWayOff: false } : null };
  return new ManifestGuard({ runOf: async () => ({ workflowId: 'w', versionId: 'v1' }), view: view ?? (async () => v), timeoutMs: 200, privateHosts, projectHosts: () => privateHosts, audit: (n) => audits.push(`${n.action}|${n.detail}`) });
}

const agentDef = (tools: unknown[]): WorkflowDefinition => ({
  ...httpDefinition('https://a.example.com/'),
  nodes: [{ id: 'start', type: 'trigger.manual', config: {} }, { id: 'ag', type: 'agent.loop', config: { v: 2, profileId: 'p1', prompt: 'x', output: 'page', tools, knowledge: [], memory: { conversationWindow: null, erza: { read: false, write: 'off' } }, guards: [], limits: {}, authority: { defaultApproval: 'risky', remember: null } } }, { id: 'end', type: 'flow.end', config: {} }],
});

describe('the manifest guard refuses what a version was not approved for', () => {
  it('a version with no approval runs nothing, and the refusal is audited', async () => {
    const audits: string[] = [];
    const g = await guardOf(httpDefinition('https://a.example.com/'), false, audits);
    expect(await g.step(req({}))).toMatch(/never approved/);
    expect(audits[0]).toMatch(/^step refused by manifest\|r1: call unapproved http/);
  });

  it('a gate call that belongs to no run (a card estimate, a background summary) is not a workflow step', async () => {
    const g = await guardOf(httpDefinition('https://a.example.com/'), false);
    expect(await g.step(req({ runId: '' }))).toBeNull();
  });

  it('a step that is not in the manifest is refused', async () => {
    const g = await guardOf(httpDefinition('https://a.example.com/'));
    expect(await g.step(req({ nodeId: 'ghost' }))).toMatch(/not part of what was approved/);
    expect(await g.step(req({}))).toBeNull();
  });

  it('a kind of call the step does not need is refused (erza-store, model, network, outbound)', async () => {
    const g = await guardOf(httpDefinition('https://a.example.com/'));
    for (const kind of ['card', 'knowledge', 'model', 'notify', 'code'] as const) expect(await g.step(req({ kind })), kind).toMatch(/was not approved to use/);
  });

  it('a model profile that is not listed is refused', async () => {
    const g = await guardOf({ ...httpDefinition('https://x/'), nodes: [{ id: 'start', type: 'trigger.manual', config: {} }, { id: 'call', type: 'model.call', config: { profileId: 'p1', prompt: 'hi', output: 'page' } }, { id: 'end', type: 'flow.end', config: {} }] });
    expect(await g.step(req({ kind: 'model', profileId: 'p1' }))).toBeNull();
    expect(await g.step(req({ kind: 'model', profileId: 'p2' }))).toMatch(/p2 is not among/);
  });

  it('an agent tool added to a kit after publishing is refused; a listed one passes', async () => {
    const g = await guardOf(agentDef([{ id: 'w', approval: 'inherit', kind: 'workflow', workflowId: 'child' }]));
    expect(await g.step(req({ nodeId: 'ag', kind: 'workflow', toolKey: 'workflow:child' }))).toBeNull();
    expect(await g.step(req({ nodeId: 'ag', kind: 'http', toolKey: 'http:slack.incoming-webhook' }))).toMatch(/not among those approved.*tool kit/);
  });

  it('narrows the egress policy to the hosts of the step, and gives a step with no network none', async () => {
    const g = await guardOf(httpDefinition('https://a.example.com/x'));
    expect((await g.policy({ runId: 'r1', nodeId: 'call' }, OPEN)).egressHosts.allow).toEqual(['a.example.com']);
    const narrower = await g.policy({ runId: 'r1', nodeId: 'call' }, { ...OPEN, egressHosts: { allow: ['b.com'], deny: ['x.com'] } });
    expect(narrower.egressHosts).toEqual({ allow: [], deny: ['x.com'] });
    expect((await g.policy({ runId: 'r1', nodeId: 'start' }, OPEN)).egressHosts.allow).toEqual([]);
    expect((await g.policy({ runId: 'r1', nodeId: 'ghost' }, OPEN)).egressHosts.allow).toEqual([]);
  });

  it('a private host passes only when the step names it exactly, never through a wildcard', async () => {
    const named = await guardOf(httpDefinition('http://127.0.0.1:9/x'), true, [], undefined, ['127.0.0.1', 'localhost']);
    const named1 = await named.policy({ runId: 'r1', nodeId: 'call' }, OPEN);
    expect(named1.egressHosts.allow).toEqual(['127.0.0.1']);
    expect(named1.egressHosts.deny).toEqual(['localhost']);
    const other = await guardOf(httpDefinition('https://a.example.com/x'), true, [], undefined, ['127.0.0.1']);
    expect((await other.policy({ runId: 'r1', nodeId: 'call' }, OPEN)).egressHosts.deny).toEqual(['127.0.0.1']);
    const wild = await guardOf(httpDefinition('{{secret.U}}'), true, [], undefined, ['127.0.0.1']);
    const open = await wild.policy({ runId: 'r1', nodeId: 'call' }, OPEN);
    expect(open.egressHosts.allow).toBeNull();
    expect(open.egressHosts.deny).toEqual(['127.0.0.1']);
  });

  it('a computed address keeps the policy as it is', async () => {
    const g = await guardOf(httpDefinition('{{secret.U}}'));
    expect((await g.policy({ runId: 'r1', nodeId: 'call' }, OPEN)).egressHosts.allow).toBeNull();
  });

  it('a secret that is not listed for the step is refused and audited; a listed one passes', async () => {
    const audits: string[] = [];
    const g = await guardOf(httpDefinition('https://a.example.com/', { headers: { A: '{{secret.KEY}}' } }), true, audits);
    await expect(g.secret('KEY', { runId: 'r1', nodeId: 'call' })).resolves.toBeUndefined();
    await expect(g.secret('OTHER', { runId: 'r1', nodeId: 'call' })).rejects.toThrow(/OTHER is not among/);
    await expect(g.secret('KEY', { runId: 'r1', nodeId: 'start' })).rejects.toThrow();
    expect(audits.some((a) => a.includes('secret'))).toBe(true);
  });

  it('code asking for a host, path or secret beyond its listing is refused', async () => {
    const def: WorkflowDefinition = { ...httpDefinition('https://x/'), nodes: [{ id: 'start', type: 'trigger.manual', config: {} }, { id: 'call', type: 'code.run', config: { language: 'javascript', code: 'return 1', minLevel: 2, output: 'page', egressHosts: ['a.com'], readPaths: ['src'], secrets: ['T'] } }, { id: 'end', type: 'flow.end', config: {} }] };
    const g = await guardOf(def);
    expect(await g.codeRefusal({ runId: 'r1', nodeId: 'call' }, { egressHosts: ['a.com'], readPaths: ['src'], secrets: ['T'] })).toBeNull();
    expect(await g.codeRefusal({ runId: 'r1', nodeId: 'call' }, { egressHosts: ['evil.com'], readPaths: [], secrets: [] })).toMatch(/evil.com/);
    expect(await g.codeRefusal({ runId: 'r1', nodeId: 'call' }, { egressHosts: [], readPaths: ['/etc'], secrets: [] })).toMatch(/\/etc/);
    expect(await g.codeRefusal({ runId: 'r1', nodeId: 'call' }, { egressHosts: [], readPaths: [], secrets: ['OTHER'] })).toMatch(/OTHER/);
  });

  it('fails closed: an error reading the manifest, a slow read and a missing run each refuse', async () => {
    const broken = await guardOf(httpDefinition('https://a.example.com/'), true, [], async () => { throw new Error('db down'); });
    expect(await broken.step(req({}))).toMatch(/could not be established/);
    expect((await broken.policy({ runId: 'r1', nodeId: 'call' }, OPEN)).egressHosts.allow).toEqual([]);
    const slow = await guardOf(httpDefinition('https://a.example.com/'), true, [], () => new Promise(() => {}));
    expect(await slow.step(req({}))).toMatch(/took too long/);
    const lost = new ManifestGuard({ runOf: async () => null, view: async () => { throw new Error('x'); }, timeoutMs: 100 });
    expect(await lost.step(req({}))).toMatch(/could not be found/);
  });

  it('the policy gate asks the guard first and keeps its own checks', async () => {
    const g = await guardOf(httpDefinition('https://a.example.com/'), false);
    const gate = policyGate({ policies: { effective: async () => OPEN }, runs: { monthSpend: async () => 0 }, modelOf: () => null, guard: g });
    expect(await gate(req({}))).toMatch(/never approved/);
    const ok = policyGate({ policies: { effective: async () => OPEN }, runs: { monthSpend: async () => 0 }, modelOf: () => null, guard: await guardOf(httpDefinition('https://a.example.com/')) });
    expect(await ok(req({}))).toBeNull();
    const denied = policyGate({ policies: { effective: async () => ({ ...OPEN, deniedTiers: ['network'] }) }, runs: { monthSpend: async () => 0 }, modelOf: () => null, guard: await guardOf(httpDefinition('https://a.example.com/')) });
    expect(await denied(req({}))).toMatch(/denies the network tier/);
  });
});

describe('publishing refuses a manifest beyond the policy or the floor', () => {
  const manifest = async (url: string): Promise<PermissionManifest> => manifestOf(httpDefinition(url));
  it('names the reason in plain words', async () => {
    expect(policyRefusal(await manifest('https://a.example.com/'), OPEN, () => null)).toBeNull();
    expect(policyRefusal(await manifest('http://169.254.169.254/latest'), OPEN, () => null)).toMatch(/metadata/);
    expect(policyRefusal(await manifest('https://a.example.com/'), { ...OPEN, egressHosts: { allow: ['b.com'], deny: [] } }, () => null)).toMatch(/allows only b.com/);
    expect(policyRefusal(await manifest('https://a.example.com/'), { ...OPEN, egressHosts: { allow: null, deny: ['example.com'] } }, () => null)).toMatch(/denies a.example.com/);
    expect(policyRefusal(await manifest('https://a.example.com/'), { ...OPEN, deniedTiers: ['network'] }, () => null)).toMatch(/denies the network tier/);
    expect(policyRefusal(EMPTY_MANIFEST, { ...OPEN, deniedTiers: ['network'] }, () => null)).toBeNull();
  });
});
