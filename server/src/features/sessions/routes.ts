import type { Audit } from '../../shared/audit.ts';
import type { SessionSkill } from './providers/types.ts';
import fs from 'node:fs';
import { Hono } from 'hono';
import { stream } from 'hono/streaming';
import { isActiveSession, SESSION_STAGES, type AutoStamp, type IsolationCheck, type ProviderMode, type RoutingStamp, type ProviderDescriptor, type SessionCreatedResponse, type SessionRecord, type SessionPlanResponse, type SessionPlansResponse, type SessionPersona, type SessionResponse, type SessionsResponse, type SessionStage, type HandoffRecordResponse, type HandoffRecordListResponse } from '../../../../contracts/api.ts';
import type { Config } from '../../shared/config.ts';
import { HttpError, readBody } from '../../shared/http.ts';
import { byPersonHere } from '../../shared/security.ts';
import { LocalIdentity } from '../access/index.ts';
import type { ProjectRecord, ProjectRegistry } from '../projects/index.ts';
import { COMPACT_COMMAND, HANDOFF_CONTINUE } from './handoff.ts';
import { startHandoff } from './handoff-start.ts';
import type { HandoffRecords } from './handoff-record.ts';
import { isEffort } from './effort.ts';
import { planFileOf, plansOf } from './plan-capture.ts';
import { taskSpend } from './task-spend.ts';
import type { SessionExtras, SessionManager } from './manager.ts';
import { StartGuard } from './start-guard.ts';

export interface RoutedStart { decisionId?: string; projectId: string; text: string; profileId: string; model: string | null; stage: SessionStage | null; cardId?: string; personaId?: string; mode?: string }

export interface SessionRouteDeps {
  config: Config;
  audit?: Audit;
  // Why a request may not start a team lead; teams are built by the workflow engine alone.
  teamRefusal?: string;
  registry: ProjectRegistry;
  sessions: SessionManager;
  // Supplied by the composition root: what the project has enabled, resolved for the chosen runtime. choice is what
  // the person picked for a new session; absent skills means none were picked and the project's set applies.
  extras?: (project: ProjectRecord, provider: ProviderDescriptor | null, choice?: SessionChoice) => Promise<SessionExtras>;
  // Files attributed to a finished session, relative to where it worked; told to the session a handoff starts.
  changedFiles?: (record: SessionRecord) => string[];
  // The Auto decision last shown in the project's composer, compared with the agent the person started.
  autoStamp?: (projectId: string, chosen: string) => AutoStamp | null;
  // Records what routing picked for a start beside what ran; null when routing is off for it.
  routing?: (input: RoutedStart) => Promise<RoutingStamp | null>;
  // A persona set to be routed starts on the agent routing picks inside what it allows.
  personaPick?: (w: { personaId: string; profileId: string; projectId: string; text: string; attended: boolean; source: 'chat' | 'card' }) => Promise<{ profileId: string; effort?: string; routing: RoutingStamp } | null>;
  personas?: { open(id: string, opts?: { projectId?: string | null }): Promise<{ session: SessionPersona; text: string; profileId: string; bindings?: { skills: string[]; mcp: string[]; own?: SessionSkill[] } }> };
  records?: HandoffRecords;
  // A session started for a board card is linked to it by the server: check before it starts, link once it has.
  card?: { check: (projectId: string, cardId: string) => Promise<void>; link: (projectId: string, cardId: string, sessionId: string) => Promise<void> };
  record?: (sessionId: string) => string | null;
  // Whether a session on this runtime and mode would start isolated, and which hooks would then fail.
  isolation?: (runtime: string, input: { root: string; mode: ProviderMode }) => Promise<IsolationCheck>;
  guard?: StartGuard;
}

// mcp: only these of the project's enabled connections. unattended: nobody is there, so the runtime's own MCP servers stay out.
// isolate: run in a separate git worktree, its branch named from name. team: as sent, checked by the team feature;
// leadId: a team lead being continued. teamBuilt: team is settings a workflow step made, never a request body.
// prompt: the request, so the skills for a session started without a picker can be chosen for it.
// skillSet: skills is an ordered set, to be run as steps in that order; name is the saved set it came from.
// persona: what the persona binds; its skills are added and its connections narrow what the project enabled.
export interface SessionChoice { persona?: { skills: string[]; mcp: string[]; own?: SessionSkill[] }; skillSet?: { name: string | null }; prompt?: string; skills?: string[]; stage?: SessionStage | null; mcp?: string[]; unattended?: boolean; isolate?: { name: string; branch?: string; from?: string; include?: boolean }; team?: unknown; leadId?: string; teamBuilt?: true }

