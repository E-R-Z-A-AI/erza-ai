import type { Policy } from '../access/index.ts';
import type { CodeGrants } from './code-sandbox.ts';

export const hostOf = (entry: string) => entry.toLowerCase().replace(/:\d+$/, '').replace(/\.+$/, '');
const ENTRY = /^(?:[a-z0-9_-]+(?:\.[a-z0-9_-]+)*\.?|\[[0-9a-f:.]+\])(?::\d{1,5})?$/i;
const under = (host: string, rule: string) => host === rule || host.endsWith(`.${rule}`);

// A reason when the resolved policy does not allow what the step asks for; null when it does.
export function grantRefusal(grants: CodeGrants, policy: Policy): string | null {
  if (policy.deniedTiers.includes('shell')) return 'Policy denies the shell tier, so code steps do not run.';
  if (grants.egressHosts.length && policy.deniedTiers.includes('network')) return 'Policy denies the network tier, so a code step cannot be granted hosts.';
  const { allow, deny } = policy.egressHosts;
  for (const entry of grants.egressHosts) {
    if (!ENTRY.test(entry)) return `${JSON.stringify(entry)} is not a host name; a grant is one host, optionally with :port.`;
    const host = hostOf(entry);
    if (deny.some((d) => under(host, hostOf(d)))) return `Policy denies ${host}.`;
    if (allow !== null && !allow.some((a) => hostOf(a) === host)) return `Policy does not allow ${host}.`;
  }
  return null;
}
