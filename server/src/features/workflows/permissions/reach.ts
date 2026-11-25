import type { ManifestRisk, NodeReach } from '../../../../../contracts/permissions.ts';
import type { WorkflowNode } from '../../../../../contracts/workflows.ts';
import type { NodeModule, NodeReachFacts } from '../nodes/module.ts';
import { hostsIn, profilesIn, secretsIn } from './scan.ts';

const uniq = (xs: readonly string[]) => [...new Set(xs)].sort();

export function mergeConnections(list: { connectionId: string; scopes: string[] }[]): NodeReach['connections'] {
  const by = new Map<string, Set<string>>();
  for (const c of list) { const s = by.get(c.connectionId) ?? new Set<string>(); c.scopes.forEach((x) => s.add(x)); by.set(c.connectionId, s); }
  return [...by].sort(([a], [b]) => (a < b ? -1 : 1)).map(([connectionId, s]) => ({ connectionId, scopes: [...s].sort() }));
}

export function reachOf(node: WorkflowNode, mod: NodeModule, config: unknown, more: NodeReachFacts = {}): NodeReach {
  const needs = mod.traits.needs;
  const own = mod.traits.reach?.(config) ?? {};
  const has = (n: string) => (needs as readonly string[]).includes(n);
  const risk: ManifestRisk | null = more.risk ?? own.risk ?? mod.traits.riskFor?.(config) ?? null;
  const connections = mergeConnections([...(own.connections ?? []), ...(more.connections ?? [])]);
  const hosts = uniq([...(has('network') && !mod.traits.reach ? hostsIn(config) : []), ...(own.hosts ?? []), ...(more.hosts ?? [])]);
  const secrets = uniq([...(has('secrets') ? secretsIn(config) : []), ...(own.secrets ?? []), ...(more.secrets ?? [])]);
  const profiles = uniq([...(has('model') ? profilesIn(config) : []), ...(own.profiles ?? []), ...(more.profiles ?? [])]);
  return {
    type: node.type, needs: uniq(needs), connections, hosts, secrets, paths: uniq([...(own.paths ?? []), ...(more.paths ?? [])]), profiles,
    tools: uniq([...(own.tools ?? []), ...(more.tools ?? [])]), workflows: uniq([...(own.workflows ?? []), ...(more.workflows ?? [])]),
    risk, code: own.code === true, inbound: own.inbound ?? null, untrusted: mod.traits.untrusted === true,
    outbound: has('network') || has('outbound') || risk !== null,
    spendCapUsd: own.spendCapUsd ?? null,
  };
}
