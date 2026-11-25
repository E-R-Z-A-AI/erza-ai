import type { Scope } from '../../access/index.ts';
import type { RunId, RunItemFacts } from './port.ts';

export interface FlowLimits { foreachMax: number; searchLimit: number; ragTopK: number; ragMinScore: number; ragSnippetChars: number; ragQueryChars: number; ragContextTurns: number; ragNotFound: string; ragPrompt: string }
export interface KnowledgeHit { sourceId: string; ref: string; projectId: string | null; title: string; snippet: string; score: number }
export interface KnowledgeDocument { sourceId: string; ref: string; projectId: string; title: string; text: string }
export interface MemoryHit { id: string; kind: string; text: string; why?: string; projectId: string | null }
export interface MemoryOffer { runId: RunId; text: string; kind: string; why?: string }
export type OfferResult = 'proposed' | 'known' | 'turned-down' | 'paused';
// from: 'node' when a flow step of the parent starts it, 'tool' when an agent's tool does; only 'node' passes attendance down.
export interface ChildRequest { key?: string; workflowId: string; input: Record<string, unknown>; parent: { id: RunId; scope: Scope; runAs: string; projectId: string | null; nodeId?: string }; from: 'node' | 'tool'; item?: RunItemFacts }

// What the knowledge, memory, notify, wait and sub-workflow steps reach ERZA through; absent where the host has none of it.
export interface FlowBindings {
  limits: FlowLimits;
  // The knowledge ships inside a client bundle, so it is the client's own and not the person's.
  bundled?: true;
  knowledge(query: string, limit: number, sources: string[] | undefined, projects?: string[]): Promise<KnowledgeHit[]>;
  read(ref: string, sources: string[] | undefined, projects?: string[]): Promise<KnowledgeDocument[]>;
  memorySearch(query: string, limit: number, projectId: string | null): Promise<MemoryHit[]>;
  memoryOffer(offer: MemoryOffer): Promise<OfferResult>;
  // Posts to the notification address, or leaves a note in the Inbox when none is set.
  notify?(note: { title: string; message: string; projectId?: string | null }): Promise<void>;
  // Starts the child under the parent's scope and run-as, linked to the parent; refuses past the depth limit.
  startChild(request: ChildRequest): Promise<RunId>;
}
