import type { ExternalWorkflow } from './schema.ts';

export const AI_CONNECTIONS = ['ai_languageModel', 'ai_tool', 'ai_memory', 'ai_outputParser', 'ai_embedding', 'ai_vectorStore', 'ai_document', 'ai_retriever', 'ai_textSplitter'] as const;
export type AiConnection = (typeof AI_CONNECTIONS)[number];

export interface MainLink { from: string; output: number; to: string }

export interface SourceGraph {
  main: MainLink[];
  // parent name -> connection kind -> sub-step names, in file order.
  sub: Map<string, Map<AiConnection, string[]>>;
  // Sub-steps wired into a parent; they are slots of it, never steps of their own.
  subSteps: Set<string>;
  // Links of a kind this import does not know, per step name: they are dropped and the step says so.
  unknown: Map<string, string[]>;
}

const isAi = (t: string): t is AiConnection => (AI_CONNECTIONS as readonly string[]).includes(t);

export function graphOf(source: ExternalWorkflow): SourceGraph {
  const known = new Set(source.nodes.map((n) => n.name));
  const g: SourceGraph = { main: [], sub: new Map(), subSteps: new Set(), unknown: new Map() };
  for (const [from, byType] of Object.entries(source.connections)) {
    if (!known.has(from)) continue;
    for (const [type, outputs] of Object.entries(byType)) {
      outputs.forEach((links, output) => {
        for (const link of links ?? []) {
          if (!known.has(link.node)) continue;
          if (type === 'main') g.main.push({ from, output, to: link.node });
          else if (isAi(type)) {
            const kinds = g.sub.get(link.node) ?? new Map<AiConnection, string[]>();
            kinds.set(type, [...(kinds.get(type) ?? []), from]);
            g.sub.set(link.node, kinds);
            g.subSteps.add(from);
          } else g.unknown.set(from, [...new Set([...(g.unknown.get(from) ?? []), type])]);
        }
      });
    }
  }
  return g;
}
