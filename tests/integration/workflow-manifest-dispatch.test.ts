import { describe, expect, it } from 'vitest';
import type { WorkflowDefinition, WorkflowResponse } from '../../contracts/workflows.ts';
import { ALL_MODULES } from '../../server/src/features/workflows/nodes/index.ts';
import { setup, type Ctx } from '../support/ask-world.ts';
import { draftOf, publish, publishApproved, saveDefinition } from '../support/workflow-manifest.ts';

const text = { schema: { type: 'string' }, reducer: 'last' as const };
const def = (c: Ctx, members: { key: string; writes?: string[]; ownLimits?: boolean }[]): WorkflowDefinition => ({
  schemaVersion: 1, inputs: { type: 'object', properties: { task: { type: 'string' } } }, outputs: { type: 'object', properties: {} }, state: { report: text }, entry: 'start',
  nodes: [
    { id: 'start', type: 'trigger.manual', config: {} },
    { id: 'lead', type: 'agent.dispatch', config: { personaId: c.ids.lead, prompt: 'Split it.', output: 'report', asks: [c.ids.sage], members: members.map((m) => ({ personaId: c.ids[m.key], ...(m.writes ? { writes: m.writes } : {}), ...(m.ownLimits ? { ownLimits: true } : {}) })) } },
    { id: 'end', type: 'flow.end', config: {} },
  ],
  edges: [{ from: 'start', fromPort: 'next', to: 'lead', toPort: 'in' }, { from: 'lead', fromPort: 'next', to: 'end', toPort: 'in' }],
  settings: { projectId: c.project.id },
});

describe('the manifest of a dispatcher', () => {
  it('declares its traits, lists the lead, members, advisors and their files, and adding a member or an exception needs approval', async () => {
    const node = ALL_MODULES.find((m) => m.spec.type === 'agent.dispatch')!;
    expect(node.traits).toMatchObject({ needs: ['model', 'network', 'files', 'person'], exportable: false });
    const c = await setup();
    try {
      const id = await draftOf(c.app, def(c, [{ key: 'builder', writes: ['src/**'] }]));
      const first = await publishApproved(c.app, id);
      expect(first.manifest.profiles).toEqual(expect.arrayContaining([`persona:${c.ids.lead}`, `persona:${c.ids.builder}`, `persona:${c.ids.sage}`]));
      expect(first.manifest.paths).toEqual(expect.arrayContaining(['src/**']));

      await saveDefinition(c.app, id, def(c, [{ key: 'builder', writes: ['src/**'] }, { key: 'tester', writes: ['tests/**'] }]));
      const wider = await publish(c.app, id);
      expect(wider.body.approval).toBe('required');
      expect(wider.body.diff.widened).toContain('profiles');
    } finally { await c.app.services.databases.close(); }
  }, 120_000);

  it('marking a member "uses its own limits" is a widening the person approves, said in words before publishing', async () => {
    const c = await setup();
    try {
      const id = await draftOf(c.app, def(c, [{ key: 'builder' }]));
      await publishApproved(c.app, id);
      const marked = def(c, [{ key: 'builder', ownLimits: true }]);
      await saveDefinition(c.app, id, marked);
      const draft = (await c.app.json<WorkflowResponse>(`/api/workflows/${id}`)).body;
      expect(draft.issues.map((i) => i.message)).toContain('Planner cannot write files; Builder can, so Planner can have that done through Builder. You approve this exception when you publish, and each time Builder does it you are asked.');
      const p = await publish(c.app, id);
      expect(p.body.approval).toBe('required');
      expect(p.body.manifest.profiles).toContain(`persona-own-limits:${c.ids.builder}`);
      const plain = (await c.app.json<WorkflowResponse>(`/api/workflows/${id}`)).body;
      expect(plain.workflow.publishedVersionId).not.toBe(p.body.version.id);
    } finally { await c.app.services.databases.close(); }
  }, 120_000);
});
