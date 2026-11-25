import { Hono } from 'hono';
import type { SkillSetPlan, SkillSetsResponse } from '../../../../../contracts/api.ts';
import type { Audit } from '../../../shared/audit.ts';
import { HttpError, readBody } from '../../../shared/http.ts';
import type { ProjectRecord, ProjectRegistry } from '../../projects/index.ts';
import type { SkillLibrary } from '../library.ts';
import { planSet } from './plan.ts';
import type { SavedSkillSets } from './saved.ts';

// What a session in this project may be given: its enabled skills and the skills its own repository carries.
export const allowedSkills = (library: SkillLibrary, project: ProjectRecord): Set<string> =>
  new Set([...project.enabledSkills, ...library.all().filter((s) => s.projectId === project.id).map((s) => s.id)]);

function skillIds(raw: unknown, max: number): string[] {
  if (!Array.isArray(raw) || raw.length === 0 || !raw.every((s) => typeof s === 'string')) throw new HttpError('skills must be a non-empty list of skill ids.');
  if (raw.length > max) throw new HttpError(`A skill set has at most ${max} steps.`);
  return [...new Set(raw as string[])];
}

export function skillSetRoutes({ library, registry, sets, audit }: { library: SkillLibrary; registry: ProjectRegistry; sets: SavedSkillSets; audit: Audit }): Hono {
  const app = new Hono();
  const config = library.config;
  const listed = (projectId: string): SkillSetsResponse => ({ sets: sets.list(projectId), nameChars: config.skillSetNameChars, maxSteps: config.skillSetMaxSteps });

  app.post('/api/projects/:id/skill-sets/plan', async (c) => {
    const project = registry.known(c.req.param('id'));
    const b = await readBody(c);
    return c.json(planSet(library, skillIds(b.skills, config.skillSetMaxSteps), allowedSkills(library, project), b.keepOrder === true) satisfies SkillSetPlan);
  });

  app.get('/api/projects/:id/skill-sets', (c) => c.json(listed(registry.known(c.req.param('id')).id)));

  app.put('/api/projects/:id/skill-sets/:name', async (c) => {
    const project = registry.known(c.req.param('id'));
    const name = c.req.param('name').replace(/\s+/g, ' ').trim();
    if (!name || name.length > config.skillSetNameChars) throw new HttpError(`Name the set in 1 to ${config.skillSetNameChars} characters.`);
    const ids = skillIds((await readBody(c)).skills, config.skillSetMaxSteps);
    const allowed = allowedSkills(library, project);
    const outside = ids.filter((id) => !allowed.has(id));
    if (outside.length) throw new HttpError(`${outside.length === 1 ? 'One skill is' : `${outside.length} skills are`} not turned on for this project, so the set cannot be saved with ${outside.length === 1 ? 'it' : 'them'}.`, 409);
    const saved = sets.save(project.id, name, ids, config.skillSetLimit);
    if (!saved) throw new HttpError(`This project already has ${config.skillSetLimit} saved sets; remove one first.`, 409);
    audit({ actor: 'person', area: 'skills', action: 'skill set saved', projectId: project.id, detail: `${name}: ${ids.map((id) => library.find(id)?.name ?? id).join(' → ')}`, outcome: 'saved' });
    return c.json(listed(project.id));
  });

  app.delete('/api/projects/:id/skill-sets/:name', (c) => {
    const project = registry.known(c.req.param('id'));
    const name = c.req.param('name');
    if (!sets.remove(project.id, name)) throw new HttpError('No saved set by that name.', 404);
    audit({ actor: 'person', area: 'skills', action: 'skill set removed', projectId: project.id, detail: name, outcome: 'removed' });
    return c.json(listed(project.id));
  });

  return app;
}
