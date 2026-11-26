import { describe, expect, it } from 'vitest';
import { WorkflowDefinitionSchema } from '../../contracts/workflows.ts';
import { sdlcItemDefinition, sdlcLoopDefinition } from '../../server/src/features/workflows/templates/sdlc.ts';
import { validateWorkflow } from '../../server/src/features/workflows/validate.ts';
import { cel } from '../support/cel-world.ts';

const personas = { builder: 'p-build', reviewer: 'p-rev' };
const item = (o: { kit?: boolean; notes?: string } = {}) => sdlcItemDefinition({ personas, projectId: 'proj', kit: o.kit ?? false, notes: o.notes });
const loop = () => sdlcLoopDefinition({ projectId: 'proj', itemWorkflowId: 'wf-item', parallel: 3 });
const prompt = (d: ReturnType<typeof item>, id: string) => (d.nodes.find((n) => n.id === id)!.config as { prompt: string }).prompt;

describe('the AI SDLC template', () => {
  it('builds with the builder, reviews with the reviewer and fixes with the builder, in the chosen project', () => {
    const d = item();
    expect(d.nodes.filter((n) => n.type === 'agent.persona').map((n) => [n.id, (n.config as { personaId: string }).personaId])).toEqual([['build', 'p-build'], ['review', 'p-rev'], ['fix', 'p-build']]);
    expect(d.settings).toEqual({ projectId: 'proj' });
    expect(d.inputs).toMatchObject({ required: ['cardId', 'label', 'title'] });
  });

  it('uses the kit commit check only when asked, and passes the project notes to build and fix only', () => {
    expect(prompt(item(), 'build')).not.toContain('commit-check');
    expect(prompt(item({ kit: true }), 'build')).toContain('commit-check');
    expect(prompt(item({ kit: true }), 'review')).toContain('tasks accept');
    const noted = item({ notes: '  run dotnet test with -m:1  ' });
    expect(prompt(noted, 'build')).toContain('Project notes from the owner: run dotnet test with -m:1');
    expect(prompt(noted, 'fix')).toContain('run dotnet test with -m:1');
    expect(prompt(noted, 'review')).not.toContain('-m:1');
    expect(prompt(item({ notes: '   ' }), 'build')).not.toContain('Project notes');
  });

  it('runs the item workflow for each ready card and merges only items whose review was reached', () => {
    const d = loop();
    expect(d.settings).toEqual({ projectId: 'proj', singleRun: true });
    expect(d.nodes.find((n) => n.type === 'board.ready')?.config).toMatchObject({ max: 3 });
    expect(d.nodes.find((n) => n.type === 'flow.map')?.config).toMatchObject({ workflowId: 'wf-item', concurrency: 3, onItemError: 'collect-errors' });
    expect(d.edges.find((e) => e.from === 'finished' && e.to === 'merge')?.when).toMatchObject({ src: expect.stringContaining('"review:" + state.current.cardId') });
    expect(d.state).toHaveProperty('merge_error');
    expect(d.edges).toContainEqual({ from: 'merge', fromPort: 'skipped', to: 'tellskip', toPort: 'in' });
  });

  it('is a definition the contract and the real step schemas accept, with no error and no project of its own baked in', () => {
    for (const d of [item(), item({ kit: true, notes: 'x' }), loop()]) {
      expect(WorkflowDefinitionSchema.safeParse(d).success).toBe(true);
      const ids = new Set(d.nodes.map((n) => n.id));
      expect(d.edges.every((e) => ids.has(e.from) && ids.has(e.to))).toBe(true);
      expect(validateWorkflow(d, cel).issues.filter((i) => i.level === 'error')).toEqual([]);
      expect(JSON.stringify(d)).not.toContain('-m:1');
      expect(d.settings?.projectId).toBe('proj');
    }
  });
});
