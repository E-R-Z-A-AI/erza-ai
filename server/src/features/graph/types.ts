export const NODE_KINDS = ['user', 'project', 'library', 'service', 'env', 'spec', 'decision', 'task', 'file', 'session', 'memory'] as const;
export type NodeKind = typeof NODE_KINDS[number];
export const EDGE_KINDS = ['owns', 'uses_lib', 'uses_service', 'needs_env', 'imports', 'links', 'decides', 'implements', 'touched', 'in_project',
  'about_file', 'derived_from', 'supersedes', 'meaning', 'same_as', 'concerns', 'mentions_person', 'similar_to', 'related_to'] as const;
export type EdgeKind = typeof EDGE_KINDS[number];
// Pointers and short labels only: an agent walks the graph, then opens the one file it needs.
export interface GraphNode { id: string; kind: NodeKind; label: string; projectId: string | null; attrs: Record<string, unknown> }
// How the edge was made, and how sure: a model edge is never presented as a fact.
export interface GraphEdge { src: string; dst: string; kind: EdgeKind; source: 'code' | 'model' | 'person'; conf: number }
// Links a model guessed between two projects; never walked as a path or treated as fact.
export const MODEL_LINK_KINDS = ['similar_to', 'related_to'] as const satisfies readonly EdgeKind[];
export type ModelLinkKind = typeof MODEL_LINK_KINDS[number];
export interface Subgraph { nodes: GraphNode[]; edges: GraphEdge[] }

export const USER_NODE = 'user:owner';
// The project id of the personal space's own memory nodes, so a project session's scope never reaches them.
export const PERSONAL_SPACE = 'personal-space';
export const projectNode = (projectId: string) => `project:${projectId}`;
