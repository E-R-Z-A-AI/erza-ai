import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import type { AgentProfile } from '../../../../contracts/api.ts';
import { plural } from '../../shared/format.ts';
import type { StateLook } from '../../shared/status.ts';
import { FixPanel } from './FixPanel.tsx';
import { TeamRow } from './TeamRow.tsx';

export function ProviderGroup({ icon, name, profiles, look, open, onCheck, onEdit, children }: {
  icon: LucideIcon; name: string; profiles: AgentProfile[]; look: StateLook; open: boolean; onCheck: () => Promise<void>; onEdit?: (profileId: string) => void; children: ReactNode;
}) {
  const ready = profiles.filter((p) => p.available).length;
  const broken = profiles.find((p) => !p.available);
  return (
    <TeamRow icon={icon} look={look} name={name} open={open} line={`${plural(profiles.length, 'model')}${ready < profiles.length ? ` · ${ready} of ${profiles.length} ready` : ''}`}
      fix={broken && <FixPanel name={name} problem={broken.problem ?? `${broken.label} is not ready.`} onCheck={onCheck} onEdit={onEdit && (() => onEdit(broken.id))} />}>
      <div className="divide-y divide-rule">{children}</div>
    </TeamRow>
  );
}
