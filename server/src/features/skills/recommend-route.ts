import { Hono } from 'hono';
import { SESSION_STAGES, SKILL_STRATEGIES, type SessionStage, type SkillIntentRefinement, type SkillRecommendation, type SkillStrategy } from '../../../../contracts/api.ts';
import { HttpError, readBody } from '../../shared/http.ts';
import type { ProjectRegistry } from '../projects/index.ts';
import { companionCaps, withCompanions } from './graph/expand.ts';
import type { SkillIntent } from './intent/service.ts';
import type { SkillLibrary } from './library.ts';
import { recommendSkills, routerTuning } from './router.ts';

interface RecommendBody { prompt: string; stage: SessionStage | null; strategy: SkillStrategy; includeLibrary: boolean; allowCloud: boolean }

function recommendBody(body: Record<string, unknown>, library: SkillLibrary): RecommendBody {
  if (typeof body.prompt !== 'string' || !body.prompt.trim()) throw new HttpError('prompt must be a non-empty string.');
  if (body.prompt.length > library.config.promptLimitChars) throw new HttpError(`prompt must be at most ${library.config.promptLimitChars} characters.`);
  if (body.stage !== undefined && body.stage !== null && !SESSION_STAGES.includes(body.stage as SessionStage)) throw new HttpError(`stage must be one of ${SESSION_STAGES.join(', ')}.`);
  if (body.includeLibrary !== undefined && typeof body.includeLibrary !== 'boolean') throw new HttpError('includeLibrary must be true or false.');
  if (body.strategy !== undefined && !SKILL_STRATEGIES.includes(body.strategy as SkillStrategy)) throw new HttpError(`strategy must be one of ${SKILL_STRATEGIES.join(', ')}.`);
  if (body.allowCloud !== undefined && typeof body.allowCloud !== 'boolean') throw new HttpError('allowCloud must be true or false.');
  return { prompt: body.prompt, stage: (body.stage ?? null) as SessionStage | null, strategy: (body.strategy ?? library.config.skillRouterStrategy) as SkillStrategy, includeLibrary: body.includeLibrary === true, allowCloud: body.allowCloud === true };
}

export function recommendRoutes({ library, registry, intent }: { library: SkillLibrary; registry: ProjectRegistry; intent: SkillIntent }): Hono {
  const app = new Hono();
  const vectors = intent.vectors;

  app.post('/api/projects/:id/skills/recommend', async (c) => {
    const project = registry.known(c.req.param('id'));
    const body = recommendBody(await readBody(c), library);
    const corpus = library.all();
    const tuning = routerTuning(library.config);
    const semantic = await vectors.scores(corpus, body.prompt);
    const enabled = new Set(project.enabledSkills);
    const fit = intent.stacks.fit(project.path, corpus, enabled);
    const result: SkillRecommendation = recommendSkills(corpus, { prompt: body.prompt, stage: body.stage, enabledIds: project.enabledSkills, semantic, fit, tuning });
    if (body.strategy !== 'routing') {
      result.chosen = withCompanions(result.chosen, intent.graphs.graph(corpus), (id) => enabled.has(id), companionCaps(library.config));
    }
    result.strategy = body.strategy;
    result.semantic = vectors.status(corpus);
    if (body.includeLibrary) {
      result.suggestions = recommendSkills(corpus, { prompt: body.prompt, stage: body.stage, semantic, fit, tuning: { ...tuning, limit: tuning.limit + enabled.size } }).chosen
        .filter((s) => !enabled.has(s.id) && !library.find(s.id)?.projectId).slice(0, library.config.skillRecommendLimit);
    }
    return c.json(result);
  });

  // The slower second look at the unsent draft: the composer already has the words-only answer and calls this afterwards.
  // A cloud chat model reads the draft only when the person turned that on (or ACC_SKILL_DRAFT_REFINE_CLOUD=1).
  app.post('/api/projects/:id/skills/recommend/refine', async (c) => {
    const project = registry.known(c.req.param('id'));
    const body = recommendBody(await readBody(c), library);
    const cloud = intent.chatCloud();
    if (!cloud || body.allowCloud || library.config.skillDraftRefineCloud) return c.json(await intent.refine(project.path, project.enabledSkills, body.prompt, body.stage));
    const words = await intent.refine(project.path, project.enabledSkills, body.prompt, body.stage, false);
    return c.json({ ...words, fallback: `refining while you type would send the draft to ${cloud}, which is off`, held: cloud } satisfies SkillIntentRefinement);
  });
  return app;
}
