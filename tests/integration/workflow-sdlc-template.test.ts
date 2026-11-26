import { describe, expect, it } from 'vitest';
import type { Persona } from '../../contracts/api.ts';
import type { WorkflowDefinition, WorkflowResponse, WorkflowTemplatesResponse } from '../../contracts/workflows.ts';
import { makeApp } from '../support/app.ts';
import { tempDir } from '../support/fixture.ts';
import { scriptedProvider } from '../support/providers.ts';
import { publishApproved } from '../support/workflow-manifest.ts';

const agent = scriptedProvider('agent', async (ctx) => { ctx.emit({ kind: 'result', ok: true, subtype: 'success' }); });

describe('the AI SDLC template through its route', () => {
  it('is in the gallery, makes two linked drafts in the chosen project that both publish, and refuses what it cannot make', async () => {
    const app = makeApp({}, [agent]);
    try {
      const projectId = app.registry.add(tempDir('sdlc-project')).id;
      const persona = async (name: string) => (await app.json<{ persona: Persona }>('/api/personas', { method: 'POST', body: { name, instructions: 'Do it.', profileId: 'agent' } })).body.persona.id;
      const builderId = await persona('Builder');
      const reviewerId = await persona('Reviewer');

      const gallery = (await app.json<WorkflowTemplatesResponse>('/api/workflow-templates')).body.templates;
      expect(gallery.find((t) => t.id === 'ai-sdlc')).toMatchObject({ sdlc: true, category: 'software-delivery' });

      const made = await app.json<WorkflowResponse & { item: string }>('/api/workflows/from-sdlc', { method: 'POST', body: { name: 'Build cards', projectId, builderId, reviewerId, kit: true, notes: 'run the tests twice' } });
      expect(made.status).toBe(201);
      expect(made.body.issues.filter((i) => i.level === 'error')).toEqual([]);
      const loop = made.body.draft.definition as WorkflowDefinition;
      expect(loop.settings).toMatchObject({ projectId, singleRun: true });
      expect(loop.nodes.find((n) => n.type === 'flow.map')?.config).toMatchObject({ workflowId: made.body.item });
      const item = (await app.json<WorkflowResponse>(`/api/workflows/${made.body.item}`)).body.draft.definition as WorkflowDefinition;
      expect(item.settings).toMatchObject({ projectId });
      expect(JSON.stringify(item)).toContain('run the tests twice');
      for (const id of [made.body.item, made.body.workflow.id]) { const p = await publishApproved(app, id); expect(p.version, JSON.stringify(p)).toBeTruthy(); }

      const refused = async (body: Record<string, unknown>) => (await app.json('/api/workflows/from-sdlc', { method: 'POST', body: { name: 'X', projectId, builderId, reviewerId, ...body } })).status;
      expect(await refused({ projectId: 'nope' })).toBe(404);
      expect(await refused({ reviewerId: 'nope' })).toBe(404);
      expect(await refused({ extra: true })).toBe(400);
      expect(await refused({ notes: 'x'.repeat(app.config.workflowSdlcNotesChars + 1) })).toBe(400);
    } finally {
      await (app as { close?: () => Promise<void> }).close?.();
    }
  });
});
