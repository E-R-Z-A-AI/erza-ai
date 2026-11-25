// The Agent Harness Kit's vocabulary: a decision maps to the kit's decisions/ records, a lesson to its learn/ records.
export const MEMORY_KINDS = ['decision', 'lesson', 'preference', 'fact'] as const;
export type MemoryKind = (typeof MEMORY_KINDS)[number];
// projectId null: told to sessions in every project. why and alternative: a decision's reason and the option not taken.
// What a memory was found from. Entries made before this was kept have none.
export interface MemoryBasis { by: 'rule' | 'model' | 'import'; because: string; quote?: string; from?: 'person' | 'reply'; sessionTitle?: string; sessionProjectId?: string; seen?: number }
export interface MemoryUse { count: number; last: string }
export interface MemoryEntry extends MemoryProvenance { id: string; kind: MemoryKind; text: string; why?: string; alternative?: string; projectId: string | null; createdAt: string; basis?: MemoryBasis }
export const MEMORY_SOURCE_KINDS = ['session', 'file', 'person', 'model'] as const;
// stated: the person's own words; evidence: read from files or records; model-written: a model's wording.
export const MEMORY_TRUST = ['stated', 'evidence', 'model-written'] as const;
export type MemoryStatus = 'current' | 'superseded' | 'quarantined';
// A typed edge from an entry, graph-ready like CardLink.
export interface MemoryLink { kind: 'about-project' | 'about-file' | 'derived-from'; target: string }
// validUntil null: still current. Content is never edited: a change writes a new entry that supersedes this one.
export interface MemoryProvenance {
  source: { kind: (typeof MEMORY_SOURCE_KINDS)[number]; ref: string }; sourceEventId?: string; trust: (typeof MEMORY_TRUST)[number];
  validFrom: string; validUntil: string | null; recordedAt: string; supersedes: string[]; status: MemoryStatus; links: MemoryLink[]; quarantine?: string;
}
// cloudProposals: a chat model on another machine may read finished turns to propose memories (off until turned on).
export interface MemorySettings { paused: boolean; excludedProjects: string[]; cloudProposals: boolean }
// A candidate ERZA found in a finished session; nothing reaches a session until the person accepts it.
export type TurnEnded = 'failed' | 'limited' | 'command-failed';
export interface MemoryProposal { id: string; kind: MemoryKind; text: string; why?: string; alternative?: string; projectId: string | null; sessionId: string; sessionTitle: string;
  // import: read from a chat-history export; importedFrom names whose. rejectedBefore: turned down once, offered again after
  // coming up in this many other sessions since.
  // hiddenRemoved: hidden characters taken out of the proposal before it was offered. steering: why the person's own words
  // read like an instruction to an agent; such text from anywhere else is never offered.
  // quote: the words a model's proposal came from, and whose they are; a preference is only ever the person's.
  // turnEnded: the turn it came from went wrong, and how.
  turnEnded?: TurnEnded;
  because?: string; seen?: number; sessionProjectId?: string;
  supersedes?: string[]; replaces?: { text: string; reason: string }; source: 'model' | 'rule' | 'import'; importedFrom?: ImportSource; confidence: number; createdAt: string; rejectedBefore?: number; hiddenRemoved?: number; steering?: string; quote?: string; from?: 'person' | 'reply';
  // The persona the session ran as, when it is set to learn and the words are the person's own; it may then be kept as that persona's note.
  personaId?: string; personaName?: string }
export type ImportSource = 'chatgpt' | 'claude';
export interface MemoryImportReader { by: 'model' | 'rules'; model: string | null; cloud: boolean }
export interface MemoryImportPreview { source: ImportSource; conversations: number; from: string | null; to: string | null; reader: MemoryImportReader; room: number; reading: number }
export interface MemoryImportStatus {
  state: 'idle' | 'running' | 'done' | 'cancelled' | 'failed'; source: ImportSource | null; total: number; read: number; found: number; error: string | null; reader: MemoryImportReader | null;
}
// proposing: sessions whose candidates are still being looked for. rejected: turned-down proposals held back from being offered again.
export interface MemoryResponse extends MemorySettings {
  dir: string; identityPath: string; identity: string; entries: MemoryEntry[]; history: MemoryEntry[]; proposed: MemoryProposal[]; rejected: number; proposing: string[]; proposals: boolean;
  // How many sessions were told each entry, and when last.
  usage: Record<string, MemoryUse>;
  // The chat model's host when it is not on this machine; null when local or none.
  chatCloud: string | null;
  budget: { identityChars: number; contextChars: number; entryChars: number };
}
