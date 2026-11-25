import { Hono } from 'hono';
import type { CommandRulesResponse } from '../../../../contracts/api.ts';
import { readBody } from '../../shared/http.ts';
import { viaSuffix } from '../../shared/via.ts';
import type { ProjectRegistry } from '../projects/index.ts';
import type { CommandRules } from './command-rules.ts';

export function commandRuleRoutes({ registry, rules }: { registry: Pick<ProjectRegistry, 'known'>; rules: CommandRules }): Hono {
  const app = new Hono();
  const state = (id: string): CommandRulesResponse => {
    const project = registry.known(id);
    return { rules: rules.list(project.id), suggestions: rules.suggestions(project.id, project.path) };
  };

  app.get('/api/projects/:id/command-rules', (c) => c.json(state(c.req.param('id'))));

  app.post('/api/projects/:id/command-rules', async (c) => {
    const project = registry.known(c.req.param('id'));
    rules.add(project.id, (await readBody(c)).pattern, project.path, 'person', viaSuffix(c));
    return c.json(state(project.id), 201);
  });

  app.delete('/api/projects/:id/command-rules/:rule', (c) => {
    const project = registry.known(c.req.param('id'));
    rules.remove(project.id, c.req.param('rule'), viaSuffix(c));
    return c.json(state(project.id));
  });

  app.post('/api/projects/:id/command-suggestions/declined', async (c) => {
    const project = registry.known(c.req.param('id'));
    rules.decline(project.id, (await readBody(c)).pattern);
    return c.json(state(project.id));
  });

  return app;
}
