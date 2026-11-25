import type { ManifestDiff, PermissionManifest } from '../../../../../contracts/permissions.ts';

export const EMPTY_MANIFEST: PermissionManifest = {
  v: 1, connections: [], hosts: [], secrets: [], paths: [], profiles: [], risky: [], inbound: 'local', code: false, threeWayOff: false,
  workflows: [], tools: [], untrusted: [], outbound: [], privateData: false, spendCapUsd: null, nodes: {},
};

const fresh = <T>(before: T[], after: T[], key: (x: T) => string): T[] => { const had = new Set(before.map(key)); return after.filter((x) => !had.has(key(x))); };
const asString = (x: string) => x;

export function diffManifests(before: PermissionManifest | null, after: PermissionManifest): ManifestDiff {
  const b = before ?? EMPTY_MANIFEST;
  const widened: ManifestDiff['widened'] = [];
  const added: ManifestDiff['added'] = {};
  const sets = { hosts: fresh(b.hosts, after.hosts, asString), secrets: fresh(b.secrets, after.secrets, asString), paths: fresh(b.paths, after.paths, asString), profiles: fresh(b.profiles, after.profiles, asString), workflows: fresh(b.workflows, after.workflows, asString) };
  for (const [k, v] of Object.entries(sets) as [keyof typeof sets, string[]][]) if (v.length) { widened.push(k); added[k] = v; }
  const had = new Map(b.connections.map((c) => [c.connectionId, new Set(c.scopes)]));
  const connections = after.connections.map((c) => ({ connectionId: c.connectionId, scopes: c.scopes.filter((s) => !had.get(c.connectionId)?.has(s)) })).filter((c) => !had.has(c.connectionId) || c.scopes.length);
  if (connections.length) { widened.push('connections'); added.connections = connections; }
  const risky = fresh(b.risky, after.risky, (r) => `${r.nodeId}\0${r.risk}`);
  if (risky.length) { widened.push('risky'); added.risky = risky; }
  const tools = fresh(b.tools, after.tools, (t) => `${t.nodeId}\0${t.key}`);
  if (tools.length) { widened.push('tools'); added.tools = tools; }
  if (b.inbound === 'local' && after.inbound === 'token') { widened.push('inbound'); added.inbound = 'token'; }
  if (!b.code && after.code) { widened.push('code'); added.code = true; }
  if (!b.privateData && after.privateData) { widened.push('privateData'); added.privateData = true; }
  const capWidened = b.spendCapUsd !== null && (after.spendCapUsd === null || after.spendCapUsd > b.spendCapUsd);
  if (capWidened) { widened.push('spendCapUsd'); added.spendCapUsd = after.spendCapUsd; }
  if (!b.threeWayOff && after.threeWayOff) { widened.push('threeWayOff'); added.threeWayOff = true; }
  if (b.threeWayOff) {
    for (const k of ['outbound', 'untrusted'] as const) { const more = fresh(b[k], after[k], asString); if (more.length) { widened.push(k); added[k] = more; } }
  }
  return { widened, added };
}
