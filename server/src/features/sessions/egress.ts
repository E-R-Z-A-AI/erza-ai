import type { Config } from '../../shared/config.ts';
import type { AgentKeyRuntime } from '../../shared/config/agent-env.ts';
import { hasEgressLists, normalHost, startPolicyProxy, type EgressLists, type PolicyProxy } from '../../shared/net-guard/index.ts';
import type { ProfileLaunch, TurnSandbox } from './providers/types.ts';

type Settings = Pick<Config, 'agentEgressBaseline' | 'agentEgressRuntimeHosts' | 'agentEgressNoProxy' | 'agentEnvKeys' | 'egressDnsTimeoutMs' | 'port' | 'runnerAdminPort'>;

export interface TurnEgress { proxy: PolicyProxy; env: Record<string, string>; lists: { allow: string[] | null; deny: string[] } }

const PROXY_VARS = ['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY'];
const NO_PROXY = 'NO_PROXY';

const runtimeOf = (s: Settings, id: string): AgentKeyRuntime | null => (id in s.agentEgressRuntimeHosts ? (id as AgentKeyRuntime) : null);

// The model service the runtime is pointed at: a profile's endpoint, or a *_BASE_URL variable it is given.
function baseUrls(s: Settings, runtime: AgentKeyRuntime | null, launch: ProfileLaunch | undefined, source: NodeJS.ProcessEnv): URL[] {
  const names = new Set([...(runtime ? s.agentEnvKeys[runtime] : []), ...(launch?.envNames ?? [])].map((n) => n.toUpperCase()).filter((n) => n.endsWith('_BASE_URL')));
  const found = [launch?.baseUrl, launch?.ollama?.base, ...Object.entries(source).filter(([k]) => names.has(k.toUpperCase())).map(([, v]) => v)];
  return found.flatMap((u) => { try { return u ? [new URL(u)] : []; } catch { return []; } });
}

export function runtimeNeeds(s: Settings, runtimeId: string, launch?: ProfileLaunch, source: NodeJS.ProcessEnv = process.env): { hosts: string[]; privateHosts: string[] } {
  const runtime = runtimeOf(s, runtimeId);
  const urls = baseUrls(s, runtime, launch, source);
  const hosts = urls.map((u) => normalHost(u.hostname)).filter((h): h is string => !!h);
  // Only the base URL's own port opens a private address, so a local model endpoint works and nothing else there does.
  const privateHosts = urls.flatMap((u) => { const h = normalHost(u.hostname); const port = u.port || (u.protocol === 'https:' ? '443' : '80'); return h ? [h.includes(':') ? `[${h}]:${port}` : `${h}:${port}`] : []; });
  return { hosts: [...new Set([...(runtime ? s.agentEgressRuntimeHosts[runtime] : []), ...s.agentEgressBaseline, ...hosts])], privateHosts: [...new Set(privateHosts)] };
}

// Every spelling of the proxy variables the runtime could inherit is replaced, so no other value survives beside ERZA's.
export function proxyEnv(url: string, noProxy: string[], source: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const value = (name: string) => (name.toUpperCase() === NO_PROXY ? noProxy.join(',') : url);
  const names = [...PROXY_VARS, NO_PROXY].flatMap((n) => [n, n.toLowerCase()]);
  const inherited = Object.keys(source).filter((k) => names.includes(k.toUpperCase()));
  return { ...Object.fromEntries([...names, ...inherited].map((n) => [n, value(n)])), NODE_USE_ENV_PROXY: '1' };
}

// No list in the policy: null, and the runtime starts exactly as before. A proxy that cannot start throws, so the turn does not.
export async function startTurnEgress(s: Settings, input: { runtime: string; launch?: ProfileLaunch; lists: EgressLists; onRefused: (host: string, why: string) => void }): Promise<TurnEgress | null> {
  if (!hasEgressLists(input.lists)) return null;
  const needs = runtimeNeeds(s, input.runtime, input.launch);
  const proxy = await startPolicyProxy({ lists: input.lists, extra: needs.hosts, privateHosts: needs.privateHosts, dnsTimeoutMs: s.egressDnsTimeoutMs, refusedPorts: [s.port, s.runnerAdminPort], onRefused: input.onRefused });
  return { proxy, env: proxyEnv(proxy.url, s.agentEgressNoProxy), lists: { allow: input.lists.allow === null ? null : [...input.lists.allow, ...needs.hosts], deny: [...input.lists.deny] } };
}

// What the session is told, built from what is actually open: enforced only where the sandbox shuts every other way out.
export function egressLevelText(sandbox: TurnSandbox | null, open: { noProxy: string[]; bridged: boolean }): string {
  const bridged = open.bridged ? " MCP connections ERZA bridges for this session leave from ERZA and are not limited by the list." : '';
  if (sandbox?.stamp.active && sandbox.claude && sandbox.direct) return `Network: limited to this project's policy, enforced by the sandbox: every other connection goes through ERZA's proxy. Still reachable directly: ${sandbox.direct.join('; ')}.${bridged}`;
  const codex = sandbox?.stamp.active && sandbox.codex ? " Codex's sandbox is given the same list, which ERZA has not confirmed it enforces on this computer." : '';
  const local = open.noProxy.length ? ` ${open.noProxy.join(', ')} ${open.noProxy.length === 1 ? 'is' : 'are'} reached without the proxy.` : '';
  return `Network: limited to this project's policy, routed through ERZA's proxy (programs can bypass it outside the sandbox).${local}${codex}${bridged}`;
}

// A host refused again in the same session is not audited or shown again.
export const onceEach = (seen: Set<string>, act: (host: string, why: string) => void) => (host: string, why: string) => {
  const h = normalHost(host) ?? host;
  if (seen.has(h)) return;
  seen.add(h);
  act(h, why);
};
