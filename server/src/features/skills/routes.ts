import { Hono } from 'hono';
import type { ProjectSkillsResponse } from '../../../../contracts/api.ts';
import type { Audit } from '../../shared/audit.ts';
import { HttpError, readBody } from '../../shared/http.ts';
import type { SessionRecord } from '../../../../contracts/api.ts';
import type { ModelServices } from '../models/index.ts';
import type { ProjectRecord, ProjectRegistry } from '../projects/index.ts';
import type { SkillIntent } from './intent/service.ts';
import type { SkillLibrary } from './library.ts';
import type { SkillGrowDismissed } from './grow/dismissed.ts';
import type { MergeDrafts } from './merge/drafts.ts';
import { mergeRoutes } from './merge/routes.ts';
import { growRoutes } from './grow/routes.ts';
import { pinRoutes } from './pin-routes.ts';
import type { SkillPins } from './pins.ts';
import type { SavedSkillSets } from './sets/saved.ts';
import { skillSetRoutes } from './sets/routes.ts';
import { recommendRoutes } from './recommend-route.ts';
import { fingerprintOf, reviewSkill } from './review.ts';
import { sourceRoutes } from './source-routes.ts';
import type { SkillSources } from './sources.ts';

const number = (raw: string | undefined) => (raw === undefined ? undefined : Number.parseInt(raw, 10) || 0);

export function projectSkills(library: SkillLibrary, project: ProjectRecord): ProjectSkillsResponse {
  const found = project.enabledSkills.map((id) => library.find(id));
  return { skills: found.filter((s) => s !== undefined), missing: project.enabledSkills.filter((_, i) => !found[i]) };
}

export function skillRoutes({ library, registry, pins, sets, sources, merges, dismissed, models, intent, audit = () => {}, sourceOwner, session, cloudAllowed, failing, recent }: { library: SkillLibrary; registry: ProjectRegistry; pins: SkillPins; sets: SavedSkillSets; sources: SkillSources; merges: MergeDrafts; dismissed: SkillGrowDismissed; models: ModelServices; intent: SkillIntent; audit?: Audit; sourceOwner?: (dir: string) => string | null; session: (id: string) => SessionRecord | undefined; cloudAllowed: () => boolean; failing: (skillId: string) => SessionRecord[]; recent: () => SessionRecord[] }): Hono {
  const app = new Hono();
  app.route('/', sourceRoutes({ library, sources, audit, ...(sourceOwner ? { owner: sourceOwner } : {}) }));
  app.route('/', recommendRoutes({ library, registry, intent }));
  app.route('/', pinRoutes({ library, registry, pins, audit }));
  app.route('/', skillSetRoutes({ library, registry, sets, audit }));
  app.route('/', mergeRoutes({ library, sources, drafts: merges, models, audit }));
  app.route('/', growRoutes({ library, drafts: merges, dismissed, models, audit, session, cloudAllowed, failing, recent, enabledSkills: (projectId) => registry.known(projectId).enabledSkills }));

  app.get('/api/skills', (c) => {
    const q = c.req.query();
    const ids = q.project ? registry.known(q.project).enabledSkills : undefined;
    return c.json(library.search({ q: q.q, scope: q.scope || undefined, collection: q.collection || undefined, ids, offset: number(q.offset), limit: number(q.limit) }, q.rescan === '1'));
  });

  app.get('/api/skills/:id', (c) => {
    const skill = library.detail(c.req.param('id'));
    const graph = intent.graphs.graph(library.all());
    const references = graph.links(skill.id).filter((l) => l.kind === 'references' || l.kind === 'declared').map((l) => ({ id: l.id, name: l.name }));
    return c.json({ skill: { ...skill, ...reviewSkill(skill, library.config), links: { references, referencedBy: graph.citedBy(skill.id) } } });
  });

  app.get('/api/skills/:id/disclosure', (c) => {
    const skill = library.find(c.req.param('id'));
    if (!skill) throw new HttpError('No such skill. It may have been moved or removed; rescan the library.', 404);
    return c.json({ disclosure: reviewSkill(skill, library.config).disclosure });
  });

  app.get('/api/projects/:id/skills', (c) => c.json(projectSkills(library, registry.known(c.req.param('id')))));

  app.put('/api/projects/:id/skills/:skill', async (c) => {
    const project = registry.known(c.req.param('id'));
    const enabled = (await readBody(c)).enabled;
    if (typeof enabled !== 'boolean') throw new HttpError('enabled must be true or false.');
    const id = c.req.param('skill');
    if (enabled) {
      const skill = library.find(id);
      if (!skill) throw new HttpError('No such skill. Rescan the library and try again.', 404);
      if (skill.projectId && skill.projectId !== project.id) throw new HttpError(`${skill.name} belongs to another project's repository and can only be enabled there.`, 409);
    }
    const result = projectSkills(library, registry.setEnabled(project.id, 'enabledSkills', id, enabled));
    const skill = library.find(id);
    if (enabled && skill) pins.set(project.id, id, fingerprintOf(skill, library.config));
    else pins.remove(project.id, id);
    audit({ actor: 'person', area: 'skills', action: enabled ? 'enabled for project' : 'disabled for project', projectId: project.id, detail: skill ? `${skill.name} (${id})` : id, outcome: enabled ? 'enabled' : 'disabled' });
    return c.json(result);
  });

  return app;
}
