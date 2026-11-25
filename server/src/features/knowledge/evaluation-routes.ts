import { randomUUID } from 'node:crypto';
import { Hono } from 'hono';
import type { EvalOverview, EvalRun } from '../../../../contracts/knowledge.ts';
import type { Config } from '../../shared/config.ts';
import { HttpError } from '../../shared/http.ts';
import { byPersonHere } from '../../shared/security.ts';
import type { CheckRuns, RunScope } from './check-runs.ts';
import { estimateRun, generateChecks, runChecks, type EvalProject, type EvalSession } from './evaluation.ts';
import type { KnowledgeSource } from './sources.ts';

export interface EvaluationDeps {
  config: Config;
  sources: () => KnowledgeSource[];
  material: () => { projects: EvalProject[]; sessions: EvalSession[] };
  route: (question: string) => string;
  runs: CheckRuns;
  who: RunScope;
}

export type EvaluationResponse = EvalRun;

// A run starts only when the person asks from the page on this computer, after its cost was shown; one at a time, never over the budget.
export function evaluationRoutes({ config, sources, material, route, runs, who }: EvaluationDeps): Hono {
  const app = new Hono();
  let running = false;
  const plan = () => {
    const { projects, sessions } = material();
    const checks = generateChecks(projects, sessions, config.evalChecksPerRun);
    const list = sources();
    const estimate = estimateRun(checks, list.map((s) => s.id), { charsPerToken: config.evalCharsPerToken, usdPerMillion: config.evalEmbedUsdPerM, budgetUsd: config.evalBudgetUsd });
    return { projects, checks, list, estimate };
  };

  app.get('/api/knowledge/evaluation', async (c) => c.json({ estimate: plan().estimate, running, runs: await runs.recent(who, config.evalRunsShown), keptDays: config.evalRecordDays } satisfies EvalOverview));

  app.post('/api/knowledge/evaluation', async (c) => {
    if (!byPersonHere(c, config)) throw new HttpError('A check run is started only on this computer, from the ERZA page, after its cost is shown.', 403);
    if (running) throw new HttpError('A check run is already going.', 409);
    const { projects, checks, list, estimate } = plan();
    if (!estimate.withinBudget) throw new HttpError(`This run is estimated at $${estimate.usd.toFixed(4)}, over the $${estimate.budgetUsd} budget (ACC_EVAL_BUDGET_USD).`, 409);
    running = true;
    try {
      const { report } = await runChecks(checks, { sources: list, scope: { projects: projects.map((p) => p.id) }, limit: config.knowledgeSearchLimit, charsPerToken: config.evalCharsPerToken, route });
      const run: EvalRun = { runId: randomUUID(), at: new Date().toISOString(), checks: checks.length, estimateUsd: estimate.usd, report };
      await runs.save(run, who);
      return c.json(run satisfies EvaluationResponse);
    } finally { running = false; }
  });
  return app;
}
