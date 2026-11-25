import { Hono } from 'hono';
import type { BranchChanges, PullResponse } from '../../../../contracts/changes.ts';
import type { Config } from '../../shared/config.ts';
import { HttpError } from '../../shared/http.ts';
import type { ProjectRegistry } from '../projects/index.ts';
import { readBranchChanges, validRef } from './branch-diff.ts';
import { PullReader } from './pull.ts';

export function changesRoutes({ config, registry }: { config: Config; registry: ProjectRegistry }): Hono {
  const app = new Hono();
  const pulls = new PullReader(config);
  const ref = (name: string, value: string | undefined): string | undefined => {
    if (value === undefined || value === '') return undefined;
    if (!validRef(config, value)) throw new HttpError(`${name} is not a branch name.`, 400);
    return value;
  };

  app.get('/api/projects/:id/changes/pull', async (c) => {
    const root = registry.require(c.req.param('id')).path;
    const branch = ref('branch', c.req.query('branch'));
    if (!branch) throw new HttpError('branch is required.', 400);
    return c.json(await pulls.find(root, branch) satisfies PullResponse);
  });

  app.get('/api/projects/:id/changes', async (c) => {
    const root = registry.require(c.req.param('id')).path;
    return c.json(await readBranchChanges(config, root, { branch: ref('branch', c.req.query('branch')), base: ref('base', c.req.query('base')) }) satisfies BranchChanges);
  });

  return app;
}
