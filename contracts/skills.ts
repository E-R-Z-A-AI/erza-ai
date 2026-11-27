import type { ScanFinding, SessionStage } from './sessions.ts';

export type SkillScope = 'user' | 'plugin' | 'project';
export interface SkillOrigin { pack: string; repo: string; commit: string; license: string; scripts: boolean }
export interface SkillSummary {
  id: string; name: string; description: string; scope: SkillScope; collection: string; path: string;
  compatibility: string | null; projectId: string | null;
  // The pack the skill came from; null for skills found in folders.
  origin?: SkillOrigin | null;
  // Other skills with the same name but different text, not counting this one.
  sameName: number;
  // Places holding the same text; shown once, here.
  alsoIn?: { scope: SkillScope; collection: string; path: string }[];
}
export interface Facet { value: string; count: number }
export interface SkillsResponse { skills: SkillSummary[]; total: number; offset: number; scopes: Facet[]; collections: Facet[]; scannedAt: string; errors: string[] }
export interface SkillFile { path: string; kind: 'script' | 'reference' | 'asset' | 'other'; bytes: number }
// tools: the allowed-tools a skill declares, sorted into built-in, MCP and unrecognised names.
export interface SkillDetail extends SkillSummary {
  body: string; truncated: boolean; license: string | null; allowedTools: string | null; metadata: Record<string, string>;
  files: SkillFile[]; filesTruncated: boolean; links?: SkillLinks;
  version?: string | null; tools?: { builtin: string[]; mcp: string[]; unknown: string[] } | null; disclosure?: SkillDisclosure;
  // Where the skill departs from the Agent Skills spec; never blocking.
  warnings?: string[];
}
export interface SkillResponse { skill: SkillDetail }
// configured: from ACC_SKILL_ROOTS, so it cannot be removed here.
export interface SkillSource { path: string; configured: boolean; exists: boolean }
export interface SkillSourcesResponse { sources: SkillSource[] }

// A skill proposed for one task, with why, so the choice can be checked rather than trusted.
export interface SkillChoice { id: string; name: string; score: number; reason: string }
// changedSinceEnabled: the skill's files differ from what they were when it was enabled for the project.
export interface SkillPin { pinned: boolean; pinnedAt: string | null; changedSinceEnabled: boolean }
// noneNeeded: nothing matched well enough; starting without a skill is the recommendation, not a failure.
// suggestions: skills from the wider library, not enabled for the project, that match the task.
// strategy: routing ranks skills by the task alone; graph adds the strongest skills the top picks link to;
// intent answers like routing at once, then a chat model rereads the task and reranks the candidates (see refine).
export const SKILL_STRATEGIES = ['routing', 'graph', 'intent'] as const;
export type SkillStrategy = (typeof SKILL_STRATEGIES)[number];
export interface SkillRecommendation { chosen: SkillChoice[]; noneNeeded: boolean; considered: number; stage: SessionStage | null; durationMs: number; suggestions?: SkillChoice[]; semantic?: SkillSemanticStatus; strategy?: SkillStrategy }
// model: the chat model that judged the task; fallback: why the words-only suggestions were kept instead.
// narrow: the picker pre-selects only these (ACC_SKILL_NARROW=auto, and the chat model and meaning search both answered).
// typed: the Decisions model judged the candidates, so model is its id.
// held: the cloud chat host the draft was not sent to, because the person has not turned refining while typing on.
export interface SkillIntentRefinement { chosen: SkillChoice[]; noneNeeded: boolean; model: string | null; fallback: string | null; reason: string | null; durationMs: number; narrow?: boolean; held?: string; typed?: boolean }
// One step of an ordered skill set. basis: what placed it — a member's own text, the kind of work, nothing (kept in place),
// or the person, who moved it from where ERZA proposed.
export interface SkillSetStep { id: string; name: string; stage: SessionStage | null; reason: string; basis: 'skill-text' | 'stage' | 'kept' | 'person' }
// same-step: two skills claim the same work; rules: one says never and the other says do about the same thing (may still agree).
// lines are quoted from each skill.
export interface SkillSetConflict { kind: 'same-step' | 'rules'; skills: [string, string]; note: string; lines: { skillId: string; text: string }[] }
// steps: ERZA's order for the skills sent; missing: ids not enabled for the project, left out.
export interface SkillSetPlan { steps: SkillSetStep[]; conflicts: SkillSetConflict[]; missing: string[] }
export interface SavedSkillSet { name: string; skills: string[]; savedAt: string }
// nameChars and maxSteps: the limits the server holds a saved set to.
export interface SkillSetsResponse { sets: SavedSkillSet[]; nameChars: number; maxSteps: number }
// How a session was told to run an ordered set; name is the saved set it came from, if any.
export interface SessionSkillSet { name: string | null; steps: SkillSetStep[] }
// Skills this one names in its own files, and skills whose files name it.
export interface SkillLinks { references: { id: string; name: string }[]; referencedBy: { id: string; name: string }[] }
// off: no embedding service; indexing: skill vectors still building, suggestions use words only; failed: retried later.
export interface SkillSemanticStatus { state: 'off' | 'indexing' | 'ready' | 'failed'; service: string | null; vectors: number; skills: number }
// What a skill would bring into a session, read from its files without running any of them.
export interface SkillDisclosure { scripts: { path: string; interpreter: string }[]; urls: string[]; secretPaths: string[]; checks: (ScanFinding & { path: string })[]; bytes: number; fingerprint: string }
// One merged skill proposed by the chat model from overlapping skills; body is the whole SKILL.md. Nothing is written until saved.
export interface SkillMergeDraft {
  id: string; name: string; description: string; body: string; rationale: string; kept: string[]; dropped: string[];
  sources: { id: string; name: string; path: string }[]; model: string; createdAt: string;
  // Born from a finished session; updates names the skill it improves (owned: already in the person's own folder, so saving edits it), before is that skill's text.
  sessionId?: string; updates?: { id: string; name: string; path: string; owned: boolean; before: string };
}
export interface SkillMergeDraftResponse { draft: SkillMergeDraft }
// reader: the chat model that would read the session, host set when it is on another machine; allowed: it may.
// again: dismissed before for the same request, offered once more after it came up in this many other sessions.
export interface SkillGrowState { suggest: boolean; again?: number; why?: string; reader: { model: string | null; host: string | null; allowed: boolean } }
// wentWrong: sessions still held that opened the skill and failed, stopped at a limit, or whose last command failed.
export interface SkillRepairState { wentWrong: number; reads: number; reader: SkillGrowState['reader'] }
export interface SkillMergeSaveResponse { skill: { id: string; name: string; path: string } }
