import type { Audit } from '../../../shared/audit.ts';
import type { Isolation } from '../../isolation/index.ts';
import type { RunStore } from './run-store.ts';
import { itemBranchName, runBranchName } from './run-branch.ts';
import type { SessionStepDeps } from './session-step.ts';

// The copy's folder and branch come from the run's own rows, never from state or inputs.
// A run started on a card has no parent: it works on its own run branch, made from the project's head.
export function itemCopy(d: { runs: Pick<RunStore, 'get'>; isolation: Pick<Isolation, 'prepare' | 'release' | 'ofRuns'>; prefix: string; segment: string; audit: Audit }): NonNullable<SessionStepDeps['copy']> {
  return async ({ runId, project, item, name, existing }) => {
    const itemRun = (await d.runs.get(runId))?.item?.rootRunId ?? runId;
    if (existing && !d.isolation.ofRuns([itemRun]).length) return null;
    const run = await d.runs.get(itemRun);
    const parent = run?.parentRunId;
    if (!parent && !run?.item?.cardId) throw new Error('An item copy needs the run that started the item.');
    const own = runBranchName(d.prefix, d.segment, parent ?? itemRun);
    const branch = parent ? itemBranchName(own, itemRun) : own;
    const made = await d.isolation.prepare(project, name, { branch, from: parent ? own : null }, false, itemRun);
    if (made.reused) return { cwd: made.cwd };
    d.audit({ actor: 'app', area: 'workflows', action: 'item copy created', projectId: project.id, detail: `run ${itemRun}, item ${item.index}: ${branch}`, outcome: 'created' });
    return { id: made.sessionId, cwd: made.cwd, release: () => d.isolation.release(made.sessionId) };
  };
}
