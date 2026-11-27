import type { AfterChange, EvidenceVerdict } from './evidence.ts';
import type { RoutingDecision } from './routing.ts';
import type { SessionStatus } from './sessions.ts';

export const WORK_STATUSES = ['backlog', 'todo', 'in_progress', 'in_review', 'blocked', 'done'] as const;
export type WorkStatus = (typeof WORK_STATUSES)[number];
export interface ProjectItem { id: string; text: string; done: boolean; createdAt: string; status?: WorkStatus; number?: number; sessionIds?: string[] }
export const workStatus = (item: ProjectItem): WorkStatus => item.status ?? (item.done ? 'done' : 'todo');

export const CARD_STATUSES = WORK_STATUSES;
export type CardStatus = WorkStatus;
export const CARD_KINDS = ['card', 'epic'] as const;
export type CardKind = (typeof CARD_KINDS)[number];
export const CARD_PRIORITIES = ['none', 'low', 'medium', 'high', 'urgent'] as const;
export type CardPriority = (typeof CARD_PRIORITIES)[number];
export const CARD_SORTS = ['position', 'priority', 'updated', 'number'] as const;
export type CardSort = (typeof CARD_SORTS)[number];

export type CardAssignee = { kind: 'person' } | { kind: 'persona'; personaId: string } | { kind: 'agent'; profileId: string };

// waived: a person's reason to set the criterion aside for the gate; it does not change state. command: a command whose passing run after the last change proves it.
export interface Criterion { id: string; text: string; state: 'open' | 'met' | 'unmet'; setBy: 'person' | 'erza' | null; waived?: { reason: string; at: string }; command?: string }
export interface CardLinks { files: string[]; branch: string | null; task: string | null; spec: string | null }
export type CardLinksInput = Omit<CardLinks, 'task' | 'spec'> & { task?: string | null; spec?: string | null };

export const KIT_SCOPE = /^S-\d{1,6}$/;
export const KIT_REF = /^S-\d{1,6}\/T-\d{1,6}$/;
export const WAITING_REASON = 'Waiting for ';
export const KIT_TASK_DONE = 'done';
export const KIT_TASK_CANCELLED = 'cancelled';
export const KIT_CLOSED_STATES: readonly string[] = [KIT_TASK_DONE, KIT_TASK_CANCELLED];

export const KIT_NOT_READY_STATES: readonly string[] = ['draft', 'blocked'];

// The kit locks a contract once someone holds the task.
export const KIT_EDITABLE_STATES: readonly string[] = ['draft', 'ready', 'blocked'];

export interface KitTaskView {
  ref: string; title: string; state: string; owner: string; reason: string | null; contract: string; report: string | null; accept: string[];
  goal: string; outOfScope: string; writes: string[]; needs: string[]; instructions: string;
}
export type KitProposalKind = 'done' | 'review' | 'blocked';
export interface KitLink { ref: string; task: KitTaskView | null; proposal: KitProposalKind | null }
export interface KitSpecGap { file: string; number: string; title: string }
export interface KitSuggestions { tasks: KitTaskView[]; specs: KitSpecGap[] }
export interface KitSkip { card: string; waitsFor: string }
export interface KitCardResponse { card: BoardCard; skipped: KitSkip[] }
export interface KitScopeResponse { parent: BoardCard; cards: BoardCard[]; skipped: KitSkip[] }
export interface NeedsFirstResponse { card: BoardCard; blocker: BoardCard; kitUntouched: boolean }
export interface NeedsFirstInput { cardId?: string; title?: string }

export interface BoardCard {
  id: string; projectId: string;
  number: number; kind: CardKind; doneWhen: string | null; nonCode: boolean;
  title: string; description: string;
  status: CardStatus; priority: CardPriority; labels: string[];
  assignee: CardAssignee | null;
  criteria: Criterion[];
  blockedBy: string[];
  parentId: string | null;
  links: CardLinks;
  budgetUsd: number | null;
  blockedReason: string | null;
  position: number;
  sessionIds: string[];
  version: number;
  createdAt: string; updatedAt: string; doneAt: string | null;
}

export type BoardCardRow = Omit<BoardCard, 'description' | 'criteria'> & {
  criteriaDone: number; criteriaTotal: number; subtasksDone: number; subtasksTotal: number; blocked: boolean; kitState?: string | null;
};

// What the gate reads of a session's evidence; ERZA's per-criterion reading is not part of it.
export type CardReviewFlag = 'no-change' | 'no-check-after-change';
export interface BoardReview { cardId: string; sessionId: string; builtAt: string; verdict: EvidenceVerdict; flags: CardReviewFlag[]; afterChange: AfterChange | null }

export interface BoardActor { kind: 'person' | 'agent' | 'erza' | 'app'; id?: string }
export interface BoardActivity { id: string; at: string; actor: BoardActor; kind: 'comment' | 'status' | 'field' | 'run' | 'review' | 'proposal'; text: string | null; data: Record<string, string | number | boolean | null> }

export interface BoardRun { sessionId: string; assignee: CardAssignee | null; startedAt: string; endedAt: string | null; outcome: SessionStatus | null; costUsd: number | null; filesWritten: number }

export interface BoardQuery {
  status?: CardStatus[]; assignee?: string;
  label?: string; priority?: CardPriority[]; blocked?: boolean; parent?: string | 'none';
  q?: string;
  sort?: CardSort; limit?: number; after?: string;
}
export interface BoardListResponse { cards: BoardCardRow[]; next: string | null; counts: Record<CardStatus, number>; notice?: string }
export type NewCard = Pick<BoardCard, 'title'> & Partial<Pick<BoardCard, 'description' | 'priority' | 'labels' | 'assignee' | 'criteria' | 'blockedBy' | 'parentId' | 'budgetUsd' | 'status' | 'kind' | 'doneWhen' | 'nonCode'>> & { links?: CardLinksInput };
export type BoardCardPatch = Partial<Omit<NewCard, 'status' | 'kind'>> & { version: number; status?: Exclude<CardStatus, 'done' | 'in_progress'> };
// branch: the card's own; from: the parent's branch it starts from; prBase: where its pull request goes (null: the project's default branch).
export interface CardStartPlan { branch: string; from: string | null; prBase: string | null; uncommitted: number; routing?: RoutingDecision }
// more: ready cards held back only because no more start at once.
export interface ReadyPlan { start: string[]; skipped: { id: string; reason: string }[]; max: number; more: number; uncommitted: number; routing?: Record<string, RoutingDecision> }
export interface BoardCardDetail { prBase: string | null; card: BoardCard; kit: KitLink | null; subtasks: BoardCardRow[]; blockers: BoardCardRow[]; runs: BoardRun[]; activity: BoardActivity[]; activityNext: string | null }
