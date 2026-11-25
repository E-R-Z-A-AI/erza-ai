import type { ProjectListItem } from '../../../../contracts/api.ts';
import { CommandRules } from './CommandRules.tsx';
import { FullAccess } from './FullAccess.tsx';
import { RunUnreadable } from './RunUnreadable.tsx';
import { PolicyTiers } from './PolicyTiers.tsx';
import { TrustedScripts } from './TrustedScripts.tsx';

interface Props { project: ProjectListItem; onChanged: () => void }

// The same controls the new-chat popover holds, reached from the Permissions screen; their confirms are unchanged.
export function PolicyEditors({ project, onChanged }: Props) {
  return (
    <div className="space-y-2">
      <p className="text-meta text-muted">Choose, for each kind of step, whether an agent asks you first. Allowed steps happen at once and are recorded in Activity. Scheduled runs have nobody to ask, so they refuse whatever is set to Ask me.</p>
      <PolicyTiers project={project} onChanged={onChanged} via />
      <FullAccess project={project} onChanged={onChanged} via />
      <RunUnreadable project={project} onChanged={onChanged} via />
    </div>
  );
}

export function RuleEditors({ project, onChanged }: Props) {
  return (
    <div className="space-y-2">
      <TrustedScripts project={project} onChanged={onChanged} via />
      <CommandRules projectId={project.id} via onChanged={onChanged} />
    </div>
  );
}
