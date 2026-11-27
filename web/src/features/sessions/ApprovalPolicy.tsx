import { ChevronRight, ShieldCheck } from 'lucide-react';
import { RISK_TIERS, type ProjectListItem } from '../../../../contracts/api.ts';
import { CommandRules } from './CommandRules.tsx';
import { FullAccess } from './FullAccess.tsx';
import { PolicyTiers } from './PolicyTiers.tsx';
import { RISK } from './risk.ts';
import { TrustedScripts } from './TrustedScripts.tsx';

export function ApprovalPolicy({ project, onChanged }: { project: ProjectListItem; onChanged: () => void }) {
  const policy = project.approvalPolicy ?? {};
  const allowed = RISK_TIERS.filter((t) => policy[t] === 'allow-logged');
  return (
    <details className="group border-t border-rule pt-3">
      <summary className="flex cursor-pointer flex-wrap items-center gap-x-2 gap-y-0.5 text-note select-none">
        <ChevronRight aria-hidden className="size-4 text-faint transition-transform group-open:rotate-90 rtl:-scale-x-100" />
        <ShieldCheck aria-hidden className="size-4 text-faint" />
        <span className="font-medium">Approvals</span>
        <span className="text-meta text-muted">{project.autonomy === 'bypass' ? 'Bypass while sandboxed: approvals are off in sandboxed sessions' : project.autonomy ? 'Automatic: agents work without asking (dangerous steps still ask)' : allowed.length ? `Allowed without asking: ${allowed.map((t) => RISK[t].label.toLowerCase()).join(', ')} (still logged)` : 'Asks you before every risky step'}</span>
      </summary>
      <div className="space-y-2 pt-2 ps-6">
        <p className="text-meta text-muted">Choose, for each kind of step, whether an agent asks you first. Allowed steps happen at once and are recorded in Activity. Scheduled runs have nobody to ask, so they refuse whatever is set to Ask me.</p>
        <PolicyTiers project={project} onChanged={onChanged} />
        <TrustedScripts project={project} onChanged={onChanged} />
        <FullAccess project={project} onChanged={onChanged} />
        <CommandRules projectId={project.id} />
      </div>
    </details>
  );
}
