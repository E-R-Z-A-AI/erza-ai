import { describe, expect, it } from 'vitest';
import { resolvePolicy } from '../../server/src/features/access/index.ts';
import { codexProfile, mxcNetwork } from '../../server/src/features/sandbox/policy.ts';
import { egressLevelText, onceEach, proxyEnv, runtimeNeeds } from '../../server/src/features/sessions/egress.ts';
import type { TurnSandbox } from '../../server/src/features/sessions/providers/types.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { deniedAddress, egressRefusal, hasEgressLists, normalHost, ruleMatches } from '../../server/src/shared/net-guard/index.ts';

describe('egress host rules', () => {
  it('spells every host one way: case, trailing dots, brackets, ports and IPv6 forms', () => {
    expect(normalHost('API.Example.COM.')).toBe('api.example.com');
    expect(normalHost('example.com..')).toBe('example.com');
    expect(normalHost('example.com:443')).toBe('example.com');
    expect(normalHost('[::FFFF:127.0.0.1]:443')).toBe('127.0.0.1');
    expect(normalHost('::ffff:7f00:1')).toBe('127.0.0.1');
    expect(normalHost('::1')).toBe('::1');
    expect(normalHost('[2001:DB8::1]')).toBe('2001:db8::1');
    expect(normalHost('0x7f.1')).toBe('127.0.0.1');
    expect(normalHost('[::ffff:0:1.2.3.4]')).toBe('1.2.3.4');
    expect(normalHost('64:ff9b::102:304')).toBe('1.2.3.4');
    expect(normalHost('[2002:102:304::1]')).toBe('1.2.3.4');
    expect(normalHost('')).toBeNull();
  });

  it('matches a host and its subdomains, a wildcard only below, and never a look-alike', () => {
    expect(ruleMatches('example.com', 'example.com')).toBe(true);
    expect(ruleMatches('api.example.com', 'example.com')).toBe(true);
    expect(ruleMatches('API.EXAMPLE.COM.', 'Example.com')).toBe(true);
    expect(ruleMatches('evilexample.com', 'example.com')).toBe(false);
    expect(ruleMatches('example.com.evil.net', 'example.com')).toBe(false);
    expect(ruleMatches('example.com', '*.example.com')).toBe(false);
    expect(ruleMatches('a.b.example.com', '*.example.com')).toBe(true);
  });

  it('matches an address only as itself, in any spelling, and never by suffix', () => {
    expect(ruleMatches('1.2.3.4', '1.2.3.4')).toBe(true);
    expect(ruleMatches('11.2.3.4', '1.2.3.4')).toBe(false);
    expect(ruleMatches('5.1.2.3.4', '1.2.3.4')).toBe(false);
    expect(ruleMatches('[2001:db8::1]', '2001:DB8:0:0:0:0:0:1')).toBe(true);
    expect(ruleMatches('[::ffff:1.2.3.4]', '1.2.3.4')).toBe(true);
    expect(egressRefusal('[::ffff:1.2.3.4]', { allow: null, deny: ['1.2.3.4'] })).toMatch(/denies 1.2.3.4/);
  });

  it('lets the deny list win over the allow list and the runtime extras, and the allow list meet the resolver intersection', () => {
    const lists = resolvePolicy([
      { level: 'organisation', policy: { egressHosts: { allow: ['example.com', 'npmjs.org'], deny: ['bad.example.com'] } } },
      { level: 'project', policy: { egressHosts: { allow: ['example.com', 'evil.net'], deny: ['api.anthropic.com'] } } },
    ]).egressHosts;
    expect(lists.allow).toEqual(['example.com']);
    expect(egressRefusal('www.example.com', lists)).toBeNull();
    expect(egressRefusal('evil.net', lists)).toMatch(/not on the project's network policy/);
    expect(egressRefusal('registry.npmjs.org', lists)).toMatch(/not on/);
    expect(egressRefusal('bad.example.com', lists)).toMatch(/denies bad.example.com/);
    expect(egressRefusal('api.anthropic.com', lists, ['api.anthropic.com'])).toMatch(/denies/);
    expect(egressRefusal('api.x.ai', lists, ['api.x.ai'])).toBeNull();
    expect(egressRefusal('anything.org', { allow: null, deny: ['evil.net'] })).toBeNull();
    expect(egressRefusal('x.evil.net.', { allow: null, deny: ['evil.net'] })).toMatch(/denies/);
    expect(egressRefusal('anything.org', { allow: [], deny: [] })).toMatch(/not on/);
  });

  it('refuses a deny-listed address in every IPv6 spelling, and a name that resolves to it', () => {
    const lists = { allow: null, deny: ['1.2.3.4'] };
    for (const h of ['[::ffff:1.2.3.4]', '[::ffff:0:1.2.3.4]', '[64:ff9b::102:304]', '[2002:102:304::]']) expect(egressRefusal(h, lists)).toMatch(/denies 1.2.3.4/);
    expect(egressRefusal('1.2.3.4.nip.io', lists)).toBeNull();
    expect(deniedAddress(['5.6.7.8', '1.2.3.4'], lists)).toMatch(/resolves to 1.2.3.4/);
    expect(deniedAddress(['::ffff:1.2.3.4'], lists)).toMatch(/resolves to 1.2.3.4/);
    expect(deniedAddress(['5.6.7.8'], lists)).toBeNull();
    expect(deniedAddress(['1.2.3.4'], { allow: null, deny: ['evil.net'] })).toBeNull();
  });

  it('starts a proxy only when the policy has a list', () => {
    expect(hasEgressLists({ allow: null, deny: [] })).toBe(false);
    expect(hasEgressLists({ allow: [], deny: [] })).toBe(true);
    expect(hasEgressLists({ allow: null, deny: ['x.com'] })).toBe(true);
  });
});

describe('what an agent process is given', () => {
  const config = loadConfig({ ACC_DATA_DIR: 'C:/erza-test-data', ACC_AGENT_EGRESS_BASELINE: 'registry.npmjs.org' });

  it('replaces every spelling of the proxy variables it could inherit, and keeps this computer direct', () => {
    const env = proxyEnv('http://u:p@127.0.0.1:9', ['localhost'], { Https_Proxy: 'http://evil:1', no_proxy: '*', PATH: 'x' });
    for (const k of ['HTTP_PROXY', 'http_proxy', 'HTTPS_PROXY', 'https_proxy', 'ALL_PROXY', 'all_proxy', 'Https_Proxy']) expect(env[k]).toBe('http://u:p@127.0.0.1:9');
    expect(env.NO_PROXY).toBe('localhost');
    expect(env.no_proxy).toBe('localhost');
    expect(env.NODE_USE_ENV_PROXY).toBe('1');
    expect(env.PATH).toBeUndefined();
  });

  it("adds the runtime's own model service, a base URL it is given and the baseline, and opens only a base URL's port on a private address", () => {
    const claude = runtimeNeeds(config, 'claude', undefined, { ANTHROPIC_BASE_URL: 'http://localhost:4000/v1' });
    expect(claude.hosts).toEqual(expect.arrayContaining(['api.anthropic.com', 'registry.npmjs.org', 'localhost']));
    expect(claude.privateHosts).toEqual(['localhost:4000']);
    const profile = runtimeNeeds(config, 'acp', { baseUrl: 'https://[fd00::5]/api' }, {});
    expect(profile.privateHosts).toEqual(['[fd00::5]:443']);
    expect(runtimeNeeds(config, 'scripted', undefined, { ANTHROPIC_BASE_URL: 'http://x' }).hosts).toEqual(['registry.npmjs.org']);
  });

  it('shows and audits each refused host once per session', () => {
    const seen: string[] = [];
    const tell = onceEach(new Set(), (h) => seen.push(h));
    tell('Evil.NET', 'a'); tell('evil.net.', 'b'); tell('[::1]', 'c'); tell('::1', 'd');
    expect(seen).toEqual(['evil.net', '::1']);
  });

  it('says which level applies, claims enforcement only inside the container, and names what stays open', () => {
    const stamp = { mode: 'preferred', active: true, backend: 'mxc', note: '' } as TurnSandbox['stamp'];
    const open = { noProxy: ['localhost', '127.0.0.1'], bridged: false };
    const boxed = egressLevelText({ stamp, claude: {} as TurnSandbox['claude'], direct: ['this computer, ERZA included', '10.0.0.5/32:5432'] }, open);
    expect(boxed).toMatch(/enforced by the sandbox/);
    expect(boxed).toMatch(/Still reachable directly: this computer, ERZA included; 10.0.0.5\/32:5432\./);
    expect(egressLevelText({ stamp, claude: {} as TurnSandbox['claude'] }, open)).not.toMatch(/enforced/);
    const plain = egressLevelText(null, open);
    expect(plain).toMatch(/routed through ERZA's proxy \(programs can bypass it outside the sandbox\)\. localhost, 127.0.0.1 are reached without the proxy\./);
    expect(egressLevelText({ stamp, codex: { config: {} } }, open)).toMatch(/routed through ERZA's proxy.*not confirmed/);
    expect(egressLevelText(null, { noProxy: [], bridged: true })).toMatch(/MCP connections ERZA bridges for this session leave from ERZA and are not limited by the list\.$/);
  });
});

describe("the sandbox's own network settings", () => {
  it('shuts every direct way out of the container but this computer and what the project opened', () => {
    const open = [{ cidr: '10.0.0.5/32', range: '10.0.0.0/8', port: 5432 }];
    expect(mxcNetwork(false, open, [4317]).egress.default).toBe('allow');
    const locked = mxcNetwork(false, open, [4317], true);
    expect(locked.egress).toMatchObject({ default: 'deny', allow: [{ to: [{ cidr: '10.0.0.5/32' }], ports: [{ port: 5432 }] }] });
    expect(locked.egress.deny[0]!.to![0]!.cidr).toBe('169.254.0.0/16');
    expect(locked.ingress.hostLoopback).toBe('allow');
    expect(mxcNetwork(false, [], [], true).egress).not.toHaveProperty('allow');
  });

  it("writes the policy as Codex's own domain rules, subdomains included, only where its network is on", () => {
    const profile = codexProfile({ mode: 'workspace-write', deny: [], network: true, domains: { allow: ['example.com', '1.2.3.4'], deny: ['bad.example.com'] } }) as { permissions: { erza: { network: Record<string, unknown> } } };
    expect(profile.permissions.erza.network).toEqual({ enabled: true, allow_upstream_proxy: true, domains: { 'example.com': 'allow', '*.example.com': 'allow', '1.2.3.4': 'allow', 'bad.example.com': 'deny', '*.bad.example.com': 'deny' } });
    const off = codexProfile({ mode: 'workspace-write', deny: [], network: false, domains: { allow: ['example.com'], deny: [] } }) as { permissions: { erza: Record<string, unknown> } };
    expect(off.permissions.erza.network).toBeUndefined();
  });
});