type Extras = NonNullable<SessionRouteDeps['extras']>;

// The one way a session is started on request, from a provider or an agent profile id: the project's extras resolved for the runtime, undone if it does not start.
export async function startSession(sessions: SessionManager, extras: Extras | undefined, project: ProjectRecord, provider: unknown, prompt: unknown, mode: unknown, choice: SessionChoice, more: SessionExtras = {}): Promise<SessionRecord> {
  const descriptor = sessions.descriptorFor(more.profileId ?? provider);
  const given = descriptor && extras ? await extras(project, descriptor, { ...choice, ...(typeof prompt === 'string' ? { prompt } : {}) }) : {};
  try { return sessions.create(project, provider, prompt, mode, { ...given, ...more }); } catch (error) { await given.release?.(); throw error; }
}

function cardBranch(b: Record<string, unknown>): { branch?: string; from?: string } {
  for (const k of ['branch', 'from']) if (b[k] !== undefined && (typeof b[k] !== 'string' || !b[k])) throw new HttpError(`${k} must be a branch name.`);
  if (b.from !== undefined && b.branch === undefined) throw new HttpError('from needs a branch.');
  return { ...(b.branch !== undefined ? { branch: b.branch as string } : {}), ...(b.from !== undefined ? { from: b.from as string } : {}) };
}

function sessionChoice(b: Record<string, unknown>): SessionChoice {
  if (b.skills !== undefined && (!Array.isArray(b.skills) || !b.skills.every((s) => typeof s === 'string'))) throw new HttpError('skills must be a list of skill ids.');
  if (b.stage != null && !SESSION_STAGES.includes(b.stage as SessionStage)) throw new HttpError(`stage must be one of ${SESSION_STAGES.join(', ')}.`);
  if (b.mcp !== undefined && (!Array.isArray(b.mcp) || !b.mcp.every((s) => typeof s === 'string'))) throw new HttpError('mcp must be a list of connection ids.');
  const set = b.skillSet as { name?: unknown } | null | undefined;
  if (set != null && (typeof set !== 'object' || (set.name != null && typeof set.name !== 'string'))) throw new HttpError('skillSet must be an object with an optional name.');
  if (set != null && b.skills === undefined) throw new HttpError('A skill set needs its skills, in order.');
  return { ...(set != null ? { skillSet: { name: typeof set.name === 'string' && set.name.trim() ? set.name.trim() : null } } : {}), ...(b.skills !== undefined ? { skills: b.skills as string[] } : {}), ...(b.mcp !== undefined ? { mcp: b.mcp as string[] } : {}), ...(b.stage != null ? { stage: b.stage as SessionStage } : {}), ...(b.isolate === true ? { isolate: { name: typeof b.title === 'string' && b.title.trim() ? b.title.trim() : String(b.prompt ?? '').split(/\r?\n/)[0], ...cardBranch(b), ...(b.includeUncommitted === true ? { include: true } : {}) } } : {}), ...(b.team != null ? { team: b.team } : {}) };
}

