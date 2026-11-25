import { describe, expect, it } from 'vitest';
import type { Policy } from '../../server/src/features/access/index.ts';
import { policyGate } from '../../server/src/features/workflows/engine/policy-gate.ts';
import { modelStep } from '../../server/src/features/workflows/engine/model-step.ts';
import { egressRefusal } from '../../server/src/features/workflows/engine/http-step.ts';

const OPEN = { egressHosts: { allow: null, deny: [] }, monthlyUsdCap: null, allowedModels: null, deniedTiers: [], approvalRequired: [], dataGuard: { on: false, mode: 'warn' }, locked: [] } as unknown as Policy;
const scope = { kind: 'personal', id: 'me' } as never;
const gateWith = (policy: Policy, notifyUrl: string) => policyGate({ policies: { effective: async () => policy }, runs: { monthSpend: async () => 0 }, modelOf: () => null, notifyUrl });
const notify = { kind: 'notify' as const, runId: 'r', nodeId: 'n', scope, projectId: null };

describe('the notification address is checked against the egress policy', () => {
  it('allow-list, deny-list beating allow, subdomains and metadata addresses', async () => {
    const allow = (hosts: string[], deny: string[] = []) => ({ ...OPEN, egressHosts: { allow: hosts, deny } }) as Policy;
    expect(await gateWith(OPEN, 'https://hooks.example.com/x')(notify)).toBeNull();
    expect(await gateWith(allow(['example.com']), 'https://hooks.example.com/x')(notify)).toBeNull();
    expect(await gateWith(allow(['other.com']), 'https://hooks.example.com/x')(notify)).toMatch(/notification address is refused.*allows only other.com/);
    expect(await gateWith(allow(['example.com'], ['hooks.example.com']), 'https://hooks.example.com/x')(notify)).toMatch(/denies hooks.example.com/);
    expect(await gateWith(OPEN, 'http://169.254.169.254/latest')(notify)).toMatch(/metadata/);
    expect(await policyGate({ policies: { effective: async () => allow([]) }, runs: { monthSpend: async () => 0 }, modelOf: () => null })(notify)).toBeNull();
  });

  it('reads *.x.com, case, trailing dots and IPv6 forms the same way the agent proxy does', () => {
    const deny = (d: string[]) => ({ ...OPEN, egressHosts: { allow: null, deny: d } }) as Policy;
    expect(egressRefusal('https://hooks.example.com/x', deny(['*.example.com']))).toMatch(/denies hooks.example.com/);
    expect(egressRefusal('https://example.com/x', deny(['*.example.com']))).toBeNull();
    expect(egressRefusal('https://HOOKS.Example.COM./x', deny(['example.com']))).toMatch(/denies/);
    expect(egressRefusal('http://[::ffff:203.0.113.7]/', deny(['203.0.113.7']))).toMatch(/denies/);
  });
});

describe('a model provider call is checked against the egress policy of its step', () => {
  const profile = { id: 'p', runtime: 'api', model: 'm', launch: { baseUrl: 'http://blocked.example.com/v1', keyEnv: 'K' } };
  const deps = (egress: (r: unknown) => Promise<(url: string) => string | null>) => modelStep({ profiles: { resolve: () => profile as never }, env: { K: 'key' }, providerKey: async () => undefined, maxTokens: 10, price: () => null, egress } as never);
  const request = { runId: 'r', nodeId: 'n', attempt: 1, scope, runAs: 'me', projectId: null, signal: new AbortController().signal, emit: () => {}, profileId: 'p', prompt: 'hi' } as never;

  it('refuses before anything is sent, naming the policy', async () => {
    const asked: string[] = [];
    const run = deps(async () => (url) => { asked.push(url); return 'Policy allows only a.com; blocked.example.com is not among them.'; });
    await expect(run(request)).rejects.toThrow(/model call was refused.*allows only a.com|allows only a.com/);
    expect(asked[0]).toContain('blocked.example.com');
  });
});
