import fs from 'node:fs';
import path from 'node:path';
import { Hono } from 'hono';
import type { SessionRecord, SkillGrowState, SkillMergeDraftResponse, SkillRepairState } from '../../../../../contracts/api.ts';
import type { Audit } from '../../../shared/audit.ts';
import { HttpError } from '../../../shared/http.ts';
import type { ModelServices } from '../../models/index.ts';
import type { SkillLibrary } from '../library.ts';
import type { MergeDrafts } from '../merge/drafts.ts';
import { draftFromFailures, draftFromSession, type Closest } from './compose.ts';
import { digestOf } from './digest.ts';
import type { SkillGrowDismissed } from './dismissed.ts';
import { topMatch } from './match.ts';
import { undraftable, worthSuggesting, type Offer } from './suggest.ts';

interface Deps {
  library: SkillLibrary; drafts: MergeDrafts; dismissed: SkillGrowDismissed; models: ModelServices; audit: Audit;
  session: (id: string) => SessionRecord | undefined; enabledSkills: (projectId: string) => string[]; cloudAllowed: () => boolean;
  // Newest first: finished sessions that opened the skill and went wrong.
  failing: (skillId: string) => SessionRecord[];
  recent: () => SessionRecord[];
}

export function growRoutes({ library, drafts, dismissed, models, audit, session, enabledSkills, cloudAllowed, failing, recent }: Deps): Hono {
  const app = new Hono();
  const note = (action: string, detail: string, outcome: string) => audit({ actor: 'person', area: 'skills', action, detail, outcome });
  const known = (id: string) => {
    const record = session(id);
    if (!record) throw new HttpError('No such session.', 404);
    return record;
  };
  const reader = () => {
    const status = models.status('chat');
    return { model: models.chat()?.id ?? null, host: status.cloud ? status.host : null, allowed: !status.cloud || cloudAllowed() };
  };

  const readable = (id: string): Closest | null => {
    const skill = library.find(id);
    if (!skill) return null;
    try {
      if (fs.statSync(skill.path).size > library.config.skillMergeSourceBytes) return null;
      return { id: skill.id, name: skill.name, path: skill.path, owned: drafts.isOutput(path.dirname(skill.path)), text: fs.readFileSync(skill.path, 'utf8') };
    } catch { return null; }
  };
  const closestTo = (request: string): Closest | null => {
    const near = topMatch(library, request, null);
    return near && near.score >= library.config.skillGrowNearScore ? readable(near.id) : null;
  };

  app.get('/api/sessions/:id/skill-grow', (c) => {
    const record = known(c.req.param('id'));
    const who = reader();
    const hold: Offer = who.model !== null && who.allowed ? worthSuggesting(record, enabledSkills(record.projectId), { library, dismissed, recent }) : { offer: false };
    return c.json({ suggest: hold.offer, ...(hold.offer && hold.again ? { again: hold.again } : {}), ...(hold.offer && hold.why ? { why: hold.why } : {}), reader: who } satisfies SkillGrowState);
  });

  app.post('/api/sessions/:id/skill-grow/dismiss', (c) => {
    const record = known(c.req.param('id'));
    dismissed.add(record.id, digestOf(record).prompts[0] ?? '');
    note('skill suggestion dismissed', record.id, 'dismissed');
    return c.json({ dismissed: true });
  });

  app.post('/api/sessions/:id/skill-draft', async (c) => {
    const record = known(c.req.param('id'));
    const blocked = undraftable(record);
    if (blocked) throw new HttpError(blocked, 409);
    const chat = models.chat();
    if (!chat) throw new HttpError('Set up a chat model in Models', 503);
    const who = reader();
    if (!who.allowed) throw new HttpError(`Your chat model runs on ${who.host}, another machine, and you have not let it read finished sessions. Turn that on in Memory, or choose a local chat model in Models.`, 409);
    const draft = await draftFromSession(library, chat, record, closestTo(digestOf(record).prompts.join('\n')), c.req.raw.signal);
    drafts.put(draft);
    note('skill drafted from session', `${record.id} -> ${draft.id}`, 'drafted');
    return c.json({ draft } satisfies SkillMergeDraftResponse, 201);
  });

  app.get('/api/skills/:id/repair', (c) => {
    const id = c.req.param('id');
    if (!library.find(id)) throw new HttpError('No such skill.', 404);
    const wentWrong = failing(id).length;
    return c.json({ wentWrong, reads: Math.min(wentWrong, library.config.skillRepairSessions), reader: reader() } satisfies SkillRepairState);
  });

  app.post('/api/skills/:id/repair-draft', async (c) => {
    const skill = readable(c.req.param('id'));
    if (!skill) throw new HttpError('No such skill, or it is too large to improve here.', 404);
    const records = failing(skill.id).slice(0, library.config.skillRepairSessions);
    if (!records.length) throw new HttpError(`No session that opened ${skill.name} went wrong; there is nothing to learn from.`, 409);
    const chat = models.chat();
    if (!chat) throw new HttpError('Set up a chat model in Models', 503);
    const who = reader();
    if (!who.allowed) throw new HttpError(`Your chat model runs on ${who.host}, another machine, and you have not let it read finished sessions. Turn that on in Memory, or choose a local chat model in Models.`, 409);
    const draft = await draftFromFailures(library, chat, skill, records, c.req.raw.signal);
    drafts.put(draft);
    note('skill improvement drafted from sessions that went wrong', `${skill.name}: ${records.map((r) => r.id).join(', ')} -> ${draft.id}`, 'drafted');
    return c.json({ draft } satisfies SkillMergeDraftResponse, 201);
  });

  return app;
}
