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
    expect(d.nodes.filter((n) => n.type === 'agent.persona').map((n) => [n.id, (n.config as { personaId: string }).personaId])).toEqual([['build', 'p-build'], ['review', 'p-rev'], ['fix', 'p-build'], ['recheck', 'p-rev']]);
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

  it('an item that stops without finishing says so, so the map settles it blocked and retryable', () => {
    const d = item();
    const stopped = d.nodes.find((n) => n.id === 'stopped')!.config as { sets: { key: string }[] };
    expect(stopped.sets.map((x) => x.key)).toContain('blocked');
    expect(d.state).toHaveProperty('blocked');
  });

  it('a fixed item is checked once more before it counts as reviewed, and one that still has findings is blocked', () => {
    const d = item();
    expect(d.edges).toContainEqual({ from: 'fix', fromPort: 'fixed', to: 'recheck', toPort: 'in' });
    expect(d.edges).toContainEqual({ from: 'recheck', fromPort: 'clean', to: 'tellfixed', toPort: 'in' });
    expect(d.edges).toContainEqual({ from: 'recheck', fromPort: 'findings', to: 'tellblocked', toPort: 'in' });
    expect(d.edges.some((e) => e.from === 'fix' && e.to === 'tellfixed')).toBe(false);
    expect((d.nodes.find((n) => n.id === 'recheck')!.config as { personaId: string }).personaId).toBe('p-rev');
  });

  it('a conflict or an empty merge blocks the card with the reason, and the board steps never fail the loop', () => {
    const d = loop();
    const into = (to: string) => d.edges.filter((e) => e.from === 'judge' && e.to === to);
    expect(into('tellconflict')).toHaveLength(1);
    expect(into('tellempty')).toHaveLength(1);
    expect(into('tellmerge')[0].fromPort).toBe('default');
    for (const id of ['tellconflict', 'tellempty']) expect(d.nodes.find((n) => n.id === id)!.config).toMatchObject({ status: 'blocked' });
    expect(d.nodes.find((n) => n.id === 'merge')!.onError).toEqual({ route: 'skipped' });
    expect(d.nodes.find((n) => n.id === 'tellmerge')!.onError).toBe('continue');
  });

  it('checks each merged card with the project accept step, whose work is a no-op unless the project turned host checks on', () => {
    const d = loop();
    expect(d.nodes.find((n) => n.id === 'accept')).toMatchObject({ type: 'project.accept', onError: 'continue' });
    expect(d.edges).toContainEqual({ from: 'tellmerge', fromPort: 'next', to: 'accept', toPort: 'in' });
    expect(d.edges).toContainEqual({ from: 'accept', fromPort: 'next', to: 'merging', toPort: 'again' });
    expect(d.edges.some((e) => e.from === 'tellmerge' && e.to === 'merging')).toBe(false);
    expect(d.edges.some((e) => ['tellconflict', 'tellempty'].includes(e.from) && e.to === 'accept')).toBe(false);
  });

  it('leaves the undeclared-writes mode to the configuration', () => {
    expect(JSON.stringify(loop())).not.toContain('undeclared');
  });
});
