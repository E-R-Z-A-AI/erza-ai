import type { TeamSettings } from '../../../../contracts/api.ts';

// The shape of an agent profile the team needs; the profiles feature supplies them through the composition root.
export interface TeamProfile { id: string; label: string; runtime: string; model: string | null; local: boolean; description: string; available: boolean; tier?: string | null }

// A workflow step's team names personas, never agent profiles.
function membersPreamble(team: TeamSettings): string {
  const of = (role: 'worker' | 'advisor') => (team.members ?? []).filter((m) => m.role === role);
  const workers = of('worker');
  const advisors = of('advisor');
  return [
    '[Team, set up by the person in a workflow in ERZA]',
    ...(workers.length ? [
      'You lead this step. You can hand parts of it to these personas with delegate_task (pass personaId), then follow them with task_status, task_result, list_tasks and cancel_task. Each works under its own limits and never more than yours unless the person allowed it:',
      ...workers.map((w) => `- ${w.personaId}: ${w.name}, ${w.writes.length ? `may write ${w.writes.join(', ')}` : 'writes nothing'}`),
      `Limits: at most ${team.maxParallel} at once and ${team.budget} tasks in this step.`,
      team.isolateChildren ? 'Each works in its own git worktree; merging is the decision of the person.' : 'They work in the project folder itself.',
      'Verify every result with task_result before you rely on it.',
    ] : []),
    ...(advisors.length ? [
      `You may ask these personas for an opinion with ask_persona, at most ${team.budget} times in this step; each only reads and answers:`,
      ...advisors.map((a) => `- ${a.personaId}: ${a.name}`),
    ] : []),
    '[End of team]',
  ].join('\n');
}

export function teamPreamble(team: TeamSettings, profiles: TeamProfile[]): string {
  if (team.members) return membersPreamble(team);
  const allowed = profiles.filter((p) => team.allowedProfiles.includes(p.id));
  return [
    '[Team mode, set up by the person in ERZA]',
    'You lead this task. You can hand parts of it to sub-agents with the ERZA tools delegate_task, task_status, task_result, list_tasks and cancel_task.',
    'Sub-agents you may use (profileId: label, runtime, model, local or cloud, tier, what it is for). Pass profileId "auto" to let ERZA pick the one that suits a task; a named agent below the tier a task needs is refused:',
    ...allowed.map((p) => `- ${p.id}: ${p.label}, ${p.runtime}, ${p.model ?? 'its default model'}, ${p.local ? 'local' : 'cloud'}${p.tier ? `, tier ${p.tier}` : ''}${p.description ? `. ${p.description}` : ''}`),
    `Limits: at most ${team.maxParallel} sub-agent${team.maxParallel === 1 ? '' : 's'} at once and ${team.budget} task${team.budget === 1 ? '' : 's'} in this run.`,
    team.isolateChildren
      ? 'Each sub-agent works in its own git worktree on its own branch. Merging its changes is the person\'s decision in ERZA; you may recommend it.'
      : 'Sub-agents work in the project folder itself, so never give two of them the same files at the same time.',
    'Plan first and show the plan. Delegate parts that are independent of each other, each with clear instructions and the files it concerns; do small or tightly linked work yourself. A sub-agent\'s tool approvals go to the person, so a task may wait on them.',
    'Before you report, verify every result with evidence: read task_result (final text, commands run, changed files) and check its claims against the files or by running the checks yourself. Say what you verified and what you did not.',
    '[End of team mode]',
  ].join('\n');
}
