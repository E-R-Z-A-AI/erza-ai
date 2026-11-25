import type { AgentTool } from '../../../../../contracts/workflow-agent.ts';
import { agentConfig } from '../../../../../contracts/workflow-agent.ts';
import type { ManifestRisk, NodeReach, PermissionManifest } from '../../../../../contracts/permissions.ts';
import type { WorkflowDefinition } from '../../../../../contracts/workflows.ts';
import { MANIFEST_LIMIT_DEFAULTS } from '../../../shared/config/workflow-permissions.ts';
import { ALL_MODULES } from '../nodes/index.ts';
import { mergeConnections, reachOf } from './reach.ts';

export class ManifestError extends Error {
  readonly code: 'unknown-node-type' | 'too-large' | 'depth' | 'unresolved';
  constructor(code: ManifestError['code'], message: string) { super(message); this.code = code; }
}

export interface ManifestResolvers {
  mcp?(connectionId: string): Promise<{ hosts: string[] } | null>;
  service?(c: { connection: string; service: string; action: string }): { host: string; risk: ManifestRisk | null; scopes: string[] };
  kit?(kitId: string): Promise<AgentTool[] | null>;
  doneWhenProfile?: string;
}
export interface ManifestLimits { maxEntries: number; depth: number }

const BY_TYPE = new Map(ALL_MODULES.map((m) => [m.spec.type, m]));
const uniq = <T>(xs: T[], key: (x: T) => string): T[] => [...new Map(xs.map((x) => [key(x), x])).values()].sort((a, b) => (key(a) < key(b) ? -1 : 1));
const strings = (xs: string[]) => [...new Set(xs)].sort();

async function expandKits(tools: AgentTool[], r: ManifestResolvers, depth: number): Promise<AgentTool[]> {
  const out: AgentTool[] = [];
  for (const t of tools) {
    if (t.kind !== 'kit' || !r.kit) { out.push(t); continue; }
    if (depth <= 0) throw new ManifestError('depth', `Tool kits are nested too deep (${t.kitId}).`);
    const kit = await r.kit(t.kitId);
    if (!kit) throw new ManifestError('unresolved', `The tool kit ${t.kitId} does not exist.`);
    out.push(...(await expandKits(kit, r, depth - 1)));
  }
  return out;
}

async function configOf(raw: unknown, type: string, r: ManifestResolvers, limits: ManifestLimits): Promise<unknown> {
  if (type !== 'agent.loop') return raw;
  const c = agentConfig(raw);
  return { ...c, tools: await expandKits(c.tools, r, limits.depth) };
}

async function connectionFacts(node: NodeReach, r: ManifestResolvers): Promise<void> {
  for (const c of node.connections) {
    const service = c.scopes.find((s) => s.startsWith('service:'));
    if (service && r.service) {
      const [svc, action] = service.slice('service:'.length).split('/');
      try {
        const f = r.service({ connection: c.connectionId, service: svc!, action: action! });
        node.hosts.push(f.host);
        if (f.risk) node.risk ??= f.risk;
        c.scopes.push(...f.scopes);
      } catch (e) { throw new ManifestError('unresolved', `The connection ${c.connectionId} cannot be read: ${e instanceof Error ? e.message : String(e)}`); }
    } else if (r.mcp && c.scopes.some((s) => s.startsWith('tool:'))) {
      const found = await r.mcp(c.connectionId);
      if (!found) throw new ManifestError('unresolved', `The connection ${c.connectionId} is not available, so what it reaches cannot be listed.`);
      node.hosts.push(...found.hosts);
    }
    c.scopes = strings(c.scopes);
  }
}

function aggregate(nodes: Record<string, NodeReach>, limits: ManifestLimits, threeWayOff: boolean): PermissionManifest {
  const all = Object.entries(nodes);
  const flat = <K extends 'hosts' | 'secrets' | 'paths' | 'profiles' | 'workflows'>(k: K) => strings(all.flatMap(([, n]) => n[k]));
  const m: PermissionManifest = {
    v: 1,
    connections: mergeConnections(all.flatMap(([, n]) => n.connections)),
    hosts: flat('hosts'), secrets: flat('secrets'), paths: flat('paths'), profiles: flat('profiles'),
    risky: all.filter(([, n]) => n.risk).map(([nodeId, n]) => ({ nodeId, risk: n.risk! })).sort((a, b) => (a.nodeId < b.nodeId ? -1 : 1)),
    inbound: all.some(([, n]) => n.inbound === 'token') ? 'token' : 'local',
    code: all.some(([, n]) => n.code), threeWayOff, workflows: flat('workflows'),
    tools: uniq(all.flatMap(([nodeId, n]) => n.tools.map((key) => ({ nodeId, key }))), (t) => `${t.nodeId}\0${t.key}`),
    untrusted: all.filter(([, n]) => n.untrusted).map(([id]) => id).sort(), outbound: all.filter(([, n]) => n.outbound).map(([id]) => id).sort(),
    privateData: all.some(([, n]) => n.connections.length || n.secrets.length || n.paths.length || n.needs.includes('files') || n.needs.includes('erza-store')),
    spendCapUsd: capOf(all.map(([, n]) => n)), nodes,
  };
  for (const [name, list] of [['hosts', m.hosts], ['secrets', m.secrets], ['paths', m.paths], ['profiles', m.profiles], ['tools', m.tools], ['workflows', m.workflows]] as const) {
    if (list.length > limits.maxEntries) throw new ManifestError('too-large', `This workflow reaches ${list.length} ${name}, more than the ${limits.maxEntries} allowed (ACC_WORKFLOW_MANIFEST_MAX_ENTRIES).`);
  }
  return m;
}

function capOf(nodes: NodeReach[]): number | null {
  const modelled = nodes.filter((n) => n.profiles.length);
  if (!modelled.length || modelled.some((n) => n.spendCapUsd === null)) return null;
  return modelled.reduce((sum, n) => sum + n.spendCapUsd!, 0);
}

export async function manifestOf(definition: WorkflowDefinition, resolvers: ManifestResolvers = {}, limits: ManifestLimits = MANIFEST_LIMIT_DEFAULTS): Promise<PermissionManifest> {
  const nodes: Record<string, NodeReach> = {};
  for (const node of definition.nodes) {
    const mod = BY_TYPE.get(node.type);
    if (!mod) throw new ManifestError('unknown-node-type', `The step "${node.id}" has a type this version of ERZA does not know (${node.type}), so what it can reach cannot be listed.`);
    const config = await configOf(mod.spec.migrate ? mod.spec.migrate(node.config) : node.config, node.type, resolvers, limits);
    const reach = reachOf(node, mod, config, node.doneWhen && resolvers.doneWhenProfile ? { profiles: [resolvers.doneWhenProfile] } : {});
    await connectionFacts(reach, resolvers);
    reach.hosts = strings(reach.hosts);
    reach.outbound ||= reach.risk !== null;
    nodes[node.id] = reach;
  }
  return aggregate(nodes, limits, definition.settings?.threeWayOff === true);
}
