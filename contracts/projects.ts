import type { ApprovalPolicy } from './evidence.ts';
import type { KnowledgeStrategy } from './knowledge.ts';
import type { ProjectItem } from './board.ts';
import type { ProjectAgile } from './iterations.ts';
import type { Status } from './report.ts';

export const PROJECT_AUTONOMY = ['auto', 'bypass'] as const;
export type ProjectAutonomy = typeof PROJECT_AUTONOMY[number];

export interface GitState { isRepository: boolean; root: string | null; branch: string | null; head: { hash: string; subject: string; date: string } | null; changedFiles: number | null; error?: string }
export type HarnessLayout = 'current' | 'earlier' | 'none';
export interface HarnessDetection { layout: HarnessLayout; version: string | null; claudeWiring: boolean; codexWiring: boolean }
export interface HarnessInfo extends HarnessDetection { status: Status }

export interface Workspace { id: string; name: string; kind: 'personal'; createdAt: string; projectsHome?: string }
export interface WorkspaceResponse { workspace: Workspace; projectsHome: string }

export interface ProjectInspection { path: string; name: string; git: boolean; kind: ProjectKind; registered: { id: string; name: string } | null }

export interface FolderEntry { name: string; path: string; git: boolean }
export interface FoldersResponse { path: string; parent: string | null; home: string; roots: string[]; folders: FolderEntry[]; truncated: boolean }

