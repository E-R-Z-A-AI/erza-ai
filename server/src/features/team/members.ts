import { randomUUID } from 'node:crypto';
import { isActiveSession, type SessionRecord, type TeamTask } from '../../../../contracts/api.ts';
import type { PersonaDeniable } from '../../../../contracts/personas.ts';
import type { PersonaCeiling } from '../../../../contracts/personas-v2.ts';
import { HttpError } from '../../shared/http.ts';
import { writesOverlap } from '../board/index.ts';
import { scopeList, text, type Body, type Lead, type TeamRuns } from './runs.ts';
import { heldOf } from './spend.ts';

const both = (a: string[], b: string[]) => a.filter((x) => b.includes(x));

// The lower of two ceilings: only what both allow.
export function narrower(a: PersonaCeiling | null | undefined, b: PersonaCeiling | null | undefined): PersonaCeiling | null {
  if (!a || !b) return a ?? b ?? null;
  return { connections: both(a.connections, b.connections), hosts: both(a.hosts, b.hosts), secrets: both(a.secrets, b.secrets), paths: both(a.paths, b.paths), risky: both(a.risky, b.risky), code: a.code && b.code };
}

// A member works as itself, never with more than the lead unless the person approved the exception; the lead sets none of its reach.
export async function delegateToMember(runs: TeamRuns, lead: Lead, projectId: string, body: Body): Promise<TeamTask> {
  const { deps } = runs;
  const title = text(body.title, 'title');
  const instructions = text(body.instructions, 'instructions');
  const personaId = text(body.personaId ?? body.profileId, 'personaId');
  const refuse = (message: string, status: number) => {
    runs.note(lead, 'task refused', `${title} → ${personaId}: ${message}`, 'refused');
    return new HttpError(message, status);
  };
  if (!isActiveSession(lead.status)) throw refuse('The lead session is no longer running.', 409);
  if (lead.unattended) throw refuse('Handing work to personas needs the person there for their approvals.', 409);
  if (body.mode !== undefined) throw refuse('A member runs in the mode its persona sets; the lead cannot choose one.', 403);
  if (body.model !== undefined) throw refuse('A member runs on its own persona\'s agent and model; the lead cannot choose one.', 403);
  if (body.files !== undefined && (!Array.isArray(body.files) || !body.files.every((f) => typeof f === 'string'))) throw new HttpError('files must be a list of paths.');
  const workers = (lead.team.members ?? []).filter((m) => m.role === 'worker');
  const member = workers.find((m) => m.personaId === personaId);
  if (!member) throw refuse(`The person did not put ${personaId} in this team. Members: ${workers.map((m) => m.personaId).join(', ') || 'none'}.`, 403);
  const asked = body.writes === undefined ? member.writes : scopeList(body.writes);
  const wider = asked.filter((w) => !member.writes.includes(w));
  if (wider.length) throw refuse(`${member.name} may write only ${member.writes.join(', ') || 'nothing'}; the lead cannot widen that (${wider.join(', ')}).`, 403);
  const doneWhen = body.doneWhen === undefined ? undefined : text(body.doneWhen, 'doneWhen');

  const children = runs.children(lead);
  const pending = runs.starting.get(lead.id) ?? 0;
  const running = children.filter((c) => isActiveSession(c.status)).length + pending;
  if (running >= lead.team.maxParallel) throw refuse(`${running} members are working and the limit is ${lead.team.maxParallel}. Wait for one to finish (task_status) or cancel one.`, 429);
  if (children.length + pending >= lead.team.budget) throw refuse(`The budget of ${lead.team.budget} tasks for this step is used up.`, 429);
  // In separate worktrees overlap is harmless until the person merges; only a shared folder takes turns.
  const clash = asked.length && !lead.team.isolateChildren ? children.find((c) => isActiveSession(c.status) && c.teamWrites?.length && writesOverlap(asked, c.teamWrites)) : undefined;
  if (clash) throw refuse(`${clash.teamTaskId} "${clash.title}" is still running and may write ${clash.teamWrites!.join(', ')}, which overlaps ${asked.join(', ')}. Wait for it to finish.`, 409);

  const own = deps.config.unattendedCeiling;
  const reserve = own.budgetUsd;
  let ceiling = own;
  if (lead.team.budgetUsd !== undefined) {
    const left = lead.team.budgetUsd - heldOf(lead, children, deps.session, reserve);
    if (left <= 0 || (reserve !== null && left < reserve)) throw refuse(`A task sets aside $${(reserve ?? 0).toFixed(2)} of the run budget and $${Math.max(0, left).toFixed(2)} is left, so it was not started.`, 429);
    ceiling = { ...own, budgetUsd: reserve ?? left };
  }

  let persona: Awaited<ReturnType<typeof deps.persona>>;
  try { persona = await deps.persona(personaId, projectId); } catch (e) { throw refuse(`${personaId} cannot start: ${(e as Error).message}`, 409); }
  const profile = deps.profiles().find((p) => p.id === persona.profileId && p.available);
  if (!profile) throw refuse(`${member.name}'s agent ${persona.profileId} is not available now.`, 409);
  if (asked.length && !deps.scopeHolds(profile.runtime, undefined)) throw refuse(`${profile.label} edits files without asking ERZA, so ${member.name}'s write scope cannot be held.`, 409);
  // A task with no files to change writes nothing, as the lead was told.
  const denies: PersonaDeniable[] = [...new Set([...persona.session.denies, ...(member.ownLimits ? [] : lead.persona?.denies ?? []), ...(asked.length ? [] : ['write' as const])])];
  const limits = member.ownLimits ? persona.session.ceiling ?? null : narrower(persona.session.ceiling, lead.persona?.ceiling);

  const files = (body.files as string[] | undefined) ?? [];
  const prompt = [
    instructions,
    files.length ? `Files this concerns:\n${files.map((f) => `- ${f}`).join('\n')}` : '',
    `This is one task of a team step in an ERZA workflow, handed to you by ${lead.persona?.name ?? 'the lead'}. Do only this task, and end with a short report: what you changed and how you checked it.`,
  ].filter(Boolean).join('\n\n');
  const teamTaskId = `task-${randomUUID().slice(0, 8)}`;
  runs.starting.set(lead.id, pending + 1);
  let child: SessionRecord;
  try {
    child = await deps.start(projectId, persona.profileId, prompt, undefined, lead.team.isolateChildren ? title : null, {
      title, parentId: lead.id, teamTaskId, profileId: persona.profileId, actor: 'agent', memberAsks: member.ownLimits ? (lead.persona?.denies ?? []).filter((t) => !denies.includes(t)) : [], ceiling,
      persona: { ...persona.session, denies, ceiling: limits }, personaInstructions: persona.text,
      ...(asked.length ? { teamWrites: asked } : {}), ...(doneWhen ? { doneWhen } : {}),
    });
  } catch (error) { throw refuse((error as Error).message, error instanceof HttpError ? error.status : 500); }
  finally { const n = (runs.starting.get(lead.id) ?? 1) - 1; if (n) runs.starting.set(lead.id, n); else runs.starting.delete(lead.id); }

  runs.note(lead, 'task delegated', `${title} → ${member.name} (${personaId}), ${teamTaskId}`, 'started', child.id);
  if (member.ownLimits) runs.note(lead, 'member uses own limits', `${member.name} (${personaId}) works under its own limits, approved at publish; ${teamTaskId}`, 'started', child.id);
  return runs.follow(lead, child.id, title, teamTaskId, persona.profileId, doneWhen);
}
