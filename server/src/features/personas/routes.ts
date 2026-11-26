import { Hono } from 'hono';
import type { PersonaDeniable, PersonaEnforcement, PersonaNotesResponse, PersonaPresetsResponse, PersonaResponse, PersonasResponse, PersonaV2, PersonaV2Fields } from '../../../../contracts/api.ts';
import type { Audit } from '../../shared/audit.ts';
import type { Config } from '../../shared/config.ts';
import { HttpError, readBody } from '../../shared/http.ts';
import type { PersonaDirectory } from './directory.ts';
import { fieldsFromV1, validPersonaV1 } from './legacy.ts';
import type { PersonaPlacements } from './placement.ts';
import { PERSONA_PRESETS } from './presets/index.ts';
import { fieldsOf, type PersonaStore } from './store.ts';
import type { PersonaTestStore } from './testing/store.ts';
import { validPersonaV2 } from './validate.ts';

export interface PersonaRouteDeps {
  config: Config; personas: PersonaStore; directory: PersonaDirectory; tests: PersonaTestStore; placements: PersonaPlacements; known: (projectId: string) => void; audit?: Audit;
  // Why this profile cannot carry these restrictions, or null: the sessions feature knows which runtimes route approvals here.
  refusal: (profileId: string, denies: PersonaDeniable[]) => string | null;
  // How the restrictions of a persona on this profile are kept; null when it has none.
  enforcement: (profileId: string, denies: PersonaDeniable[]) => PersonaEnforcement | null;
  spend: (personaId: string) => { usd: number; sessions: number };
}

// A v1-shaped body is accepted for one release and migrated here; both then pass the same v2 validation.
export function fieldsOfBody(raw: Record<string, unknown>, config: Config): PersonaV2Fields {
  return validPersonaV2('identity' in raw ? raw : (fieldsFromV1(validPersonaV1(raw, config)) as unknown as Record<string, unknown>), config);
}

// A draft is never allowed to name a file of its own: only the saved persona's own instructions file is read for it.
export function draftFieldsOf(body: Record<string, unknown>, config: Config, personas: PersonaStore): PersonaV2Fields {
  if (!body.draft || typeof body.draft !== 'object' || Array.isArray(body.draft)) throw new HttpError('draft must be a persona.');
  const fields = fieldsOfBody(body.draft as Record<string, unknown>, config);
  const saved = typeof body.personaId === 'string' ? personas.get(body.personaId) : undefined;
  return fields.instructionsFile && fields.instructionsFile !== saved?.instructionsFile ? { ...fields, instructionsFile: null } : fields;
}

export function changedFields(before: PersonaV2Fields, after: PersonaV2Fields): string[] {
  const differs = (a: unknown, b: unknown) => JSON.stringify(a) !== JSON.stringify(b);
  const top = (['identity', 'instructionsFile', 'profileId', 'skills', 'tools', 'knowledge', 'next'] as const).filter((k) => differs(before[k], after[k]));
  const personality = (Object.keys(after.personality) as (keyof PersonaV2['personality'])[]).filter((k) => differs(before.personality[k], after.personality[k])).map((k) => `personality.${k}`);
  const limits = (Object.keys(after.limits) as (keyof PersonaV2['limits'])[]).filter((k) => differs(before.limits[k], after.limits[k])).map((k) => `limits.${k}`);
  return [...top, ...personality, ...limits];
}

export function personaRoutes({ config, personas, directory, tests, placements, known, audit = () => {}, refusal, enforcement, spend }: PersonaRouteDeps): Hono {
  const app = new Hono();
  const checked = async (raw: Record<string, unknown>, id: string | null = null) => {
    const fields = fieldsOfBody(raw, config);
    personas.checkNext(id, fields.next);
    directory.compileDraft(fields);
    const why = refusal(fields.profileId, fields.limits.denies);
    if (why) throw new HttpError(why, 409);
    return fields;
  };
  const note = (action: string, name: string, denies: PersonaDeniable[], changed: string[] = [], profileId = '') =>
    audit({ actor: 'person', area: 'agents', action, detail: `${name}${denies.length ? `, may not use ${denies.join(', ')}${enforcement(profileId, denies) === 'copy' ? ' (kept by a throwaway copy)' : ''}` : ''}${changed.length ? `, changed ${changed.join(', ')}` : ''}`, outcome: action });

  app.get('/api/personas', (c) => {
    const project = c.req.query('project');
    if (project) known(project);
    const shown = personas.list().filter((p) => !project || placements.placed(p.id, project));
    return c.json({ personas: shown.map((p) => { const s = spend(p.id); return { ...p, monthSpendUsd: s.usd, sessions: s.sessions, placement: placements.placement(p.id), enforcedBy: enforcement(p.profileId, p.denies) }; }), flagged: personas.flaggedList(), ...(placements.recovered ? { placementsUnread: true } : {}) } satisfies PersonasResponse);
  });

  app.get('/api/persona-presets', (c) => c.json({ presets: PERSONA_PRESETS } satisfies PersonaPresetsResponse));

  app.post('/api/personas', async (c) => {
    const persona = personas.create(await checked(await readBody(c)));
    note('persona created', persona.name, persona.denies, [], persona.profileId);
    if (placements.recovered) placements.setProjects(persona.id, null);
    return c.json({ persona } satisfies PersonaResponse, 201);
  });

  app.put('/api/personas/:id', async (c) => {
    const id = c.req.param('id');
    const before = personas.get(id);
    const persona = personas.update(id, await checked(await readBody(c), id));
    note('persona changed', persona.name, persona.denies, before ? changedFields(fieldsOf(before), fieldsOf(persona)) : [], persona.profileId);
    return c.json({ persona } satisfies PersonaResponse);
  });

  app.get('/api/personas/:id/notes', (c) => {
    const persona = personas.get(c.req.param('id'));
    if (!persona) throw new HttpError('No such persona.', 404);
    return c.json({ notes: personas.notes.of(persona.id), learn: persona.knowledge.learn, max: config.personaMemoryNotes } satisfies PersonaNotesResponse);
  });

  app.delete('/api/personas/:id/notes/:noteId', (c) => {
    const persona = personas.get(c.req.param('id'));
    if (!persona || !personas.notes.remove(persona.id, c.req.param('noteId'))) throw new HttpError('No such note.', 404);
    audit({ actor: 'person', area: 'agents', action: 'persona note removed', outcome: 'removed', detail: `persona ${persona.id}` });
    return c.body(null, 204);
  });

  app.delete('/api/personas/:id', (c) => {
    const persona = personas.remove(c.req.param('id'));
    tests.forget(persona.id);
    placements.forgetPersona(persona.id);
    note('persona removed', persona.name, []);
    return c.body(null, 204);
  });

  return app;
}
