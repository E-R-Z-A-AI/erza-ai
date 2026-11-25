import fs from 'node:fs';
import { Hono } from 'hono';
import type { SkillSourcesResponse } from '../../../../contracts/api.ts';
import type { Audit } from '../../shared/audit.ts';
import { HttpError, readBody } from '../../shared/http.ts';
import { canonicalFolder } from '../projects/index.ts';
import type { SkillLibrary } from './library.ts';
import type { SkillSources } from './sources.ts';

// owner: the pack a folder was registered by, which only removing the pack may take away.
export function sourceRoutes({ library, sources, audit, owner = () => null }: { library: SkillLibrary; sources: SkillSources; audit: Audit; owner?: (dir: string) => string | null }): Hono {
  const app = new Hono();
  const { config } = library;
  const note = (action: string, detail: string, outcome: string) => audit({ actor: 'person', area: 'skills', action, detail, outcome });
  const listed = (): SkillSourcesResponse => ({
    sources: [...config.skillRoots.map((path) => ({ path, configured: true })), ...sources.list().map((path) => ({ path, configured: false }))].map((s) => ({ ...s, exists: fs.existsSync(s.path) })),
  });

  app.get('/api/skills/sources', (c) => c.json(listed()));

  app.post('/api/skills/sources', async (c) => {
    const dir = canonicalFolder((await readBody(c)).path);
    if (config.skillRoots.includes(dir)) throw new HttpError('That folder is already a skill source set by the environment.', 409);
    if (!sources.list().includes(dir)) {
      if (sources.list().length >= config.skillSourceLimit) throw new HttpError(`At most ${config.skillSourceLimit} skill folders can be added; remove one first.`, 409);
      sources.add(dir);
      library.refresh();
      note('skill folder added', dir, 'added');
    }
    return c.json(listed(), 201);
  });

  app.delete('/api/skills/sources', (c) => {
    const dir = c.req.query('path') ?? '';
    const pack = owner(dir);
    if (pack) throw new HttpError(`That folder belongs to the pack ${pack}. Remove the pack under Packs instead.`, 409);
    if (!sources.remove(dir)) throw new HttpError('That folder is not a skill source added here.', 404);
    library.refresh();
    note('skill folder removed', dir, 'removed');
    return c.json(listed());
  });

  return app;
}
