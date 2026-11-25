import type { Knowledge } from '../../../../../contracts/workflow-agent.ts';
import type { FlowBindings, KnowledgeDocument } from './flow-port.ts';

export const VECTOR_UNAVAILABLE = 'Vector stores are not available yet; use the project index or documents.';
const SOURCE_OF = { project: 'knowledge-index', documents: 'documents' } as const;

export const documentId = (projectId: string, path: string) => `${projectId}:${path}`;

// runProjectId: the run's project; a run with none reaches no project's data, never every project.
export async function searchOne(k: Knowledge, q: string, limit: number, flow: FlowBindings, runProjectId: string | null = null) {
  if (k.kind === 'vector') throw new Error(VECTOR_UNAVAILABLE);
  if (k.kind === 'project') return flow.knowledge(q, limit, [SOURCE_OF.project], k.projectId ? [k.projectId] : runProjectId ? [runProjectId] : []);
  if (!k.ids?.length) return flow.knowledge(q, limit, [SOURCE_OF.documents], runProjectId ? [runProjectId] : []);
  const wanted = new Set(k.ids);
  const projects = [...new Set(k.ids.map((id) => id.slice(0, id.indexOf(':'))))];
  const hits = await flow.knowledge(q, limit * 4, [SOURCE_OF.documents], projects);
  return hits.filter((h) => h.projectId && wanted.has(documentId(h.projectId, h.ref))).slice(0, limit);
}


const projectOf = (id: string) => id.slice(0, id.indexOf(':'));
const pathOf = (id: string) => id.slice(id.indexOf(':') + 1);

// The same reach as searchOne: a document is read only from the sources the step was given, and a listed document only by its own id.
export async function readOne(k: Knowledge, file: string, projectId: string | undefined, flow: FlowBindings): Promise<KnowledgeDocument[]> {
  if (k.kind === 'vector') throw new Error(VECTOR_UNAVAILABLE);
  if (k.kind === 'project') {
    if (k.projectId && projectId && projectId !== k.projectId) return [];
    return flow.read(file, [SOURCE_OF.project], k.projectId ? [k.projectId] : projectId ? [projectId] : []);
  }
  if (!k.ids?.length) return flow.read(file, [SOURCE_OF.documents], projectId ? [projectId] : []);
  const allowed = k.ids.filter((id) => pathOf(id) === file && (!projectId || projectOf(id) === projectId));
  return allowed.length ? flow.read(file, [SOURCE_OF.documents], allowed.map(projectOf)) : [];
}

// The hits for a question across the sources a step names (ids of sources, or knowledge slots); with none named, the run's project. A run with no project reads no project's data.
export async function searchIn(f: FlowBindings, runProjectId: string | null, sources: (string | Knowledge)[] | undefined, q: string, limit: number) {
  if (sources?.some((s) => typeof s === 'string')) return f.knowledge(q, limit, sources as string[], runProjectId ? [runProjectId] : []);
  const slots = (sources as Knowledge[] | undefined) ?? (runProjectId ? [{ kind: 'project' as const }] : null);
  if (!slots) return f.knowledge(q, limit, undefined, []);
  const inRun = (k: Knowledge): Knowledge => (k.kind === 'project' && !k.projectId && runProjectId ? { kind: 'project', projectId: runProjectId } : k);
  const found = await Promise.all(slots.map((k) => searchOne(inRun(k), q, limit, f, runProjectId)));
  return found.flat().sort((a, b) => b.score - a.score).slice(0, limit);
}
