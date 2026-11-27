import type { CardMove, HostCheck } from '../../../engine/project-port.ts';

export interface CardChange { status?: CardMove; reason?: string; comment?: string }

const lines = (items: string[]) => items.map((c) => `- ${c}`).join('\n');

// What the card gets for each outcome of a host check; null leaves it as it is.
export function cardChange(check: HostCheck): CardChange | null {
  switch (check.outcome) {
    case 'none': return null;
    case 'off': return { comment: `Acceptance commands were not run on this computer: the agents worked in a sandbox and could not verify them outside it. ${check.commands.length} command${check.commands.length === 1 ? ' still needs' : 's still need'} the host check (${check.ref}):\n${lines(check.commands)}\nTurn on host checks in the project settings, or run them yourself before you merge.` };
    case 'passed': return { status: 'in_review', comment: `Host check passed on this computer (${check.ref}).\n\n${check.evidence}` };
    case 'failed': return { status: 'todo', comment: `Host check failed on this computer (${check.ref}); the card goes back to To do so the next run fixes it.\n\n${check.evidence}` };
    case 'timeout': return { status: 'todo', comment: `Host check did not finish in time (${check.ref}) and was stopped; the card goes back to To do. The limit is ACC_WORKFLOW_HOST_CHECK_TIMEOUT_MS.` };
    case 'refused': return { status: 'blocked', reason: `Host check not run (${check.ref}): ${check.why}`, comment: `Host check not run (${check.ref}): ${check.why}` };
  }
}
