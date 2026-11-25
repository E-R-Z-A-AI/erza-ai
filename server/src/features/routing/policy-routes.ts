import { Hono, type Context } from 'hono';
import { ROUTING_LEVELS, TASK_KINDS, WORK_SOURCES, type PolicyPatch, type RoutingDecideResponse, type RoutingExecutorsResponse, type RoutingCompileResponse, type RoutingLevel, type RoutingPolicyResponse, type RoutingPolicySaveResponse, type RoutingProposalsResponse, type RoutingReport, type WorkRequest } from '../../../../contracts/api.ts';
import { HttpError, readBody } from '../../shared/http.ts';
import { RateLimiter } from '../../shared/rate-limit.ts';
import type { RouterDeps } from './decide/types.ts';
import { executorViews } from './executors/view.ts';
import { compileInstructions } from './policy/compile.ts';
import { policyHash } from './policy/store.ts';
import { validationContext } from './validation-context.ts';
import { escalate, type EscalateDeps } from './escalate.ts';
import { buildReport } from './outcomes/report.ts';
import type { RoutingProposals } from './proposals-service.ts';
import type { WorkRouter } from './router.ts';
import type { TaskLog } from './task-log.ts';

export function policyRoutes(deps: RouterDeps, router: WorkRouter, log: TaskLog, escalation: Omit<EscalateDeps, 'deps' | 'router'>, proposals: RoutingProposals): Hono {
  const app = new Hono();
  const limiter = new RateLimiter({ perMinute: deps.config.routingDecidePerMinute, burst: deps.config.routingDecidePerMinute, maxKeys: 4 });

  const view = (projectId?: string, personaId?: string): RoutingPolicyResponse => {
    const policy = deps.policy.effective(projectId, personaId);
    return { policy, hash: policyHash(policy), mode: deps.config.routingMode, entryPoints: deps.config.routingEntryPoints, strategy: deps.config.routingStrategy, file: deps.policy.file(), warnings: [], problem: deps.policy.problem() };
  };

  app.get('/api/routing/policy', (c) => c.json(view(c.req.query('projectId') || undefined, c.req.query('personaId') || undefined)));

  app.post('/api/routing/escalate', async (c) => {
    const b = await readBody(c);
    if (typeof b.sessionId !== 'string') throw new HttpError('sessionId is required.');
    return c.json({ decision: await escalate({ deps, router, ...escalation }, b.sessionId, b.signal, b.preview === true) } satisfies RoutingDecideResponse);
  });

  app.get('/api/routing/report', (c) => {
    const days = Number(c.req.query('days')) || deps.config.routingStatsDays;
    const report = buildReport({ rows: deps.history(), outcomes: log.readOutcomes(), config: deps.config, policy: deps.policy.effective(c.req.query('projectId') || undefined), catalog: deps.catalog(), projectId: c.req.query('projectId') || null, days });
    return c.json(report satisfies RoutingReport);
  });

  app.get('/api/routing/proposals', (c) => c.json({ proposals: proposals.current(c.req.query('projectId') || null) } satisfies RoutingProposalsResponse));

  app.post('/api/routing/proposals/apply', async (c) => {
    const b = await readBody(c);
    if (typeof b.id !== 'string') throw new HttpError('id is required.');
    try {
      const p = await proposals.apply(b.id);
      deps.audit({ actor: 'person', area: 'agents', action: 'routing proposal applied', detail: p.text.slice(0, deps.config.auditDetailChars), outcome: 'saved' });
      return c.json({ applied: p, ...view() });
    } catch (e) {
      const err = e as Error & { status?: number; rule?: string };
      throw new HttpError(err.message, err.status ?? (err.rule ? 422 : 500));
    }
  });

  app.get('/api/routing/executors', async (c) => c.json({ executors: await executorViews(deps, c.req.query('projectId') ?? '') } satisfies RoutingExecutorsResponse));

  app.post('/api/routing/decide', async (c) => {
    if (limiter.take('decide') > 0) throw new HttpError('Too many test decisions this minute. Wait a moment.', 429);
    const b = await readBody(c);
    if (typeof b.projectId !== 'string' || typeof b.text !== 'string') throw new HttpError('projectId and text are required.');
    if (b.kind !== undefined && !(TASK_KINDS as readonly unknown[]).includes(b.kind)) throw new HttpError(`kind must be one of ${TASK_KINDS.join(', ')}.`);
    if (b.source !== undefined && !(WORK_SOURCES as readonly unknown[]).includes(b.source)) throw new HttpError(`source must be one of ${WORK_SOURCES.join(', ')}.`);
    const req: WorkRequest = { source: (b.source as WorkRequest['source']) ?? 'chat', projectId: b.projectId, text: b.text.slice(0, deps.config.promptLimitChars), attended: b.attended !== false, trusted: b.trusted !== false, ...(b.kind ? { kind: b.kind as WorkRequest['kind'] } : {}) };
    return c.json({ decision: await router.decide(req) } satisfies RoutingDecideResponse);
  });

  // The person's words become rules only here, when saved; each decision afterwards reads the rules, never the words.
  app.post('/api/routing/instructions/compile', async (c) => {
    if (limiter.take('compile') > 0) throw new HttpError('Too many tries this minute. Wait a moment.', 429);
    const b = await readBody(c);
    if (typeof b.text !== 'string' || !b.text.trim()) throw new HttpError('Write how Auto should choose first.');
    if (b.text.length > deps.config.routingInstructionsMaxChars) throw new HttpError(`Keep it to ${deps.config.routingInstructionsMaxChars} characters.`, 422);
    const chat = deps.chat?.() ?? null;
    if (!chat) throw new HttpError('Turning instructions into rules needs a chat model: set one up on the Models screen, or add rules by hand.', 409);
    const projectId = typeof b.projectId === 'string' && b.projectId ? b.projectId : null;
    const ctx = await validationContext(deps);
    const choices = await deps.choices();
    const vocab = { tiers: deps.policy.effective(projectId ?? undefined).tiers, agents: choices.filter((x) => x.profile.available && x.profile.model).map((x) => ({ id: x.profile.id, label: x.profile.label })), personas: deps.personaNames?.(projectId) ?? [] };
    try {
      const out = await compileInstructions(b.text, vocab, chat, deps.config, ctx);
      deps.audit({ actor: 'person', area: 'agents', action: 'routing instructions compiled', detail: `${projectId ?? 'settings'}: ${out.rules.length} rules proposed, ${out.dropped.length} left out, by ${out.model}`.slice(0, deps.config.auditDetailChars), outcome: 'previewed' });
      return c.json(out satisfies RoutingCompileResponse);
    } catch (e) { throw new HttpError((e as Error).message, 502); }
  });

  const level = (raw: string): RoutingLevel => {
    if (!(ROUTING_LEVELS as readonly string[]).includes(raw)) throw new HttpError(`level must be one of ${ROUTING_LEVELS.join(', ')}.`, 404);
    return raw as RoutingLevel;
  };

  const save = async (c: Context, lv: RoutingLevel, id: string | null) => {
    const b = await readBody(c);
    if (!b.patch || typeof b.patch !== 'object' || Array.isArray(b.patch)) throw new HttpError('patch must be an object.');
    if (lv !== 'settings' && !id) throw new HttpError('Name the project or persona.', 404);
    try {
      const done = deps.policy.save(lv, id, b.patch as PolicyPatch, await validationContext(deps), b.confirm === true);
      const keys = Object.keys(b.patch as object).join(', ') || 'nothing';
      deps.audit({ actor: 'person', area: 'agents', action: done.loosened.length ? 'routing policy loosened' : 'routing policy changed', detail: `${lv}${id ? ` ${id}` : ''}: ${keys}${done.loosened.length ? `; loosened ${done.loosened.join('; ')}` : ''}`.slice(0, deps.config.auditDetailChars), outcome: 'saved' });
      return c.json({ ...view(lv === 'projects' ? id ?? undefined : undefined), warnings: done.warnings, loosened: done.loosened } satisfies RoutingPolicySaveResponse);
    } catch (e) {
      const err = e as Error & { rule?: string; errors?: unknown; loosened?: string[] };
      if (err.rule) return c.json({ error: err.message, code: err.rule, rule: err.rule, errors: err.errors ?? [], loosened: err.loosened ?? [] }, 422);
      throw e;
    }
  };

  app.put('/api/routing/policy/:level', (c) => save(c, level(c.req.param('level')), null));
  app.put('/api/routing/policy/:level/:id', (c) => save(c, level(c.req.param('level')), c.req.param('id')));

  const reset = (c: Context, id: string | null) => {
    const lv = level(c.req.param('level') ?? '');
    deps.policy.reset(lv, id);
    deps.audit({ actor: 'person', area: 'agents', action: 'routing policy reset', detail: `${lv}${id ? ` ${id}` : ''}`, outcome: 'saved' });
    return c.json(view());
  };
  app.delete('/api/routing/policy/:level', (c) => reset(c, null));
  app.delete('/api/routing/policy/:level/:id', (c) => reset(c, c.req.param('id')));

  return app;
}
