import { Hono } from 'hono';
import type { PersonaTestRun, PersonaTestsResponse, PersonaTestsRunResponse } from '../../../../contracts/api.ts';
import type { Audit } from '../../shared/audit.ts';
import type { Config } from '../../shared/config.ts';
import { HttpError, readBody } from '../../shared/http.ts';
import type { PersonaDirectory } from './directory.ts';
import { draftFieldsOf } from './routes.ts';
import type { PersonaStore } from './store.ts';
import { runPrompt, type PersonaModel } from './testing/run.ts';
import { validPrompts, type PersonaTestStore } from './testing/store.ts';

export interface TestRouteDeps { config: Config; personas: PersonaStore; directory: PersonaDirectory; tests: PersonaTestStore; model: PersonaModel; audit?: Audit }

export function testRoutes({ config, personas, directory, tests, model, audit = () => {} }: TestRouteDeps): Hono {
  const app = new Hono();
  const saved = (id: string) => { const p = personas.get(id); if (!p) throw new HttpError('No such persona.', 404); return p; };
  const limits = { arabicMin: config.personaArabicShareMin, arabicMax: config.personaArabicShareMax, labelChars: config.agentFieldChars, judgeThreshold: config.personaJudgeThreshold };

  app.get('/api/personas/:id/tests', (c) => {
    const id = saved(c.req.param('id')).id;
    return c.json({ prompts: tests.prompts(id), lastRuns: tests.lastRuns(id) } satisfies PersonaTestsResponse);
  });

  app.put('/api/personas/:id/tests', async (c) => {
    const id = saved(c.req.param('id')).id;
    const prompts = tests.replace(id, validPrompts((await readBody(c)).prompts, config));
    audit({ actor: 'person', area: 'agents', action: 'persona tests saved', detail: `${prompts.length} prompts`, outcome: 'persona tests saved' });
    return c.json({ prompts });
  });

  app.post('/api/personas/tests/run', async (c) => {
    const body = await readBody(c);
    if (typeof body.personaId !== 'string') throw new HttpError('personaId must be a persona id.');
    const persona = saved(body.personaId);
    if (body.promptIds !== undefined && !Array.isArray(body.promptIds)) throw new HttpError('promptIds must be a list.');
    const draft = draftFieldsOf(body, config, personas);
    const text = directory.compileDraft(draft);
    const chosen = tests.prompts(persona.id).filter((p) => !body.promptIds || (body.promptIds as unknown[]).includes(p.id));
    const before = new Map(tests.lastRuns(persona.id).map((r) => [r.promptId, r.outcome]));
    const runs: PersonaTestRun[] = [];
    for (const p of chosen) runs.push(await runPrompt(p, text, persona.revision, model, limits, config.personaTestReplyChars));
    // Only a run of the saved persona becomes the baseline a later draft is compared with.
    if (body.record === true && JSON.stringify(draft) === JSON.stringify(Object.fromEntries(Object.keys(draft).map((k) => [k, (persona as unknown as Record<string, unknown>)[k]])))) tests.record(runs);
    const regressions = runs.filter((r) => before.get(r.promptId) === 'pass' && r.outcome !== 'pass').map((r) => r.promptId);
    const count = (o: string) => runs.filter((r) => r.outcome === o).length;
    audit({ actor: 'person', area: 'agents', action: 'persona tests run', detail: `${count('pass')} pass, ${count('fail')} fail, ${count('error')} error`, outcome: 'persona tests run' });
    return c.json({ runs, regressions } satisfies PersonaTestsRunResponse);
  });

  return app;
}
