import type { ProjectAutonomy, ProviderDescriptor, SessionRecord } from '../../../../contracts/api.ts';
import { approvalUnheld } from './persona-gate.ts';
import type { TurnPolicy } from './live.ts';
import type { TurnSandbox } from './providers/types.ts';

export interface BypassFacts { descriptor: ProviderDescriptor; record: SessionRecord; autonomy: ProjectAutonomy | undefined; sandbox: TurnSandbox | null; policy: TurnPolicy }

// The runtime mode this turn runs in when the project says bypass and the session is isolated; otherwise why it stays with Automatic.
export function bypassDecision(f: BypassFacts): { mode: string } | { why: string } | null {
  if (f.autonomy !== 'bypass' || f.record.dangerous) return null;
  const found = f.descriptor.modes.find((m) => m.dangerous && !m.unsandboxed && !m.projectOptIn);
  if (!found) return { why: `${f.descriptor.name} has no bypass mode that runs inside the sandbox` };
  if (!f.sandbox?.stamp.active) return { why: 'this session is not isolated' };
  if (f.record.study) return { why: 'study mode must stay read-only' };
  if (f.record.memberAsks || f.record.persona?.denies.length || f.policy.deniedTiers.length) return { why: 'a restriction on this session can only be held while ERZA is asked' };
  if (approvalUnheld(f.descriptor, found.value, f.policy.approvalRequired ?? [])) return { why: 'this project requires approvals that bypass cannot hold' };
  return { mode: found.value };
}
