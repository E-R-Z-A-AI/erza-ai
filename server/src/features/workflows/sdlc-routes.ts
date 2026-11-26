import { Hono } from 'hono';
import { z } from 'zod';
import type { WorkflowResponse } from '../../../../contracts/workflows.ts';
import { HttpError, readBody } from '../../shared/http.ts';
import { LocalIdentity, type Scope } from '../access/index.ts';
import type { WorkflowStore } from './store.ts';
import { sdlcItemDefinition, sdlcLoopDefinition } from './templates/sdlc.ts';

export interface SdlcRouteDeps {
  scope: Scope;
  store: WorkflowStore;
  personas: { get(id: string): { id: string } | undefined };
  projectExists: (id: string) => boolean;
  parallel: number;
  nameChars: number;
  notesChars: number;
}

// Makes the two drafts of "AI SDLC": the item workflow for one card, then the loop that runs it for each ready card.
export function workflowSdlcRoutes({ scope, store, personas, projectExists, parallel, nameChars, notesChars }: SdlcRouteDeps): Hono {
  const app = new Hono();
  const id = z.string().min(1);
  const body = z.strictObject({
    name: z.string().trim().min(1).max(nameChars), projectId: id, builderId: id, reviewerId: id,
    kit: z.boolean().optional(), notes: z.string().max(notesChars).optional(),
  });

  app.post('/api/workflows/from-sdlc', async (c) => {
    const parsed = body.safeParse(await readBody(c));
    if (!parsed.success) throw new HttpError(parsed.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; '));
    const { name, projectId, builderId, reviewerId, kit, notes } = parsed.data;
    if (!projectExists(projectId)) throw new HttpError('projectId: no such project.', 404);
    for (const [field, pid] of [['builderId', builderId], ['reviewerId', reviewerId]] as const) if (!personas.get(pid)) throw new HttpError(`${field}: no persona ${pid}.`, 404);
    const a = new LocalIdentity().resolve(c);
    const by = a ? `${a.kind}:${a.id}` : 'unknown';
    const item = await store.createFrom(`${name}: one card`.slice(0, nameChars), scope, by, sdlcItemDefinition({ personas: { builder: builderId, reviewer: reviewerId }, projectId, kit: kit === true, notes }));
    const loop = await store.createFrom(name, scope, by, sdlcLoopDefinition({ projectId, itemWorkflowId: item.workflow.id, parallel }));
    return c.json({ ...loop, issues: store.validate(loop.draft.definition), item: item.workflow.id } satisfies WorkflowResponse & { item: string }, 201);
  });

  return app;
}
