import { Hono } from 'hono';
import { PERSONA_DENIABLE, type PersonaDeniable, type PersonaOverlay, type ProjectLinks } from '../../../../contracts/api.ts';
import type { Audit } from '../../shared/audit.ts';
import type { Config } from '../../shared/config.ts';
import { HttpError, readBody } from '../../shared/http.ts';
import { clean } from './validate.ts';
import { unionDenies, type PersonaPlacements } from './placement.ts';
import type { PersonaStore } from './store.ts';

export interface PlacementRouteDeps {
  config: Config;
  personas: PersonaStore;
  placements: PersonaPlacements;
  known: (projectId: string) => void;
  refusal: (profileId: string, denies: PersonaDeniable[]) => string | null;
  emit: (event: { name: 'placement-changed'; kind: 'persona'; id: string }) => void;
  audit: Audit;
}

const NOT_KNOWN = (id: string) => new HttpError(`No such persona ${id}.`, 404);

export function placementRoutes({ config, personas, placements, known, refusal, emit, audit }: PlacementRouteDeps): Hono {
  const app = new Hono();
  const note = (action: string, id: string, projectId: string | null, detail: string) => {
    audit({ actor: 'person', area: 'agents', action, ...(projectId ? { projectId } : {}), detail: `${personas.get(id)?.name ?? id}: ${detail}`, outcome: action });
    emit({ name: 'placement-changed', kind: 'persona', id });
  };
  const persona = (id: string) => personas.get(id) ?? (() => { throw NOT_KNOWN(id); })();

  app.put('/api/personas/:id/placement', async (c) => {
    const id = c.req.param('id');
    persona(id);
    const { projects } = await readBody(c);
    if (projects !== null && (!Array.isArray(projects) || projects.some((p) => typeof p !== 'string' || !p))) throw new HttpError('projects must be null (every project) or a list of project ids.', 422);
    const links = projects as ProjectLinks;
    if (links && links.length > config.placementProjectsMax) throw new HttpError(`A persona may be limited to at most ${config.placementProjectsMax} projects (ACC_PLACEMENT_PROJECTS_MAX).`, 422);
    for (const p of links ?? []) known(p);
    placements.setProjects(id, links === null ? null : [...new Set(links)]);
    note('placement changed', id, null, links === null ? 'every project' : `${new Set(links).size} project(s)`);
    return c.json({ placement: placements.placement(id) });
  });

  app.put('/api/personas/:id/placement/:projectId', async (c) => {
    const id = c.req.param('id');
    const projectId = c.req.param('projectId');
    const p = persona(id);
    known(projectId);
    if (!placements.placed(id, projectId)) throw new HttpError('This persona does not work in that project, so it has nothing to tune there.', 409);
    const body = await readBody(c);
    const extra = Object.keys(body).filter((k) => !['extra', 'profileId', 'denies'].includes(k));
    if (extra.length) throw new HttpError(`An overlay holds extra, profileId and denies; not ${extra.join(', ')}.`, 422);
    const text = clean(body.extra, 'extra', config.personaOverlayChars, { lines: true });
    const profileId = body.profileId === undefined || body.profileId === null || body.profileId === '' ? null : String(body.profileId);
    const denies = body.denies === undefined ? [] : body.denies;
    if (!Array.isArray(denies) || denies.some((d) => !(PERSONA_DENIABLE as readonly string[]).includes(d as string))) throw new HttpError(`denies takes ${PERSONA_DENIABLE.join(', ')}.`, 422);
    const united = unionDenies(p.limits.denies, denies as PersonaDeniable[]);
    const why = refusal(profileId ?? p.profileId, united);
    if (why) throw new HttpError(why, 409);
    const fields: Omit<PersonaOverlay, 'updatedAt'> = { extra: text, profileId, denies: denies as PersonaDeniable[] };
    placements.setOverlay(id, projectId, fields);
    note('placement changed', id, projectId, `overlay: ${text ? 'extra instructions' : 'no extra instructions'}${profileId ? ', other agent' : ''}, ${fields.denies.length} more refused kind(s)`);
    return c.json({ placement: placements.placement(id) });
  });

  app.delete('/api/personas/:id/placement/:projectId', (c) => {
    const id = c.req.param('id');
    persona(id);
    placements.clearOverlay(id, c.req.param('projectId'));
    note('placement changed', id, c.req.param('projectId'), 'overlay reset');
    return c.json({ placement: placements.placement(id) });
  });

  return app;
}
