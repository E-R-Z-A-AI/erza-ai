import { Hono } from 'hono';
import type { PersonaPreviewResponse, PersonaTryResponse, PersonaTurn } from '../../../../contracts/api.ts';
import type { Audit } from '../../shared/audit.ts';
import type { Config } from '../../shared/config.ts';
import { HttpError, readBody } from '../../shared/http.ts';
import type { PersonaDirectory } from './directory.ts';
import { draftFieldsOf } from './routes.ts';
import type { PersonaStore } from './store.ts';
import type { PersonaModel } from './testing/run.ts';

export interface TryRouteDeps { config: Config; personas: PersonaStore; directory: PersonaDirectory; model: PersonaModel; audit?: Audit }

function turns(raw: unknown, limit: number, chars: number): PersonaTurn[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) throw new HttpError('history must be a list of turns.');
  if (raw.length >= limit) throw new HttpError(`A try-it conversation holds at most ${limit / 2} exchanges (ACC_PERSONA_TRY_TURNS). Start a new one.`, 409);
  return raw.map((t, i) => {
    const turn = (t ?? {}) as Record<string, unknown>;
    if ((turn.role !== 'person' && turn.role !== 'persona') || typeof turn.text !== 'string' || turn.text.length > chars) throw new HttpError(`history[${i}] must be a person or persona turn of at most ${chars} characters.`);
    return { role: turn.role, text: turn.text };
  });
}

export function tryRoutes({ config, personas, directory, model, audit = () => {} }: TryRouteDeps): Hono {
  const app = new Hono();
  const compiled = async (c: Parameters<typeof readBody>[0]) => {
    const body = await readBody(c);
    const text = directory.compileDraft(draftFieldsOf(body, config, personas));
    return { body, text: typeof body.personaId === 'string' && typeof body.projectId === 'string' ? directory.inProject(text, body.personaId, body.projectId) : text };
  };

  app.post('/api/personas/compile-preview', async (c) => {
    const { text } = await compiled(c);
    return c.json({ text, chars: text.length, limit: config.personaCompiledChars } satisfies PersonaPreviewResponse);
  });

  app.post('/api/personas/try', async (c) => {
    const { body, text } = await compiled(c);
    const history = turns(body.history, config.personaTryTurns * 2, config.personaTestReplyChars);
    if (typeof body.message !== 'string' || !body.message.trim() || body.message.length > config.personaTestPromptChars) throw new HttpError(`message must be text of at most ${config.personaTestPromptChars} characters.`);
    const reply = await model.reply(text, history, body.message);
    audit({ actor: 'person', area: 'agents', action: 'persona try', detail: `exchange ${history.length / 2 + 1}`, outcome: 'persona try' });
    return c.json({ reply } satisfies PersonaTryResponse);
  });

  return app;
}
