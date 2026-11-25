import type { ImpactFile } from './agent-tools.ts';
import type { ArtifactOrigin } from './artifacts.ts';
import type { Handoff } from './report.ts';

export interface KnowledgeFile { path: string; lines: number; reachable: boolean }
export interface Skill { name: string; description: string; location: string }
// A scope as the kit's generated index states it; edges are project references between scopes (from depends on to).
// context: the first context file; contextFiles: all of them. entryFiles: repo-relative files the kit names as the place to start.
export interface KnowledgeScope { id: string; kind: string; parent: string | null; paths: string[]; context: string | null; contextFiles: string[]; entryFiles: string[]; verification: string[]; dependsOn: string[] }
export interface KnowledgeIndex { files: KnowledgeFile[]; error: string | null; scopes: KnowledgeScope[]; edges: { from: string; to: string }[] }
// entry: the document an agent reads first (AGENTS.md since kit 2.0, .agents/ROUTER.md before), with its path.
export interface KnowledgeEntry { path: string; text: string }
export interface KnowledgeResponse { entry: KnowledgeEntry | null; index: KnowledgeIndex; handoff: Handoff[] | null; skills: Skill[]; unreachable: string[] }
// redacted: how many values that looked like credentials were hidden from the text.
export interface FileResponse { path: string; text: string; redacted?: number; truncated?: boolean }

// The project's .agents/ records as the kit writes them. A table row is keyed by the folder README's own column names;
// facts are the bold "**Name:** value" fields a decision states. Nothing here is a field the kit does not write.
export interface HarnessDoc { path: string; title: string; modified: string | null; headings: string[] }
// dependsOn: from the spec's Depends on line only. built: derived from the states of the tasks covering its criteria; null when no task reads it.
// drift: the spec changed after a task that read it was done (from git).
export interface HarnessSpec extends HarnessDoc {
  number: string; ownStatus: string | null; listed: Record<string, string> | null; indexed: Record<string, string> | null; tasks: string[]; decisions: string[];
  dependsOn: string[]; dependedBy: string[]; criteria: { id: string; text: string; tasks: string[] }[]; built: 'none' | 'partial' | 'done' | null;
  drift: { task: string; doneAt: string; specModified: string }[];
}
export interface HarnessDecision extends HarnessDoc { facts: Record<string, string>; standing: string | null; listed: Record<string, string> | null; specs: string[]; tasks: string[] }
export interface HarnessStream { id: string; path: string; fields: Record<string, string>; paths: string[]; body: string; stale: boolean | null }
export interface StreamCommit { sha: string; subject: string; at: string }
// finished: the evidence says the work is done, so closing is worth offering; line is the plain sentence, evidence its parts.
export interface StreamLook { id: string; finished: boolean; line: string; evidence: string[]; commits: number; latest: StreamCommit | null }
// uncommitted: the file is gone from the folder but git has not recorded the deletion yet.
export interface ClosedStream { id: string; subject: string; at: string; sha: string | null; uncommitted: boolean }
export interface StreamStates { looks: StreamLook[]; closed: ClosedStream[]; closedDays: number }
export interface StreamCloseResponse { id: string; removed: boolean; committed: false; message: string }
export interface HarnessLesson extends HarnessDoc { listed: Record<string, string> | null; summary: string }
export interface HarnessShelf { folder: string; docs: HarnessDoc[] }
// cycles: spec dependency cycles, each reported once.
export interface HarnessWorkspace { specs: HarnessSpec[]; decisions: HarnessDecision[]; handoffs: HarnessStream[]; lessons: HarnessLesson[]; shelves: HarnessShelf[]; truncated: string[]; cycles: string[][] }