// software: a repository worked through git and, when installed, the harness. general: any other work in a folder.
export type ProjectKind = 'software' | 'general';
// The letters a project's work numbers carry: "NOVA" -> NOVA-3, "events-project" -> EVEN-3.
export const workPrefix = (name: string): string => name.normalize('NFKD').replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 4) || 'WORK';
export interface Project {
  id: string; path: string; name: string; addedAt: string;
  workspaceId: string; kind: ProjectKind; description: string; goals: string;
  // Read from the board when answered; the registry file no longer holds cards.
  items: ProjectItem[];
  enabledSkills: string[]; enabledMcp: string[];
  // Other names the person calls the project by; Ask ERZA and search_everything match a request against them.
  aliases: string[];
  // Sessions also get the MCP servers the runtime itself is configured with (claude.ai connectors, plugins).
  keepRuntimeMcp?: boolean;
  // The business area the person files it under; projects are grouped by it once any has one.
  area?: string;
  // The highest work number given so far; numbers are never reused after an item is removed.
  itemCounter?: number;
  // Set once its cards moved to the board: a store that later lacks them was lost, not new.
  boardAdopted?: true;
  sample?: true;
  // Per risk tier; a tier left out is 'ask'.
  approvalPolicy?: ApprovalPolicy;
  // With the shell tier on allow-logged, commands flagged only as a script it wrote, a command built at run time or inline code are allowed and logged.
  trustedScripts?: boolean;
  // auto: requests that are not flagged dangerous pass and are logged, in workflow steps only while isolated. bypass: also starts sessions with approvals off, only while isolated.
  autonomy?: ProjectAutonomy;
  // Private hosts (localhost included) a workflow step of this project may reach when its approved manifest names them; ERZA's own ports never.
  privateHosts?: string[];
  agile?: ProjectAgile;
  // Left out, the ACC_KNOWLEDGE_STRATEGY default applies.
  retrieval?: KnowledgeStrategy;
  // The reserved space above the projects, in a folder ERZA owns: never listed as a project, removed or given the kit.
  personal?: true;
  // What the person accepted of what the folder starts by itself: undefined before this was recorded, null never.
  runsAccepted?: string | null;
  // Sessions load none of the folder's own settings and cannot write; for reading a repository nobody trusts.
  study?: boolean;
  // Allows modes marked projectOptIn (Codex full access) in this project; never for unattended runs.
  fullAccess?: boolean;
  // A bypassed session may run a command ERZA cannot read; unattended runs refuse it regardless.
  runUnreadable?: true;
  // In a workflow run nobody started by hand, an agent's request waits for the person instead of being refused; it allows nothing by itself.
  unattendedWait?: true;
  // Runs each kit card's own acceptance commands on this computer, outside the agent sandbox, after its branch is merged; turned on only by the person here.
  hostChecks?: true;
  // A staged kit task opens by itself (rename, kit check, commit on the base branch) once its needs are done; off unless the person turns it on.
  openStaged?: true;
  // What the person loosened in the agent sandbox for this project only; credentials, ERZA's data and other projects never.
  isolation?: ProjectIsolation;
  // Commands an unattended run of this project may also run, beside ACC_EXECUTOR_ALLOWLIST; never a shell or an interpreter.
  unattendedAllow?: string[];
  // Trigger kinds this project takes beyond forms and cron, turned on only by the person at this computer.
  triggers?: ProjectTriggers;
}
export interface ProjectTriggers { webhooks?: true; minuteSchedules?: true; changes?: true }
// privateNetwork: private addresses or ranges, each optionally with one port (10.0.0.5:5432, [fd00::1]:80, 192.168.1.0/24).
// codexNetwork: overrides ACC_CODEX_WORKSPACE_NETWORK here.
export interface ProjectIsolation { readPaths?: string[]; writePaths?: string[]; docker?: true; privateNetwork?: string[]; codexNetwork?: boolean }
// What a project folder starts by itself or hands the agent to read. unreadable: a file that could not be parsed, so what it
// starts is unknown. setting: any other key of a Claude Code settings file. known: byte-identical to the vendored Agent Harness Kit. runs is redacted.
export const RUN_KINDS = ['hook', 'setting', 'mcp', 'skill', 'instructions', 'unreadable'] as const;
export type RunKind = (typeof RUN_KINDS)[number];
export interface RunEntry { kind: RunKind; runtime: 'claude' | 'codex' | 'any'; where: string; detail: string; runs: string; known: boolean }
export type RunsState = 'reviewed' | 'not-reviewed' | 'study';
export interface RunsResponse { state: RunsState; study: boolean; entries: RunEntry[]; pending: RunEntry[]; fingerprint: string; truncated: boolean }
// Built from the project itself, no model: README or AGENTS.md, manifests, the index and git.
export interface ProjectCard {
  projectId: string; name: string; about: string; technologies: string[]; entryFiles: string[]; terms: string[];
  lastWork: { at: string; what: string } | null;
  // Names found in the README title or manifests; saved only when the person accepts one.
  suggestedAliases: string[]; builtAt: string;
  stamp: CardStamp; fields: Partial<Record<CardFieldName, CardFieldMeta>>; links: CardLink[];
  // Read fresh on every request, never stored.
  live?: CardLive;
}
// What the stored card was built from; a different head or index time means it was rebuilt.
export interface CardStamp { head: string | null; indexedAt: string | null; builtAt: string }
export const CARD_FIELDS = ['about', 'technologies', 'entryFiles', 'terms', 'lastWork'] as const;
export type CardFieldName = (typeof CARD_FIELDS)[number];
// stated: written by a person (README, AGENTS.md); evidence: read from files or git; model-written: from a model.
export type CardFieldKind = 'stated' | 'evidence' | 'model-written';
// stable rarely changes, slow follows the code, live is read on each request.
export type CardFieldClass = 'stable' | 'slow' | 'live';
export interface CardFieldMeta { source: string; kind: CardFieldKind; class: CardFieldClass }
// A typed edge from the card to a file, kept graph-ready: from names the document that holds the reference.
export interface CardLink { kind: 'entry-file' | 'reference'; from: string; target: string; broken: boolean }
export interface CardLive {
  readAt: string; branch: string | null; changedFiles: number | null; openItems: number; activeSessions: number; pendingApprovals: number;
  // Known session cost over the last ACC_KNOWLEDGE_CARD_COST_DAYS; null when no session reported one.
  costUsd: number | null;
}
export type ProjectCardSummary = Pick<ProjectCard, 'about' | 'technologies' | 'entryFiles' | 'terms' | 'lastWork'>;
export interface ProjectCardResponse { card: ProjectCard }
export interface ProjectCandidate { path: string; name: string; kind: ProjectKind; marker: string }
export interface DiscoverResponse { candidates: ProjectCandidate[]; truncated: boolean; skippedRoots: string[] }
export interface ProjectSummary { exists: boolean; harness: HarnessInfo | null; git: GitState | null; report: { doctor: Status } | null; activeSessions: number }
export type ProjectListItem = Project & ProjectSummary;
// personalId: the personal space once it has been opened, so a link to one of its conversations finds it.
export interface ProjectsResponse { projects: ProjectListItem[]; personalId: string | null }
export interface PersonalResponse { project: ProjectListItem }
// Work a personal conversation proposed for a project; it starts there only once the person confirms it.
export interface PersonalHandoff { id: string; sessionId: string; sessionTitle: string; projectId: string; projectName: string; title: string; request: string; createdAt: string }
export interface PersonalHandoffsResponse { handoffs: PersonalHandoff[] }
