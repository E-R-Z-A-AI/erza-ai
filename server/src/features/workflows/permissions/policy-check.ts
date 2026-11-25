import type { PermissionManifest } from '../../../../../contracts/permissions.ts';
import { isMetadataHost } from '../../../shared/place.ts';
import type { Policy } from '../../access/index.ts';
import { ANY_HOST } from './scan.ts';

const under = (host: string, rule: string) => host === rule || host.endsWith(`.${rule.toLowerCase()}`);

// Why a manifest can never run under this policy, in a person's words; null when it can. The floor (metadata addresses) is part of it.
export function policyRefusal(manifest: PermissionManifest, policy: Policy, modelOf: (profileId: string) => string | null): string | null {
  const tier = policy.deniedTiers.find((t) => t === 'network' || t === 'external');
  const reaching = Object.entries(manifest.nodes).find(([, n]) => n.needs.includes('network') || n.needs.includes('outbound'));
  if (tier && reaching) return `Policy denies the ${tier} tier, but the step "${reaching[0]}" reaches over the network.`;
  for (const host of manifest.hosts) {
    if (host === ANY_HOST) continue;
    if (isMetadataHost(`http://${host}/`)) return host === '0.0.0.0' ? '0.0.0.0 is the unspecified address, which means this computer; a workflow never calls it.' : `${host} is a cloud metadata or link-local address; a workflow never calls it.`;
    if (policy.egressHosts.deny.some((r) => under(host, r))) return `Policy denies ${host}, which this workflow calls.`;
    const allow = policy.egressHosts.allow;
    if (allow && !allow.some((r) => under(host, r))) return `Policy allows only ${allow.join(', ') || 'no host'}; this workflow calls ${host}.`;
  }
  if (policy.allowedModels) {
    for (const id of manifest.profiles.filter((p) => !p.startsWith('persona:'))) {
      const model = modelOf(id);
      if (!model || !policy.allowedModels.includes(model)) return `Policy allows only ${policy.allowedModels.join(', ') || 'no model'}; the profile ${id} uses ${model ?? 'a model that could not be read'}.`;
    }
  }
  return null;
}
