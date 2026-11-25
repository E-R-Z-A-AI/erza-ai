import type { ManifestRisk, PermissionManifest } from '../../../../../contracts/permissions.ts';

const RISK: Record<ManifestRisk, string> = { send: 'send something to other people', delete: 'delete something', share: 'share something', pay: 'spend money', publish: 'publish something' };
const list = (xs: readonly string[]) => xs.join(', ');

export const actorWords = (id: string): string => (id === 'person:owner' ? 'you' : id.replace(/^[a-z]+:/, ''));
export type NameOf = (profileId: string) => string | null;
const PERSONA = 'persona:';

export const profileWords = (id: string, nameOf?: NameOf): string => nameOf?.(id) ?? (id.startsWith(PERSONA) ? 'a persona that was removed' : id);

export function manifestLines(m: Partial<PermissionManifest>, nameOf?: NameOf): string[] {
  const out: string[] = [];
  if (m.hosts?.length) out.push(`Calls these websites: ${list(m.hosts.map((h) => (h === '*' ? 'any address the policy allows (decided while it runs)' : h)))}.`);
  if (m.connections?.length) out.push(`Uses these connections: ${list(m.connections.map((c) => `${c.connectionId} (${list(c.scopes)})`))}.`);
  if (m.secrets?.length) out.push(`Reads these secrets, by name only: ${list(m.secrets)}.`);
  if (m.paths?.length) out.push(`Reads these project paths: ${list(m.paths)}.`);
  if (m.profiles?.length) out.push(`Asks these models or personas: ${list(m.profiles.map((p) => profileWords(p, nameOf)))}.`);
  if (m.risky?.length) out.push(...m.risky.map((r) => `The step "${r.nodeId}" can ${RISK[r.risk]}; approvals still apply.`));
  if (m.tools?.length) out.push(`An agent may call these tools: ${list(m.tools.map((t) => t.key))}.`);
  if (m.workflows?.length) out.push(`Starts these workflows: ${list(m.workflows.map((w) => (w === '*' ? 'one chosen while it runs' : nameOf?.(w) ?? w)))}.`);
  if (m.code) out.push('Runs code in the sandbox.');
  if (m.inbound === 'token') out.push('Accepts calls from outside with a token.');
  if (m.privateData) out.push('Touches your private data (connections, secrets, files or what ERZA stores).');
  if (m.threeWayOff) out.push('Asks to turn off the check that stops it sending data out after reading text from outside.');
  if (m.spendCapUsd !== undefined && m.spendCapUsd !== null) out.push(`Spends up to $${m.spendCapUsd.toFixed(2)} on models in one run.`);
  return out;
}
