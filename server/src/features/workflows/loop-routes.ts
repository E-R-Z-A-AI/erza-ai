import { Hono } from 'hono';
import { z } from 'zod';
import type { WorkflowResponse } from '../../../../contracts/workflows.ts';
import { HttpError, readBody } from '../../shared/http.ts';
import { LocalIdentity, type Scope } from '../access/index.ts';
import type { WorkflowStore } from './store.ts';
import { loopDefinition, reviewDefinition } from './templates/loop.ts';

export interface LoopRouteDeps {
  scope: Scope;
  store: WorkflowStore;
  personas: { get(id: string): { id: string } | undefined };
  projectExists: (id: string) => boolean;
  specsFolder: string;
  specsExclude: string[];
  nameChars: number;
}

// Makes the two drafts of "Project review loop": the item workflow, then the loop that runs it once per spec.
export function workflowLoopRoutes({ scope, store, personas, projectExists, specsFolder, specsExclude, nameChars }: LoopRouteDeps): Hono {
  const app = new Hono();
  const id = z.string().min(1);
  const body = z.strictObject({ name: z.string().trim().min(1).max(nameChars), projectId: id, reviewerId: id, plannerId: id, qaId: id });

  app.post('/api/workflows/from-loop', async (c) => {
    const parsed = body.safeParse(await readBody(c));
    if (!parsed.success) throw new HttpError(parsed.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; '));
    const { name, projectId, reviewerId, plannerId, qaId } = parsed.data;
    if (!projectExists(projectId)) throw new HttpError('projectId: no such project.', 404);
    for (const [field, pid] of [['reviewerId', reviewerId], ['plannerId', plannerId], ['qaId', qaId]] as const) if (!personas.get(pid)) throw new HttpError(`${field}: no persona ${pid}.`, 404);
    const personasOf = { reviewer: reviewerId, planner: plannerId, qa: qaId };
    const a = new LocalIdentity().resolve(c);
    const by = a ? `${a.kind}:${a.id}` : 'unknown';
    const item = await store.createFrom(`${name}: review one spec`.slice(0, nameChars), scope, by, reviewDefinition({ personas: personasOf, specsFolder }));
    const loop = await store.createFrom(name, scope, by, loopDefinition({ personas: personasOf, projectId, specsFolder, specsExclude, reviewWorkflowId: item.workflow.id }));
    return c.json({ ...loop, issues: store.validate(loop.draft.definition), item: item.workflow.id } satisfies WorkflowResponse & { item: string }, 201);
  });

  return app;
}
