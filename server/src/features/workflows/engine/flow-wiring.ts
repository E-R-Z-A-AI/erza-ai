import type { Actor } from '../../access/index.ts';
import { byScore, SourceUnavailable, type KnowledgeSource } from '../../knowledge/index.ts';
import type { MemoryEntry } from '../../../../../contracts/api.ts';
import type { FlowBindings, FlowLimits, MemoryOffer, OfferResult } from './flow-port.ts';
import type { RunStore } from './run-store.ts';
import type { RunService } from './service.ts';

export interface FlowDeps {
  limits: FlowLimits;
  maxDepth: number;
  runs: RunStore;
  service: () => RunService;
  sources: () => KnowledgeSource[];
  memory: { search(query: string, limit: number, projectId: string): MemoryEntry[] };
  offer: (o: MemoryOffer) => OfferResult;
  notify?: (note: { title: string; message: string }) => Promise<void>;
}

// How deep a child of this parent would be: 1 under a top-level run. The chain is followed, so the limit holds however the loop is built.
async function depthOf(runs: RunStore, parentId: string, max: number): Promise<number> {
  let depth = 1;
  for (let id = parentId; depth <= max; depth++) {
    const above = (await runs.get(id))?.parentRunId;
    if (!above) break;
    id = above;
  }
  return depth;
}

export function flowBindings(d: FlowDeps): FlowBindings {
  return {
    limits: d.limits,
    notify: d.notify,
    async knowledge(query, limit, only, projects) {
      const sources = d.sources().filter((s) => !only || only.includes(s.id));
      const found = await Promise.all(sources.map((s) => s.search(query, { projects: projects ?? null }, limit).catch((e: unknown) => { if (e instanceof SourceUnavailable) return []; throw e; })));
      return byScore(found.flat(), limit);
    },
    async read(ref, only, projects) {
      const sources = d.sources().filter((s) => s.read && (!only || only.includes(s.id)));
      return (await Promise.all(sources.map((s) => s.read!(ref, { projects: projects ?? null })))).flat();
    },
    async memorySearch(query, limit, projectId) {
      return d.memory.search(query, limit, projectId ?? '').map((e) => ({ id: e.id, kind: e.kind, text: e.text, ...(e.why ? { why: e.why } : {}), projectId: e.projectId }));
    },
    async memoryOffer(o) { return d.offer(o); },
    async startChild({ workflowId, input, parent, key, from, item }) {
      const depth = await depthOf(d.runs, parent.id, d.maxDepth);
      if (depth > d.maxDepth) throw new Error(`Workflows call workflows at most ${d.maxDepth} deep (ACC_WORKFLOW_SUBWORKFLOW_DEPTH); this call would be ${depth} deep.`);
      const actor: Actor = { id: parent.runAs, kind: 'person', instance: 'local' };
      return d.service().start({ workflowId, input, scope: parent.scope, actor, ...(parent.projectId ? { projectId: parent.projectId } : {}), parentRunId: parent.id, ...(parent.nodeId ? { parentNodeId: parent.nodeId } : {}), ...(key ? { idempotencyKey: key } : {}), trigger: { kind: 'event', id: `subworkflow:${parent.id}` }, from, ...(item ? { item } : {}) });
    },
  };
}
