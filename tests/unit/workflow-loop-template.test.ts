import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import { WorkflowDefinitionSchema } from '../../contracts/workflows.ts';
import { workflowLoopRoutes } from '../../server/src/features/workflows/loop-routes.ts';
import { PERSONAL_SCOPE } from '../../server/src/features/access/index.ts';
import { cel } from '../support/cel-world.ts';
import { loopDefinition, reviewDefinition } from '../../server/src/features/workflows/templates/loop.ts';
import { validateWorkflow } from '../../server/src/features/workflows/validate.ts';

const personas = { reviewer: 'p-rev', planner: 'p-plan', qa: 'p-qa' };

describe('the Project review loop template', () => {
  it('makes the item workflow with the reviewer and the loop that maps it over the project files', () => {
    const item = reviewDefinition({ personas, specsFolder: '.agents/specs' });
    expect(item.nodes.find((n) => n.type === 'agent.persona')?.config).toMatchObject({ personaId: 'p-rev' });
    expect(item.settings).toBeUndefined();

    const loop = loopDefinition({ personas, projectId: 'proj', specsFolder: '.agents/specs', reviewWorkflowId: 'wf-item' });
    expect(loop.settings).toEqual({ projectId: 'proj', singleRun: true, chatStart: true });
    expect(loop.nodes.map((n) => n.type)).toEqual(['trigger.manual', 'project.files', 'flow.map', 'agent.persona', 'board.card.create', 'notify', 'agent.persona', 'notify', 'flow.end']);
    expect(loop.nodes.find((n) => n.type === 'project.files')?.config).toMatchObject({ folder: '.agents/specs' });
    expect(loop.nodes.find((n) => n.type === 'flow.map')?.config).toMatchObject({ workflowId: 'wf-item', onItemError: 'collect-errors' });
    expect(loop.nodes.filter((n) => n.type === 'agent.persona').map((n) => (n.config as { personaId: string }).personaId)).toEqual(['p-plan', 'p-qa']);
    expect(loop.inputs).toMatchObject({ properties: { message: expect.anything() } });
  });

  it('routes a planner answer that is not a plain JSON list to a notice instead of failing the run after the paid reviews', () => {
    const loop = loopDefinition({ personas, projectId: 'p', specsFolder: 'f', reviewWorkflowId: 'w' });
    expect(loop.nodes.find((n) => n.id === 'cards')?.onError).toEqual({ route: 'unreadable' });
    expect(loop.edges).toContainEqual({ from: 'cards', fromPort: 'unreadable', to: 'badplan', toPort: 'in' });
    expect(loop.edges).toContainEqual({ from: 'badplan', fromPort: 'next', to: 'end', toPort: 'in' });
    expect(loop.edges.filter((e) => e.from === 'cards' && e.fromPort === 'next')).toHaveLength(1);
  });

  it('is a definition the contract accepts, with every edge between its own nodes', () => {
    for (const d of [reviewDefinition({ personas, specsFolder: 'f' }), loopDefinition({ personas, projectId: 'p', specsFolder: 'f', reviewWorkflowId: 'w' })]) {
      expect(WorkflowDefinitionSchema.safeParse(d).success).toBe(true);
      const ids = new Set(d.nodes.map((n) => n.id));
      expect(d.edges.every((e) => ids.has(e.from) && ids.has(e.to))).toBe(true);
    }
  });

  it('passes the real step schemas with no error, the map naming each item and keeping the item list', () => {
    const loop = loopDefinition({ personas, projectId: 'p', specsFolder: '.agents/specs', reviewWorkflowId: 'w' });
    for (const d of [reviewDefinition({ personas, specsFolder: '.agents/specs' }), loop]) expect(validateWorkflow(d, cel).issues.filter((i) => i.level === 'error')).toEqual([]);
    expect(loop.nodes.find((n) => n.type === 'flow.map')?.config).toMatchObject({ label: expect.anything(), itemsKey: 'items', concurrency: 1 });
  });
});

describe('the from-loop route', () => {
  const made: { name: string; definition: unknown }[] = [];
  const route = new Hono().onError((e, c) => c.json({ error: e.message }, (e as { status?: number }).status as 400 ?? 500)).route('/', workflowLoopRoutes({
    scope: PERSONAL_SCOPE,
    store: {
      createFrom: async (name: string, _s: unknown, _o: string, definition: unknown) => { made.push({ name, definition }); const id = `wf-${made.length}`; return { workflow: { id }, draft: { definition } }; },
      validate: () => [],
    } as never,
    personas: { get: (id) => (id.startsWith('p-') ? { id } : undefined) },
    projectExists: (id) => id === 'proj',
    specsFolder: '.agents/specs', specsExclude: ['README.md', '_*.md'], nameChars: 80,
  }));
  const post = (body: unknown) => route.request('/api/workflows/from-loop', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const ok = { name: 'Review', projectId: 'proj', reviewerId: 'p-rev', plannerId: 'p-plan', qaId: 'p-qa' };

  it('makes the item draft first and links the loop to it', async () => {
    const res = await post(ok);
    expect(res.status).toBe(201);
    expect(made.map((m) => m.name)).toEqual(['Review: review one spec', 'Review']);
    expect((made[1].definition as { nodes: { type: string; config: { workflowId?: string } }[] }).nodes.find((n) => n.type === 'flow.map')?.config.workflowId).toBe('wf-1');
    expect((made[1].definition as { nodes: { type: string; config: { exclude?: string[] } }[] }).nodes.find((n) => n.type === 'project.files')?.config.exclude).toEqual(['README.md', '_*.md']);
  });

  it('refuses an unknown project, an unknown persona and a missing field, and makes nothing', async () => {
    made.length = 0;
    expect((await post({ ...ok, projectId: 'gone' })).status).toBe(404);
    expect((await post({ ...ok, qaId: 'gone' })).status).toBe(404);
    expect((await post({ name: 'x' })).status).toBe(400);
    expect(made).toEqual([]);
  });
});
