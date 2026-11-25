import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import { publicGate, type ExposedRef } from '../../server/src/shared/public-gate.ts';
import { publicHosts } from '../../server/src/shared/remote.ts';
import { guard } from '../../server/src/shared/security.ts';
import { exposure } from '../../server/src/features/workflows/triggers/exposure.ts';
import type { Config } from '../../server/src/shared/config.ts';

const PUB = 'hooks.example.com';
const config = { port: 4517, remoteHosts: [], remoteUsers: [], remoteFull: false, remoteAuditMs: 1, allowedOrigins: [], auditDetailChars: 300 } as unknown as Config;

function app(exposed: (r: ExposedRef) => Promise<boolean>) {
  const audit: string[] = [];
  const gate = publicGate({ hosts: [PUB], exposed, audit: (n) => audit.push(`${n.action}: ${n.detail}`) });
  const a = new Hono();
  a.use('*', guard(config, 'owner-token', (n) => audit.push(`${n.action}: ${n.detail}`), { leadsTeam: () => false, flaggedApproval: () => false }, undefined, undefined, gate));
  a.all('*', (c) => c.text('reached'));
  const hit = (path: string, init: RequestInit & { host?: string } = {}) => a.request(path, { ...init, headers: { host: init.host ?? PUB, ...(init.headers as Record<string, string> | undefined) } });
  return { hit, audit };
}

const onlyW1 = async (r: ExposedRef) => 'workflowId' in r ? r.workflowId === 'w1' : r.runId === 'r1';

describe('the public gate', () => {
  it('lets an exposed workflow\'s hook and form paths through on a tunnel host', async () => {
    const { hit } = app(onlyW1);
    for (const [path, method] of [['/hooks/workflows/w1', 'POST'], ['/hooks/workflows/w1', 'GET'], ['/forms/w1', 'GET'], ['/forms/w1', 'POST'], ['/forms/runs/r1/more', 'GET']]) {
      const res = await hit(path, { method });
      expect(await res.text(), `${method} ${path}`).toBe('reached');
    }
  });

  it('answers 404 and audits, without content, for anything else on a tunnel host', async () => {
    const { hit, audit } = app(onlyW1);
    for (const path of ['/api/workflows', '/', '/hooks/workflows/runs/r1/resume/n1', '/hooks/workflows/w2', '/hooks/workflows/w1/extra', '/forms/w2', '/forms/runs/r2/more', '/hooks/services/c1', '/hooks/workflows/runs/r1/message']) {
      expect((await hit(path, { method: 'POST' })).status, path).toBe(404);
    }
    expect((await hit('/hooks/workflows/w1', { method: 'PUT' })).status).toBe(404);
    expect(audit.length).toBeGreaterThanOrEqual(10);
    expect(audit.every((l) => l.startsWith('public inbound refused: tunnel host'))).toBe(true);
    expect(audit.join('\n')).not.toMatch(/w2|r2|api/);
  });

  it('fails closed when the exposure lookup throws', async () => {
    const { hit } = app(async () => { throw new Error('db'); });
    expect((await hit('/hooks/workflows/w1', { method: 'POST' })).status).toBe(404);
  });

  it('leaves other hosts to the usual rules: a forwarded or Funnel request on a non-public host is still refused', async () => {
    const { hit } = app(onlyW1);
    expect((await hit('/hooks/workflows/w1', { method: 'POST', host: 'localhost:4517' })).status).toBe(200);
    expect((await hit('/hooks/workflows/w1', { method: 'POST', host: 'localhost:4517', headers: { 'x-forwarded-for': '1.2.3.4' } })).status).toBe(403);
    expect((await hit('/hooks/workflows/w1', { method: 'POST', host: 'other.example.com' })).status).toBe(403);
  });

  it('refuses at start a host that is in both lists, a wildcard, an IP or localhost', () => {
    expect(() => publicHosts('a.example.com', ['a.example.com'])).toThrow(/both/);
    expect(() => publicHosts('*.example.com', [])).toThrow(/wildcards/);
    expect(() => publicHosts('10.0.0.1', [])).toThrow();
    expect(() => publicHosts('localhost:4517', [])).toThrow();
    expect(publicHosts(' Hooks.Example.com ,b.example.org', ['x.ts.net'])).toEqual(['hooks.example.com', 'b.example.org']);
  });

  it('counts only a token-mode webhook or token-access form marked exposed, and nothing while the flag is off', async () => {
    const entries: Record<string, { type: string; config: unknown }> = {
      tokenHook: { type: 'trigger.webhook', config: { mode: 'token', secret: 'T', exposure: 'token' } },
      localHook: { type: 'trigger.webhook', config: { mode: 'token', secret: 'T' } },
      signed: { type: 'trigger.webhook', config: { secret: 'T', exposure: 'token' } },
      form: { type: 'trigger.form', config: { title: 'F', access: 'token', secret: 'T', exposure: 'token' } },
      localForm: { type: 'trigger.form', config: { title: 'F' } },
      manual: { type: 'trigger.manual', config: {} },
    };
    const deps = (enabled: boolean) => ({
      gate: () => (enabled ? null : 'off'), runs: { get: async (id: string) => (id === 'r-form' ? { workflowId: 'form', versionId: 'v' } : null) } as never,
      workflows: { get: async (id: string) => ({ workflow: { publishedVersionId: 'v', active: true, id } }), version: async (id: string) => ({ definition: { entry: 's', nodes: [{ id: 's', ...entries[id] }] } }) } as never,
    });
    const on = exposure(deps(true));
    const got = Object.fromEntries(await Promise.all(Object.keys(entries).map(async (k) => [k, await on({ workflowId: k })])));
    expect(got).toEqual({ tokenHook: true, localHook: false, signed: false, form: true, localForm: false, manual: false });
    expect(await on({ runId: 'r-form' })).toBe(true);
    expect(await on({ runId: 'r-none' })).toBe(false);
    expect(await exposure(deps(false))({ workflowId: 'tokenHook' })).toBe(false);
  });
});
