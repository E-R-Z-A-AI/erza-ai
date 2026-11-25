import type { ProjectListItem, Workspace } from './projects.ts';
import type { Attention } from './report.ts';
import type { SessionStatus, SessionSummary, UsageTotals } from './sessions.ts';
import type { Facet } from './skills.ts';

// agent: a session's file tool reported writing this file, and it has not changed since that call. during-session: changed
// while a session ran, with no record that the agent wrote it. recent: changed lately, outside every session. unknown: older.
export type ArtifactOriginKind = 'agent' | 'during-session' | 'recent' | 'unknown';
export interface ArtifactOrigin { kind: ArtifactOriginKind; session: { id: string; title: string } | null; tool: string | null }
export interface Artifact { path: string; bytes: number; modifiedAt: string; type: string; previewable: boolean; origin: ArtifactOrigin }
export interface ArtifactsResponse { artifacts: Artifact[]; total: number; scanned: number; truncated: boolean; types: Facet[] }

// What a turn did to a file, against the restore point taken before that turn; unknown when no point was taken.
export const OUTPUT_CHANGES = ['new', 'changed', 'deleted', 'same', 'unknown'] as const;
export type OutputChange = (typeof OUTPUT_CHANGES)[number];
// observed: changed while the turn ran, but no file tool reported writing it. edited: changed again after the turn wrote it.
// sensitive: a credential file; it exists or existed, and is never opened. artifact: null when it is gone or sensitive.
export interface OutputFile { path: string; change: OutputChange; artifact: Artifact | null; observed: boolean; edited: boolean; sensitive: boolean }
// asked: the person's words for the turn; seq: its first event, to open the conversation there.
export interface OutputTurn { sessionId: string; title: string; status: SessionStatus; turn: number; asked: string; seq: number | null; at: string; point: { id: string; at: string } | null; files: OutputFile[] }
// more: older turns with outputs not listed. yours: files no session's turn changed, newest first. restore: why nothing could be compared, if so.
export interface ArtifactOutputsResponse { turns: OutputTurn[]; more: number; yours: Artifact[]; yoursTotal: number; restore: string | null; scanned: number; truncated: boolean }
// One file against a restore point: a unified diff, redacted. reason: why there is no diff (binary, too large, no point).
export interface ArtifactChangeResponse { path: string; point: { id: string; at: string } | null; change: OutputChange; diff: string | null; truncated: boolean; redacted: number; reason: string | null;
  // shown: sent back to confirm putting this one file back as it was at the point; null when there is nothing to put back.
  shown: string | null }
// A short-lived address the browser can load in an <img> or a sandboxed frame, without the bridge token.
export interface PreviewTicketResponse { url: string; type: string }

// A comment on a passage of a project file. The passage is found again by its quote and the text around it, not by line,
// since the file changes. at: where the quote began when the comment was made, to choose between equal passages.
export interface ReviewAnchor { quote: string; prefix: string; suffix: string; at: number }
// handedAt: when it was last put into a message for an agent.
export interface ReviewComment extends ReviewAnchor { id: string; path: string; text: string; createdAt: string; updatedAt: string; resolved: boolean; sessionId: string | null; turn: number | null; handedAt: string | null }
export interface ReviewCommentRequest extends ReviewAnchor { path: string; text: string; sessionId?: string | null; turn?: number | null }
export interface ReviewCommentsResponse { comments: ReviewComment[]; perFile: number; textChars: number }
// newChat: the message starts a new conversation rather than continuing the one that wrote the files. hand: it is being put into a chat now.
export interface ReviewMessageRequest { ids: string[]; newChat: boolean; hand?: boolean }
export interface ReviewMessageResponse { message: string; comments: number; files: number }

export interface HomeProject { project: ProjectListItem; openItems: number; lastActivity: string | null }
export interface HomeAttention { projectId: string; projectName: string; severity: Attention['severity']; area: string; text: string }
// The slow part of Home, asked for after the page shows: MCP counts need the connections read.
export interface HomeExtrasResponse { mcp: { total: number; connected: number; failed: number; untested: number } }
export interface HomeResponse {
  workspace: Workspace;
  projects: HomeProject[];
  sessions: { active: SessionSummary[]; recent: SessionSummary[] };
  attention: HomeAttention[];
  skills: { total: number; scopes: Facet[] };
  usage: { byProject: (UsageTotals & { projectId: string; projectName: string })[]; byDay: (UsageTotals & { day: string })[] };
  // hosts: empty while remote access is off; full: the high-risk changes are allowed remotely too.
  remote: { hosts: string[]; full: boolean };
}
