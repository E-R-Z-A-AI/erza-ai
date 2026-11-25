export type GraphMapKind = 'user' | 'project' | 'library' | 'service' | 'env' | 'spec' | 'decision' | 'task' | 'memory' | 'remembered';

export interface GraphMapNode {
  id: string;
  kind: GraphMapKind;
  label: string;
  projectId: string | null;
  // Projects only.
  projectKind?: 'software' | 'general';
  openCount?: number;
  lastWorked?: string | null;
  // Shared nodes only: how many projects use it.
  usedBy?: number;
}

// uncertain: a model made this link; show it as a guess, never as a fact.
export interface GraphMapEdge { src: string; dst: string; kind: string; source: 'code' | 'model' | 'person'; uncertain: boolean }

// One project on the overview: a folder with the projects registered inside it folded in as parts, and its clones as copies.
export interface GraphMapCard {
  id: string;
  projectId: string;
  name: string;
  kind: 'software' | 'general';
  missing: boolean;
  path: string;
  openCount: number;
  lastWorked: string | null;
  stack: string[];
  parts: { id: string; name: string; copies: number }[];
  copies: { id: string; name: string }[];
}
export interface GraphMapGroup { family: string; cards: GraphMapCard[] }
// Two independent cards that share a service or several settings names; never a parent and its part, never a copy.
export interface GraphMapLink { a: string; b: string; via: { kind: 'service' | 'env'; label: string }[] }
export interface GraphMapShared { label: string; cards: string[] }
export interface GraphMapOverview {
  enabled: boolean;
  groups: GraphMapGroup[];
  links: GraphMapLink[];
  libraries: GraphMapShared[];
  counts: { registered: number; projects: number; copies: number; parts: number };
  extractedAt: string | null;
  truncated: { projects: boolean; shared: boolean };
}

// The visible projects with something whose name holds the search, opened or not.
export interface GraphMapFindResponse { projectIds: string[] }

export interface GraphMapResponse {
  enabled: boolean;
  nodes: GraphMapNode[];
  edges: GraphMapEdge[];
  extractedAt: string | null;
  truncated: { projects: boolean; shared: boolean; detail: boolean };
}