export function sessionRoutes({ audit, teamRefusal, config, registry, sessions, extras, changedFiles, autoStamp, routing, personaPick, personas, records, card, record: recordOf, isolation, guard = new StartGuard(config.sessionDedupeMs, Math.max(config.sessionDedupeMs, config.autoConfirmWaitMs)) }: SessionRouteDeps): Hono {
  const app = new Hono();

  const isolationFor = async (root: string, agent: unknown, mode: unknown): Promise<IsolationCheck> => {
    const descriptor = sessions.descriptorFor(agent);
    const chosen = descriptor?.modes.find((m) => m.value === (typeof mode === 'string' ? mode : descriptor.defaultMode));
    return descriptor && chosen && isolation ? isolation(descriptor.id, { root, mode: chosen }) : { isolate: false, hooks: [] };
  };

  app.get('/api/projects/:id/session-isolation', async (c) => {
    const p = registry.get(c.req.param('id'));
    if (!p) throw new HttpError('No such project.', 404);
    return c.json(await isolationFor(p.path, c.req.query('profileId') || c.req.query('provider'), c.req.query('mode')) satisfies IsolationCheck);
  });

  app.get('/api/sessions', (c) => c.json({ sessions: sessions.list(c.req.query('projectId') || undefined) } satisfies SessionsResponse));

  app.post('/api/sessions', async (c) => {
    const b = await readBody(c);
    if (b.team != null || b.dispatch != null || b.teamBuilt != null) {
      audit?.({ actor: 'person', area: 'team', action: 'team start refused', ...(typeof b.projectId === 'string' ? { projectId: b.projectId } : {}), detail: 'POST /api/sessions named a team; teams start from a workflow step', outcome: 'refused' });
      throw new HttpError(teamRefusal ?? 'A session cannot be started as a team lead here.', 403);
    }
    if (b.withoutIsolation === true && !byPersonHere(c, config)) throw new HttpError('A session runs without isolation only on this computer, when you choose it in the ERZA page.', 403);
    const p = registry.get(String(b.projectId ?? ''));
    if (!p) throw new HttpError('Choose a registered project.', 404);
    if (!fs.existsSync(p.path)) throw new HttpError(`The folder ${p.path} no longer exists.`, 410);
    if (b.profileId !== undefined && typeof b.profileId !== 'string') throw new HttpError('profileId must be an agent profile id.');
    if (b.model !== undefined && typeof b.model !== 'string') throw new HttpError('model must be a model id.');
    if (b.effort !== undefined && !isEffort(b.effort)) throw new HttpError('effort must be light, standard or deep.');
    if (b.profile !== undefined && typeof b.profile !== 'string') throw new HttpError('profile must be an effort profile id.');
    if (b.personaId !== undefined && typeof b.personaId !== 'string') throw new HttpError('personaId must be a persona id.');
    if (b.cardId !== undefined && (typeof b.cardId !== 'string' || !b.cardId)) throw new HttpError('cardId must be a card id.');
    if (typeof b.cardId === 'string') await card?.check(p.id, b.cardId);
    const persona = typeof b.personaId === 'string' ? await personas?.open(b.personaId, { projectId: p.id }) : undefined;
    if (b.personaId !== undefined && !persona) throw new HttpError('No such persona.', 404);
    const as = persona ? { persona: persona.session, personaInstructions: persona.text } : {};
    // A team run names its lead for its own reasons, so an Auto decision shown earlier does not apply to it.
    const auto = b.team == null ? autoStamp?.(p.id, String(b.profileId ?? b.provider ?? '')) : null;
    const viaPersona = persona && b.team == null ? await personaPick?.({ personaId: persona.session.id, profileId: persona.profileId, projectId: p.id, text: typeof b.prompt === 'string' ? b.prompt : '', attended: true, source: typeof b.cardId === 'string' ? 'card' : 'chat' }) : null;
    const routed = viaPersona ? viaPersona.routing : b.team == null ? await routing?.({ ...(typeof b.decisionId === 'string' ? { decisionId: b.decisionId } : {}), projectId: p.id, text: typeof b.prompt === 'string' ? b.prompt : '', profileId: String(persona?.profileId ?? b.profileId ?? b.provider ?? ''), model: typeof b.model === 'string' ? b.model : null, stage: (b.stage as SessionStage | null | undefined) ?? null, ...(typeof b.cardId === 'string' ? { cardId: b.cardId } : {}), ...(typeof b.personaId === 'string' ? { personaId: b.personaId } : {}), ...(typeof b.mode === 'string' ? { mode: b.mode } : {}) }) : null;
    const more: SessionExtras = { ...as, ...(routed ? { routing: routed } : {}), ...(typeof b.title === 'string' && b.title.trim() ? { title: b.title.trim() } : {}), confirmDangerous: b.confirmDangerous === true, ...(b.study === true ? { study: true } : {}), ...(b.model ? { model: b.model as string } : {}), ...(b.effort || b.profile ? { effort: { ...(b.effort ? { effort: b.effort } : {}), ...(b.profile ? { profile: b.profile } : {}) } } : viaPersona?.effort ? { effort: { profile: viaPersona.effort } } : {}), ...(auto ? { auto } : {}) };
    if (b.withoutIsolation !== undefined && typeof b.withoutIsolation !== 'boolean') throw new HttpError('withoutIsolation must be true or false.');
    const agent = viaPersona?.profileId ?? persona?.profileId ?? b.profileId ?? b.provider;
    const blocked = (await isolationFor(p.path, agent, b.mode)).hooks;
    if (b.withoutIsolation === true) {
      if (!blocked.length) throw new HttpError('Nothing stops isolation for this session, so it runs isolated.', 409);
      more.withoutIsolation = { hooks: blocked.map((h) => `${h.event} (${h.source}): ${h.command}`) };
    } else if (blocked.length) throw new HttpError(`${blocked.length === 1 ? 'A hook' : `${blocked.length} hooks`} would fail inside Windows isolation and stop every turn: ${blocked.map((h) => `${h.event}: ${h.command}`).join('; ')}. Windows isolation cannot start Git Bash.`, 409, 'isolation-hooks');
    const begin = () => startSession(sessions, extras, p, agent, b.prompt, b.mode, { ...sessionChoice(b), ...(persona?.bindings ? { persona: persona.bindings } : {}) }, more);
    if (b.requestId !== undefined && (typeof b.requestId !== 'string' || !b.requestId)) throw new HttpError('requestId must be a non-empty string.');
    // Noted before the start: a session can take seconds to start, and an unanswered proposal must see it meanwhile.
    guard.note(p.id, b.prompt);
    let record: Awaited<ReturnType<typeof begin>>;
    try { record = await (typeof b.requestId === 'string' ? guard.once(`${p.id}:${b.requestId}`, begin) : begin()); } catch (error) { guard.forget(p.id, b.prompt); throw error; }
    if (typeof b.cardId === 'string') {
      try { await card?.link(p.id, b.cardId, record.id); } catch (error) { sessions.cancel(record.id); throw error; }
    }
    return c.json({ session: { ...record, events: [] } } satisfies SessionCreatedResponse, 201);
  });

  app.get('/api/sessions/:sid', (c) => {
    const record = sessions.get(c.req.param('sid'));
    if (!record) throw new HttpError('No such session.', 404);
    return c.json({ session: { ...record, costUsd: taskSpend([record]).costUsd }, provider: sessions.descriptor(record.provider), taskSpend: sessions.taskSpend(record.id) } satisfies SessionResponse);
  });

  app.patch('/api/sessions/:sid', async (c) => {
    const record = sessions.rename(c.req.param('sid'), (await readBody(c)).title);
    return c.json({ session: record, provider: sessions.descriptor(record.provider) } satisfies SessionResponse);
  });

  app.delete('/api/sessions/:sid', (c) => { sessions.remove(c.req.param('sid')); return c.json({ ok: true }); });

  app.post('/api/sessions/:sid/cancel', (c) => c.json({ cancelled: sessions.cancel(c.req.param('sid')) }));

  const resume = async (sid: string, prompt: unknown, confirmDangerous: boolean): Promise<SessionRecord> => {
    const existing = sessions.get(sid);
    const owner = existing && registry.get(existing.projectId);
    if (existing && (!owner || !fs.existsSync(owner.path))) throw new HttpError('The project of this session is no longer registered or its folder is gone.', 409);
    if (existing && !fs.existsSync(existing.root)) throw new HttpError('The separate copy this session worked in has been removed, so it cannot be continued. Start a new session.', 409);
    const kept = existing?.capabilities?.skills.map((s) => s.id);
    const resolved = owner && extras ? await extras(owner, sessions.descriptor(existing.provider), { ...(kept ? { skills: kept } : {}), ...(existing.capabilities?.skillSet ? { skillSet: { name: existing.capabilities.skillSet.name } } : {}), ...(existing.team ? { team: existing.team, leadId: existing.id } : {}) }) : null;
    return sessions.continue(sid, prompt, resolved?.mcp ?? [], kept ? resolved?.skills ?? [] : undefined, resolved?.capabilities, confirmDangerous);
  };

  app.post('/api/sessions/:sid/continue', async (c) => {
    const b = await readBody(c);
    return c.json({ session: { ...(await resume(c.req.param('sid'), b.prompt, b.confirmDangerous === true)), events: [] } }, 202);
  });

  app.post('/api/sessions/:sid/compact', async (c) => {
    const sid = c.req.param('sid');
    const refused = sessions.compactBlock(sid);
    if (refused) throw refused;
    return c.json({ session: { ...(await resume(sid, COMPACT_COMMAND, false)), events: [] } }, 202);
  });

  app.post('/api/sessions/:sid/handoff', async (c) => {
    const from = sessions.get(c.req.param('sid'));
    if (!from) throw new HttpError('No such session.', 404);
    if (isActiveSession(from.status)) throw new HttpError('Stop or wait for the session first.', 409);
    const p = registry.get(from.projectId);
    if (!p || !fs.existsSync(p.path)) throw new HttpError('The project of this session is no longer registered or its folder is gone.', 409);
    const b = await readBody(c);
    if (b.prompt !== undefined && typeof b.prompt !== 'string') throw new HttpError('prompt must be text.');
    const prompt = typeof b.prompt === 'string' && b.prompt.trim() ? b.prompt : HANDOFF_CONTINUE;
    if (prompt.trimStart().startsWith('/')) throw new HttpError('A handoff carries the earlier conversation, so it cannot start with a slash command.');
    if (b.profileId !== undefined && typeof b.profileId !== 'string') throw new HttpError('profileId must be an agent profile id.');
    if (b.model !== undefined && typeof b.model !== 'string') throw new HttpError('model must be a model id.');
    if (b.personaId !== undefined && typeof b.personaId !== 'string') throw new HttpError('personaId must be a persona id.');
    const persona = typeof b.personaId === 'string' ? await personas?.open(b.personaId, { projectId: p.id }) : undefined;
    if (b.personaId !== undefined && !persona) throw new HttpError('No such persona.', 404);
    const stamp = typeof b.decisionId === 'string' ? await routing?.({ decisionId: b.decisionId, projectId: p.id, text: prompt, profileId: String(b.profileId ?? b.provider ?? ''), model: typeof b.model === 'string' ? b.model : null, stage: null }) : null;
    const record = await startHandoff({ config, sessions, extras, changedFiles, record: recordOf }, from, p, {
      runtime: persona?.profileId ?? b.profileId ?? b.provider, mode: b.mode, confirmDangerous: b.confirmDangerous === true, ...(b.model ? { model: b.model as string } : {}),
      ...(persona?.bindings ? { choice: { persona: persona.bindings } } : {}),
      prompt: persona && !(typeof b.prompt === 'string' && b.prompt.trim()) ? `Take over the work above as ${persona.session.name}, following your instructions.` : prompt,
      ...(persona || stamp || b.profile ? { more: { ...(persona ? { persona: persona.session, personaInstructions: persona.text } : {}), ...(stamp ? { routing: { ...stamp, source: 'handoff' as const } } : {}), ...(typeof b.profile === 'string' ? { effort: { profile: b.profile } } : {}) } } : {}),
    });
    return c.json({ session: { ...record, events: [] } } satisfies SessionCreatedResponse, 201);
  });

  app.get('/api/projects/:id/handoff-records', (c) => {
    const p = registry.require(c.req.param('id'));
    return c.json((records?.list(p.id, config.handoffRecordsListed) ?? { records: [], total: 0 }) satisfies HandoffRecordListResponse);
  });

  app.get('/api/sessions/:sid/handoff-record', (c) => {
    if (!sessions.get(c.req.param('sid'))) throw new HttpError('No such session.', 404);
    return c.json({ record: records?.get(c.req.param('sid')) ?? null } satisfies HandoffRecordResponse);
  });

  // The person's "Keep as a decision": appended word for word, never reworded.
  app.post('/api/sessions/:sid/decisions', async (c) => {
    const r = sessions.get(c.req.param('sid'));
    if (!r) throw new HttpError('No such session.', 404);
    const body = await readBody(c);
    const text = typeof body.text === 'string' ? body.text.trim() : '';
    if (!text) throw new HttpError('Write the decision to keep.');
    if (!records) throw new HttpError('Handoff records are not available here.', 409);
    const held = records.addDecision(r, text, typeof body.why === 'string' && body.why.trim() ? body.why.trim() : null, 'person');
    return c.json({ record: held } satisfies HandoffRecordResponse);
  });

  // The agent's record_decision tool: only a session's own token says which session it is, never the body.
  app.post('/api/projects/:id/tools/record-decision', async (c) => {
    const actor = new LocalIdentity().resolve(c);
    if (actor?.kind !== 'agent') throw new HttpError('Only an agent session started from ERZA records a decision this way.', 403);
    const r = sessions.get(actor.id);
    if (!r || r.projectId !== c.req.param('id')) throw new HttpError('No such session in this project.', 404);
    if (!records) throw new HttpError('Handoff records are not available here.', 409);
    const body = await readBody(c);
    const text = typeof body.text === 'string' ? body.text.trim() : '';
    if (!text) throw new HttpError('text: write the decision, word for word.');
    const why = typeof body.why === 'string' && body.why.trim() ? body.why.trim() : null;
    // Refused, not clipped: a kept decision is word for word.
    if (Math.max(text.length, why?.length ?? 0) > config.handoffRecordChars) throw new HttpError(`text and why: keep each under ${config.handoffRecordChars} characters.`);
    const kept = records.get(r.id)?.decisions.filter((d) => d.by === 'agent').length ?? 0;
    if (kept >= config.handoffAgentDecisions) throw new HttpError(`This session already holds ${kept} decisions kept by the agent, the most allowed; ask the person to keep more.`, 409);
    const held = records.addDecision(r, text, why, 'agent');
    return c.json({ record: held } satisfies HandoffRecordResponse);
  });

  app.get('/api/sessions/:sid/plans', (c) => {
    const record = sessions.get(c.req.param('sid'));
    if (!record) throw new HttpError('No such session.', 404);
    return c.json({ plans: plansOf(record.events).map((e, i) => ({ n: i + 1, at: e.at, state: e.state })) } satisfies SessionPlansResponse);
  });

  app.get('/api/sessions/:sid/plans/:n', (c) => {
    const record = sessions.get(c.req.param('sid'));
    const n = Number.parseInt(c.req.param('n'), 10);
    const plan = record && plansOf(record.events)[n - 1];
    if (!record || !plan) throw new HttpError('No such plan.', 404);
    let text = plan.plan!;
    try { text = fs.readFileSync(planFileOf(config, record.root, record.projectId, plan.planFile!), 'utf8'); } catch { /* the copy in the record is the same text */ }
    return c.json({ n, text } satisfies SessionPlanResponse);
  });

  app.post('/api/sessions/:sid/approvals/:aid', async (c) => {
    const b = await readBody(c);
    sessions.decide(c.req.param('sid'), c.req.param('aid'), b.decision, b.answers);
    return c.json({ ok: true });
  });

  // NDJSON over fetch, so the token travels in a header (EventSource cannot send one).
  app.get('/api/sessions/:sid/stream', (c) => {
    const id = c.req.param('sid');
    const record = sessions.get(id);
    if (!record) throw new HttpError('No such session.', 404);
    const after = Number.parseInt(c.req.query('after') ?? '0', 10) || 0;
    c.header('Content-Type', 'application/x-ndjson; charset=utf-8');
    return stream(c, async (s) => {
      const queue: string[] = [];
      let wake: (() => void) | null = null;
      const push = (line: string) => { queue.push(line); wake?.(); };
      for (const e of record.events) if (e.seq > after) push(JSON.stringify(e));
      const unsubscribe = sessions.subscribe(id, (e) => push(JSON.stringify(e)));
      let closed = false;
      s.onAbort(() => { closed = true; wake?.(); });
      const ping = setInterval(() => push(JSON.stringify({ kind: 'ping', at: new Date().toISOString() })), config.streamPingMs);
      try {
        while (!closed) {
          while (queue.length) await s.writeln(queue.shift()!);
          if (!sessions.isActive(id)) break;
          await new Promise<void>((resolve) => { wake = resolve; });
          wake = null;
        }
      } finally {
        clearInterval(ping);
        unsubscribe();
      }
    });
  });

  return app;
}
