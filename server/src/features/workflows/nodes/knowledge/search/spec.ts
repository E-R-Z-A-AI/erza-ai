import { z } from 'zod';
import { KnowledgeSchema } from '../../../../../../../contracts/workflow-agent.ts';
import { defineSpec, hitLimit, stateKey, through, words } from '../../shared.ts';

export const spec = defineSpec({
  type: 'knowledge.search', category: 'data',
  config: z.strictObject({ query: words, output: stateKey, limit: hitLimit, sources: z.union([z.array(KnowledgeSchema).max(20), z.array(z.string().min(1).max(64)).max(10)]).optional() }),
  ports: () => through, writes: (c) => [c.output],
  help: { summary: 'Searches ERZA\'s knowledge (the project index, documents, past sessions, the graph) and keeps the hits in a state key. Choose where to look with sources (a project, or chosen documents); without it the search stays in the run\'s project when it has one, A run with no project reads no project data, only what is shared across projects; to read another project, name it.', example: 'Search for state.topic and keep the top 5 hits in state.hits.' },
});
