import { Hono } from 'hono';
import type { SkillPin } from '../../../../contracts/api.ts';
import type { Audit } from '../../shared/audit.ts';
import { HttpError } from '../../shared/http.ts';
import type { ProjectRegistry } from '../projects/index.ts';
import type { SkillLibrary } from './library.ts';
import type { SkillPins } from './pins.ts';
import { fingerprintOf } from './review.ts';

export function pinRoutes({ library, registry, pins, audit }: { library: SkillLibrary; registry: ProjectRegistry; pins: SkillPins; audit: Audit }): Hono {
  const app = new Hono();

  app.get('/api/projects/:id/skills/pins', (c) => {
    const project = registry.known(c.req.param('id'));
    const state: Record<string, SkillPin> = {};
    for (const id of project.enabledSkills) {
      const skill = library.find(id);
      const pin = pins.get(project.id, id);
      state[id] = { pinned: !!pin, pinnedAt: pin?.pinnedAt ?? null, changedSinceEnabled: !!skill && !!pin && fingerprintOf(skill, library.config) !== pin.fingerprint };
    }
    return c.json({ pins: state });
  });

  app.post('/api/projects/:id/skills/:skill/pin', (c) => {
    const project = registry.known(c.req.param('id'));
    const id = c.req.param('skill');
    const skill = library.find(id);
    if (!skill || !project.enabledSkills.includes(id)) throw new HttpError('That skill is not enabled for this project.', 404);
    const pin = pins.set(project.id, id, fingerprintOf(skill, library.config));
    audit({ actor: 'person', area: 'skills', action: 'skill pinned', projectId: project.id, detail: `${skill.name} (${id})`, outcome: 'pinned' });
    return c.json({ pin: { pinned: true, pinnedAt: pin.pinnedAt, changedSinceEnabled: false } satisfies SkillPin });
  });

  return app;
}
