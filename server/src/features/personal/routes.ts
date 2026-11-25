import { Hono } from 'hono';
import type { PersonalHandoffsResponse, PersonalResponse, ProjectSummary, SessionCreatedResponse, SessionRecord } from '../../../../contracts/api.ts';
import type { Audit } from '../../shared/audit.ts';
import type { Config } from '../../shared/config.ts';
import { HttpError, readBody } from '../../shared/http.ts';
import { isPersonal, type ProjectRecord, type ProjectRegistry } from '../projects/index.ts';
import type { PersonalHandoffs } from './handoffs.ts';

export interface PersonalRouteDeps {
  config: Config;
  audit: Audit;
  registry: ProjectRegistry;
  handoffs: PersonalHandoffs;
  summarize: (project: ProjectRecord, exists: boolean) => Promise<Omit<ProjectSummary, 'exists'>>;
  session: (id: string) => SessionRecord | undefined;
  // Starts an ordinary session in the project, in the runtime of the conversation that proposed it when it still exists.
  start: (project: ProjectRecord, from: SessionRecord | undefined, prompt: string, title: string) => Promise<SessionRecord>;
}

export function personalRoutes({ config, audit, registry, handoffs, summarize, session, start }: PersonalRouteDeps): Hono {
  const app = new Hono();

  // Opening the space is its first use: the folder and record are made then, once.
  app.post('/api/personal', async (c) => {
    const before = registry.personalId();
    const p = registry.personal();
    if (before !== p.id) audit({ actor: 'person', area: 'personal', action: 'personal space created', projectId: p.id, detail: p.path, outcome: 'created' });
    return c.json({ project: { ...p, exists: true, ...(await summarize(p, true)) } } satisfies PersonalResponse);
  });

  app.get('/api/personal/handoffs', (c) => c.json({ handoffs: handoffs.list().filter((h) => registry.get(h.projectId)) } satisfies PersonalHandoffsResponse));

  // The person's confirmation; request: their edit of what was proposed, sent as the first message there.
  app.post('/api/personal/handoffs/:hid/confirm', async (c) => {
    const h = handoffs.require(c.req.param('hid'));
    const project = registry.require(h.projectId);
    if (isPersonal(project)) throw new HttpError('A hand-off goes to a project, not back to the personal space.', 409);
    const b = await readBody(c);
    if (b.request !== undefined && (typeof b.request !== 'string' || !b.request.trim())) throw new HttpError('request must be the text to send.');
    const prompt = typeof b.request === 'string' ? b.request.trim() : h.request;
    if (prompt.length > config.promptLimitChars) throw new HttpError(`The request is longer than ${config.promptLimitChars} characters.`);
    const record = await start(project, h.sessionId ? session(h.sessionId) : undefined, prompt, h.title);
    handoffs.remove(h.id);
    audit({ actor: 'person', area: 'personal', action: 'hand-off started', projectId: project.id, sessionId: record.id, detail: `from the personal space${h.sessionId ? `, conversation ${h.sessionId}` : ''}${prompt !== h.request ? ', request edited' : ''}`, outcome: 'started' });
    return c.json({ session: { ...record, events: [] } } satisfies SessionCreatedResponse, 201);
  });

  app.delete('/api/personal/handoffs/:hid', (c) => {
    const h = handoffs.require(c.req.param('hid'));
    handoffs.remove(h.id);
    audit({ actor: 'person', area: 'personal', action: 'hand-off dismissed', projectId: h.projectId, outcome: 'dismissed' });
    return c.json({ handoffs: handoffs.list() } satisfies PersonalHandoffsResponse);
  });

  return app;
}
