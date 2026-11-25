import type { WorkflowDefinition, WorkflowNode } from '../../contracts/workflows.ts';
import type { RunState } from '../../server/src/features/workflows/engine/port.ts';
import { waitFor } from './app.ts';
import { boardWorld, type BoardWorld } from './board.ts';
import { draftOf, publishApproved, saveDefinition } from './workflow-manifest.ts';

const edge = (from: string, to: string) => ({ from, fromPort: 'next', to, toPort: 'in' });

// The nodes in a row between a manual start and an end, in the given project; every output key is kept.
export function projectFlow(projectId: string | undefined, nodes: WorkflowNode[]): WorkflowDefinition {
  const outputs = nodes.map((n) => (n.config as { output?: string }).output).filter((o): o is string => !!o);
  const ids = ['start', ...nodes.map((n) => n.id), 'end'];
  return {
    schemaVersion: 1, inputs: { type: 'object', properties: {} }, outputs: { type: 'object', properties: {} }, entry: 'start',
    state: Object.fromEntries(outputs.map((o) => [o, { schema: {}, reducer: 'last' as const }])),
    nodes: [{ id: 'start', type: 'trigger.manual', config: {} }, ...nodes, { id: 'end', type: 'flow.end', config: {} }],
    edges: ids.slice(1).map((to, i) => edge(ids[i], to)),
    ...(projectId ? { settings: { projectId } } : {}),
  };
}

export interface ProjectWorld extends BoardWorld {
  root: string;
  publish: (def: WorkflowDefinition, workflowId?: string) => Promise<string>;
  run: (workflowId: string) => Promise<RunState>;
  audit: () => { action: string; detail: string; projectId?: string }[];
}

export function projectWorld(env: Record<string, string> = {}, folder?: string): ProjectWorld {
  const w = boardWorld(env, undefined, folder);
  const root = w.app.registry.require(w.projectId).path;
  return {
    ...w, root,
    publish: async (def, workflowId) => {
      const id = workflowId ?? await draftOf(w.app, def, `Project ${Math.random().toString(36).slice(2, 8)}`);
      if (workflowId) await saveDefinition(w.app, id, def);
      const published = await publishApproved(w.app, id);
      if (!published.version) throw new Error(`Not published: ${JSON.stringify(published)}`);
      return id;
    },
    run: async (workflowId) => {
      const started = await w.app.json<{ runId: string }>(`/api/workflows/${workflowId}/runs`, { method: 'POST', body: { input: {} } });
      if (started.status !== 201) throw new Error(`Not started: ${started.status} ${JSON.stringify(started.body)}`);
      return waitFor(async () => {
        const run = (await w.app.json<{ run: RunState }>(`/api/workflow-runs/${started.body.runId}`)).body.run;
        return run.status === 'finished' || run.status === 'failed' ? run : null;
      }, 30_000);
    },
    audit: () => w.app.services.audit.snapshot({ area: 'workflows', limit: 1_000 }).rows,
  };
}
