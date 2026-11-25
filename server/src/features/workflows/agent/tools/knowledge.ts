import type { Knowledge } from '../../../../../../contracts/workflow-agent.ts';
import type { KnowledgeDocument } from '../../engine/flow-port.ts';
import type { AgentSettings, AgentStepRequest } from '../../engine/port.ts';
import { readOne, searchOne } from '../../engine/knowledge-scope.ts';
import { asResult, type AgentToolHandle, type ToolDeps } from './handle.ts';

const query = { type: 'object', properties: { query: { type: 'string', description: 'What to look for.' }, limit: { type: 'integer', minimum: 1, maximum: 50 } }, required: ['query'], additionalProperties: false };
const read = {
  type: 'object',
  properties: {
    path: { type: 'string', description: 'The path of a document, as a search hit gives it.' },
    projectId: { type: 'string', description: 'The project it is in, as the hit gives it; needed only when several projects hold that path.' },
    offset: { type: 'integer', minimum: 0, description: 'Where to start reading, in characters; use the nextOffset of the last read to go on.' },
  },
  required: ['path'], additionalProperties: false,
};
const base = { approval: 'inherit' as const, risky: () => false, gate: { kind: 'knowledge' as const } };
const asQuery = (args: unknown) => {
  const a = (args ?? {}) as { query?: unknown; limit?: unknown };
  if (typeof a.query !== 'string' || !a.query.trim()) throw new Error('query: what to look for.');
  return { query: a.query, limit: typeof a.limit === 'number' ? a.limit : undefined };
};

// Knowledge and memory are the person's own, so only a personal workflow's agent is offered them.
export function knowledgeTools(s: AgentSettings, req: AgentStepRequest, d: ToolDeps): AgentToolHandle[] {
  const sources = s.knowledge ?? [];
  if (!sources.length && !s.memory?.erza.read && s.memory?.erza.write !== 'offer') return [];
  if (req.scope.kind !== 'personal') throw new Error('Knowledge and memory belong to the person, so only a personal workflow\'s agent may use them.');
  const flow = d.flow;
  if (!flow) throw new Error('This host has no knowledge or memory access.');
  const out: AgentToolHandle[] = [];
  if (sources.length) {
    out.push({
      ...base, key: 'knowledge_search', grantKey: 'knowledge', source: 'Knowledge', name: 'search', description: 'Searches the knowledge sources this agent was given and returns the best hits with their source.', inputSchema: query,
      call: async (args) => {
        const { query: q, limit } = asQuery(args);
        const n = Math.min(limit ?? flow.limits.searchLimit, flow.limits.searchLimit * 4);
        const found = await Promise.all(sources.map((k) => searchOne(k, q, n, flow, req.projectId ?? null)));
        return asResult(found.flat().sort((a, b) => b.score - a.score).slice(0, n), d.outputChars);
      },
    });
  }
  if (sources.length && s.readDocuments !== false) {
    out.push({
      ...base, key: 'knowledge_read', grantKey: 'knowledge', source: 'Knowledge', name: 'read', inputSchema: read,
      description: 'Reads one whole document from the knowledge sources this agent was given, by the path a search hit shows. Long documents come in parts: read on with nextOffset.',
      call: async (args) => {
        const a = (args ?? {}) as { path?: unknown; projectId?: unknown; offset?: unknown };
        if (typeof a.path !== 'string' || !a.path.trim()) throw new Error('path: which document to read.');
        const projectId = req.projectId ?? undefined;
        const start = typeof a.offset === 'number' && a.offset > 0 ? Math.floor(a.offset) : 0;
        const found = new Map<string, KnowledgeDocument>();
        // The model may pick among the projects the step names; it never names one the step did not.
        const picked = typeof a.projectId === 'string' && a.projectId ? a.projectId : null;
        for (const k of sources) {
          if (picked && k.kind === 'project' && k.projectId && k.projectId !== picked) continue;
          for (const doc of await readOne(k, a.path.trim(), projectId, flow)) found.set(doc.projectId, found.get(doc.projectId) ?? doc);
        }
        if (!found.size) throw new Error(`There is no document "${a.path}" in this agent's knowledge sources. Search first and read a path the hits show.`);
        if (found.size > 1) throw new Error(`Several projects hold "${a.path}" (${[...found.keys()].join(', ')}); give the projectId.`);
        const doc = [...found.values()][0];
        const limit = d.readChars ?? d.outputChars;
        const end = Math.min(doc.text.length, start + limit);
        const more = end < doc.text.length;
        const body = `${doc.text.slice(start, end)}${more ? `\n[truncated at ${limit} chars; ${doc.text.length - end} more, read on with offset ${end}]` : ''}`;
        return asResult({ path: doc.ref, projectId: doc.projectId, totalChars: doc.text.length, offset: start, nextOffset: more ? end : null, text: body }, Number.MAX_SAFE_INTEGER);
      },
    });
  }
  if (s.memory?.erza.read) {
    out.push({
      ...base, key: 'memory_search', grantKey: 'memory-search', source: 'Memory', name: 'search', description: 'Finds what ERZA remembers about a topic: decisions, lessons, preferences and facts.', inputSchema: query,
      call: async (args) => { const { query: q, limit } = asQuery(args); return asResult(await flow.memorySearch(q, limit ?? flow.limits.searchLimit, req.projectId), d.outputChars); },
    });
  }
  if (s.memory?.erza.write === 'offer') {
    out.push({
      ...base, key: 'memory_offer', grantKey: 'memory-offer', source: 'Memory', name: 'offer',
      description: 'Suggests something worth remembering. It waits in the Inbox until the person accepts it; nothing is saved before that.',
      inputSchema: { type: 'object', properties: { text: { type: 'string' }, kind: { enum: ['decision', 'lesson', 'preference', 'fact'] }, why: { type: 'string' } }, required: ['text', 'kind'], additionalProperties: false },
      call: async (args) => {
        const a = (args ?? {}) as { text?: unknown; kind?: unknown; why?: unknown };
        if (typeof a.text !== 'string' || !a.text.trim() || typeof a.kind !== 'string') throw new Error('text and kind are required.');
        return asResult({ offered: await flow.memoryOffer({ runId: req.runId, text: a.text, kind: a.kind, ...(typeof a.why === 'string' ? { why: a.why } : {}) }) }, d.outputChars);
      },
    });
  }
  return out;
}
