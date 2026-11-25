import type { KnowledgeMapEdge, KnowledgeSearchResponse, KnowledgeSemanticState } from './knowledge.ts';
import type { ProjectCardSummary, ProjectKind } from './projects.ts';

// What ERZA's built-in MCP server asks the bridge for on a session's behalf. truncated: text was cut at the configured limit.
export interface AgentTranscriptSegment { startMs: number; endMs: number; speaker: string | null; text: string }
export interface AgentTranscribeResponse { path: string; service: string; text: string; segments: AgentTranscriptSegment[]; truncated: boolean }
export interface AgentOcrResponse { path: string; service: string; markdown: string; truncated: boolean }
export interface AgentMemoryResponse { identity: string; entries: { kind: string; text: string; createdAt: string }[]; withheld: 'paused' | 'excluded' | null }
// For a personal session only. excluded: projects left out because the person excluded them from memory.
export interface AgentProjectView { id: string; name: string; aliases: string[]; card: ProjectCardSummary | null; kind: ProjectKind; description: string; goals: string; openItems: string[]; openCount: number; lastWorked: string | null }
export interface AgentProjectsResponse { projects: AgentProjectView[]; excluded: number; paused: boolean }

// The "use my projects from any Claude Code session" switch. drifted: only part of it is there, or someone changed it.
export type UserHarnessState = 'on' | 'off' | 'drifted';
export type UserHarnessPart = 'present' | 'absent' | 'changed';
export interface UserHarnessStatus {
  state: UserHarnessState;
  server: UserHarnessPart;
  block: UserHarnessPart | 'unbalanced';
  serverName: string;
  claudeMdPath: string;
  cli: { found: boolean; path: string | null };
  note: string | null;
  // user: every Claude Code session gets the tools; projects: only the folders of non-code projects do (Claude Code's local scope).
  mode: 'user' | 'projects' | 'off';
  projects: { projectId: string; name: string; kind: ProjectKind; on: boolean }[];
}
export interface AgentConversationView { sessionId: string; title: string; projectName: string; status: string; updatedAt: string; outcome: string }
export interface AgentConversationsResponse { conversations: AgentConversationView[]; excluded: number; paused: boolean }
export interface AgentProjectSearchResponse extends KnowledgeSearchResponse { projectName: string }
export interface EverythingHit { projectId: string; projectName: string; path: string; location: string | null; snippet: string; score: number; byMeaning?: boolean }
// projects: how many passages each searched project contributed; failed: projects that could not be searched this time.
export interface EverythingResponse { query: string; hits: EverythingHit[]; projects: { id: string; name: string; hits: number }[]; failed: { id: string; name: string; error: string }[] }
export interface KnowledgeQueueState { running: string | null; waiting: string[] }
// One message of a past conversation: the person's request, or the agent's visible text or final result.
export const SESSION_SPEAKERS = ['person', 'agent'] as const;
export type SessionSpeaker = typeof SESSION_SPEAKERS[number];
// complete: the message holds every word and quoted phrase searched for. seq: the message's event, to land on it.
export interface SessionSearchHit { sessionId: string; title: string; projectId: string; projectName: string; seq: number; at: string; who: SessionSpeaker; snippet: string; marks: [number, number][]; complete: boolean }
// indexing: past conversations are still being read into the index; the hits cover the part done.
export interface SessionSearchResponse { query: string; hits: SessionSearchHit[]; total: number; indexing: { done: number; total: number } | null }
export interface SessionIndexState { conversations: number; messages: number; indexing: { done: number; total: number } | null }
export interface AgentSessionLine { seq: number; at: string; who: SessionSpeaker; text: string }
export interface AgentSessionPassage { sessionId: string; title: string; projectName: string; seq: number; at: string; who: SessionSpeaker; text: string; before: AgentSessionLine[]; after: AgentSessionLine[] }
export interface AgentSessionWindow { sessionId: string; title: string; projectName: string; createdAt: string; messages: number; lines: AgentSessionLine[] }
// Either passages (a query) or window (a conversation id); withheld: memory is paused or excluded, so nothing is shared.
export interface AgentSessionSearchResponse { withheld: 'paused' | 'excluded' | null; scope: 'project' | 'all'; passages: AgentSessionPassage[]; total: number; window: AgentSessionWindow | null; truncated: boolean }
export interface AgentRelatedResponse { path: string; found: boolean; neighbours: (KnowledgeMapEdge & { path: string })[]; semantic: KnowledgeSemanticState | null }
// depth 1 is direct. scopes: the kit scopes owning the file; null when the project has no generated kit index.
export interface ImpactFile { path: string; depth: number; kind: 'imports' | 'link' }
export interface AgentImpactResponse { path: string; found: boolean; dependents: ImpactFile[]; dependencies: ImpactFile[]; scopes: { id: string; kind: string; dependsOn: string[] }[] | null; truncated: boolean }
export interface AgentOutlineSymbol { name: string; kind: string; line: number }
export interface AgentOutlineResponse { path: string; found: boolean; bytes: number; lines: number | null; outlined: boolean; symbols: AgentOutlineSymbol[] }

// Tools that only read this computer's own index, memory and graph; transcribe and OCR may send a file to a model service.
export const ERZA_READ_ONLY_TOOLS: readonly string[] = ['knowledge_search', 'related_files', 'impact', 'file_outline', 'recall_memory', 'session_search', 'graph_overview', 'graph_find', 'graph_neighbours', 'graph_path'];
// Tools that read the file named by their path argument from the session's folder, and refuse one outside it.
export const ERZA_FILE_TOOLS: readonly string[] = ['transcribe_file', 'ocr_file'];
// The agent browser's tools (spec 44): from ERZA's own server they browse like WebFetch, under one grant for the session.
// The tool name of a question the browser itself puts to the person (a sensitive action), not one the agent called.
export const ERZA_BROWSER_ASK = 'ERZA browser';
// Browser tools that only look at the page: called again and again while a page loads, which is waiting, not a loop.
export const ERZA_BROWSER_LOOK_TOOLS: readonly string[] = ['browser_snapshot', 'browser_screenshot', 'browser_extract', 'browser_wait'];
export const ERZA_BROWSER_TOOLS: readonly string[] = ['browser_open', 'browser_navigate', 'browser_snapshot', 'browser_extract', 'browser_screenshot', 'browser_scroll', 'browser_wait', 'browser_tabs', 'browser_click', 'browser_type', 'browser_press', 'browser_select', 'browser_ask_person', 'browser_close', 'browser_sign_in', 'browser_upload'];