// location: where the passage sits in its file, such as "page 3", "line 12", "sheet Budget" or "slide 4"; null when the format has none.
// marks: [start, end) offsets of the matched words in snippet. partial: the file holds fewer than half of the query's words, or only its meaning matched and not closely enough to be sure.
// copies: other files holding the same passage; previewable: the artifact preview can show this file.
// via: the hit was not found by the search itself but reached from another hit along an import or a link (graph strategy).
export interface KnowledgeHit { path: string; type: string; previewable: boolean; location: string | null; snippet: string; score: number; modifiedAt: string; origin: ArtifactOrigin; marks: [number, number][]; partial: boolean; byMeaning?: boolean; copies?: string[]; via?: { from: string; kind: 'imports' | 'link' } }
export interface KnowledgeSkip { path: string; reason: string }
// semantic: null when no embedding service is configured; vectors counts passages embedded by that service.
export interface KnowledgeSemanticState { service: string; vectors: number; passages: number; error: string | null }
export interface KnowledgeMediaState { ocr: number; transcribed: number; skipped: KnowledgeSkip[]; skippedTotal: number }
export interface KnowledgeIndexState { files: number; passages: number; indexedAt: string | null; durationMs: number | null; added: number; updated: number; removed: number; skipped: KnowledgeSkip[]; skippedTotal: number; truncated: boolean; semantic: KnowledgeSemanticState | null; media: KnowledgeMediaState }
// What shaped this answer beyond the question's own words: the English restatement a non-Latin question was also searched by, and the kit scopes that boosted hits (ids, best first).
export interface KnowledgeSteer { restated?: string; scopes?: string[] }
// routing: the ranked search alone; graph: its top hits widened along imports and links.
export const KNOWLEDGE_STRATEGIES = ['routing', 'graph'] as const;
export type KnowledgeStrategy = typeof KNOWLEDGE_STRATEGIES[number];
// chosen: null while the project follows the default.
export interface KnowledgeStrategyState { strategy: KnowledgeStrategy; chosen: KnowledgeStrategy | null; default: KnowledgeStrategy }
// fastPath: an exact match on a name, path, identifier or quoted phrase answered it; no meaning search, no widening.
// meaningPending: few or no hits while the project's passages are still being read by meaning (done of total), so trying again soon may find more.
export interface KnowledgeSearchResponse { query: string; hits: KnowledgeHit[]; total: number; index: KnowledgeIndexState; strategy: KnowledgeStrategy; fastPath: boolean; meaningPending: { done: number; total: number } | null; steer?: KnowledgeSteer }
// link: one file names the other; imports: code imports or uses the other; meaning: close mean passage vectors; entity: both hold a rare name, tag or date (heuristic).
export type KnowledgeEdgeKind = 'link' | 'imports' | 'meaning' | 'entity';
export interface KnowledgeMapNode { path: string; type: string; bytes: number; folder: string; degree: number }
export interface KnowledgeMapEdge { from: string; to: string; kind: KnowledgeEdgeKind; weight: number; via: string[] }
// unresolvedImports: project-local imports that named no indexed file.
export interface KnowledgeMapProgress { indexing: { done: number; total: number } | null }
export interface KnowledgeMapResponse { nodes: KnowledgeMapNode[]; edges: KnowledgeMapEdge[]; totalNodes: number; totalEdges: number; unresolvedImports: number; semantic: KnowledgeSemanticState | null; totalByKind: Record<KnowledgeEdgeKind, number>; overview: KnowledgeMapLevel }
// A folder shown as one block. own: only the files directly in path, its sub-folders being other parts; key is path, or path + '/*' when own.
// types: file type -> count; folders: sub-folders under it; inner: connections between its own files.
export interface KnowledgeMapPart { key: string; path: string; own: boolean; files: number; bytes: number; types: Record<string, number>; folders: number; inner: number }
// from and to are part keys or file paths of the level, or, in outside, an overview part key on the far end.
// Uses and mentions keep their direction; similar meaning and shared names are listed once per pair, from < to.
export interface KnowledgeMapLink { from: string; to: string; kind: KnowledgeEdgeKind; count: number; via: string[] }
// One folder's contents (path '.' is the whole project): its parts, the files directly in it, and the connections between them, counted.
export interface KnowledgeMapLevel { path: string; totalFiles: number; parts: KnowledgeMapPart[]; files: KnowledgeMapNode[]; directFiles: number; links: KnowledgeMapLink[]; outside: KnowledgeMapLink[] }
// further: second-level dependents, each with the direct dependent it is reached through.
export interface KnowledgeMapFocus { path: string; file: KnowledgeMapNode | null; neighbours: (KnowledgeMapEdge & { path: string })[]; totalNeighbours: number; impact: { direct: ImpactFile[]; further: (ImpactFile & { through: string })[]; truncated: boolean } }
export interface KnowledgeMapFind { query: string; matches: KnowledgeMapNode[]; total: number }
// The project's shape: files placed in space by their links, in groups found from the links. id is the file's path.
// usedBy: files that use or mention it; hub: its place among the most used (1 = most), 0 if not a hub; bridge: likewise by
// betweenness, how often it lies on the shortest way between other files. x, y, z: its place, the same for the same index.
export interface KnowledgeGraphNode { id: string; type: string; bytes: number; degree: number; usedBy: number; hub: number; bridge: number; community: string; part: string; x: number; y: number; z: number }
// a and b index nodes; for uses and mentions a uses or mentions b. weight: 0..1.
export interface KnowledgeGraphEdge { a: number; b: number; kind: KnowledgeEdgeKind; weight: number }
// spans: the overview parts its files sit in, the one holding most first. loose: files with no connection, or in groups too
// small to name. placed: its files are in nodes (always within the node cap; above it, once opened). x, y, z, radius: its sphere.
export interface KnowledgeGraphCommunity {
  id: string; name: string; files: number; spans: string[]; folders: string[]; terms: string[]; hubs: string[]; bridges: string[];
  loose: boolean; placed: boolean; x: number; y: number; z: number; radius: number;
}
// Links between two groups, counted by kind; a and b index communities.
export interface KnowledgeGraphTube { a: number; b: number; counts: Partial<Record<KnowledgeEdgeKind, number>> }
export interface KnowledgeGraphPart { key: string; label: string; files: number }
// version changes whenever what is drawn does. capped: more files than the node cap, so only groups are placed until one is opened.
export interface KnowledgeGraphResponse {
  version: string; capped: boolean; nodes: KnowledgeGraphNode[]; edges: KnowledgeGraphEdge[]; communities: KnowledgeGraphCommunity[]; tubes: KnowledgeGraphTube[];
  parts: KnowledgeGraphPart[]; hubs: string[]; bridges: string[]; method: { communities: string; hubs: string; bridges: string; layout: string };
  totalFiles: number; totalEdges: number; hiddenEdges: number; semantic: KnowledgeSemanticState | null; totalByKind: Record<KnowledgeEdgeKind, number>;
}
// The shortest connection between two files, as steps; forward: the step's file is used or mentioned by the one before it.
export interface KnowledgePathStep { path: string; kind: KnowledgeEdgeKind; forward: boolean }
export interface KnowledgePathResponse { from: string; to: string; found: boolean; steps: KnowledgePathStep[] }
// One route and source of a check run: how many checks it answered, and how fast. No question or answer text.
export interface EvalReportRow { route: string; sourceId: string; checks: number; found: number; missed: number; inconclusive: number; correctness: number | null; medianLatencyMs: number; medianTokens: number | null }
// What a run would cost before it starts: only the embedding model is asked, once per check a meaning-search store gets.
export interface EvalEstimate { checks: number; modelCalls: number; tokens: number; usd: number; usdPerMillion: number; budgetUsd: number; withinBudget: boolean }
export interface EvalRun { runId: string; at: string; checks: number; estimateUsd: number; report: EvalReportRow[] }
export interface EvalOverview { estimate: EvalEstimate; running: boolean; runs: EvalRun[]; keptDays: number }
