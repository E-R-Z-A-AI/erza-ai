import { Hono } from 'hono';
import type { SkillMergeDraftResponse, SkillMergeSaveResponse } from '../../../../../contracts/api.ts';
import type { Audit } from '../../../shared/audit.ts';
import { HttpError, readBody } from '../../../shared/http.ts';
import type { ModelServices } from '../../models/index.ts';
import type { SkillLibrary } from '../library.ts';
import type { SkillSources } from '../sources.ts';
import { draftMerge } from './compose.ts';
import type { MergeDrafts } from './drafts.ts';
import { saveMerge } from './save.ts';

export function mergeRoutes({ library, sources, drafts, models, audit }: { library: SkillLibrary; sources: SkillSources; drafts: MergeDrafts; models: ModelServices; audit: Audit }): Hono {
  const app = new Hono();
  const note = (action: string, detail: string, outcome: string) => audit({ actor: 'person', area: 'skills', action, detail, outcome });
  const known = (id: string) => {
    const draft = drafts.get(id);
    if (!draft) throw new HttpError('No such merge draft. It may have expired; draft the merge again.', 404);
    return draft;
  };

  app.post('/api/skills/merge/draft', async (c) => {
    const ids = (await readBody(c)).skillIds;
    if (!Array.isArray(ids) || !ids.every((id) => typeof id === 'string')) throw new HttpError('skillIds must be a list of skill ids.');
    const chat = models.chat();
    if (!chat) throw new HttpError('Set up a chat model in Models', 503);
    const draft = await draftMerge(library, chat, ids, c.req.raw.signal);
    drafts.put(draft);
    note('merge drafted', `${draft.sources.map((s) => s.name).join(' + ')} -> ${draft.name} (${draft.model})`, 'drafted');
    return c.json({ draft } satisfies SkillMergeDraftResponse, 201);
  });

  app.get('/api/skills/merge/:id', (c) => c.json({ draft: known(c.req.param('id')) } satisfies SkillMergeDraftResponse));

  app.post('/api/skills/merge/:id/save', async (c) => {
    const draft = known(c.req.param('id'));
    const skill = saveMerge(draft, await readBody(c), { library, sources, drafts });
    if (draft.sessionId) note('skill from session saved', `${draft.id} -> ${skill.id}`, 'saved');
    else note('merged skill saved', `${draft.sources.map((s) => s.name).join(' + ')} -> ${skill.path}`, 'saved');
    return c.json({ skill } satisfies SkillMergeSaveResponse, 201);
  });

  app.delete('/api/skills/merge/:id', (c) => {
    const draft = known(c.req.param('id'));
    drafts.remove(draft.id);
    note('merge draft discarded', draft.name, 'discarded');
    return c.json({ removed: true });
  });

  return app;
}
