import type { CardAssignee, CardKind, CardStatus } from '../../../../../contracts/board.ts';

export interface ProjectFile { path: string; size: number; changedAt: string; hash: string | null }
export interface KitTaskRow { ref: string; title: string; state: string; owner: string; writes: string[]; needs: string[]; accept: string[]; goal: string; reason: string | null }
export interface CardRow { id: string; number: number; label: string; title: string; status: CardStatus; kind: CardKind; priority: string; labels: string[]; assignee: CardAssignee | null; task: string | null; spec: string | null; blockedBy: string[]; budgetUsd: number | null }
export interface NewCardRow { title: string; description?: string; labels?: string[]; criteria?: string[]; spec?: string; key: string }
export interface ReadyItem { cardId: string; label: string; title: string; writes: string[] }
export type IntegrateMode = 'check' | 'merge' | 'undo';
export interface Integrated { outcome: 'clean' | 'merged' | 'conflict' | 'undone'; files: string[] }
export type HostCheck =
  | { outcome: 'none' }
  | { outcome: 'off'; ref: string; commands: string[] }
  | { outcome: 'passed' | 'failed'; ref: string; evidence: string }
  | { outcome: 'timeout'; ref: string }
  | { outcome: 'refused'; ref: string; why: string };
export type CardMove = 'backlog' | 'todo' | 'blocked' | 'in_review';
export const CARD_MOVES: readonly CardMove[] = ['backlog', 'todo', 'blocked', 'in_review'];

// What the project, kit and board steps reach through; absent while ACC_WORKFLOW_PROJECT_NODES is off and in the exported runner.
export interface ProjectBindings {
  limits: { filesMax: number; hashBytes: number; cardsPerStep: number; cardsPerRun: number; commentChars: number; commentsMax: number };
  files(projectId: string, q: { folder: string; pattern?: string; exclude?: string[]; changedSince?: string }): Promise<ProjectFile[]>;
  kitTasks(projectId: string, q: { states?: string[]; scope?: string }): Promise<KitTaskRow[]>;
  cards(projectId: string, q: { status?: CardStatus[]; label?: string; parent?: string; blocked?: boolean; limit?: number }): Promise<CardRow[]>;
  createCards(r: { runId: string; workflowId: string; projectId: string; status: 'backlog' | 'todo'; parent?: string; cards: NewCardRow[] }): Promise<{ id: string; number: number; key: string; created: boolean }[]>;
  changeCard(r: { runId: string; projectId: string; cardId: string; status?: CardMove; reason?: string; comment?: string }): Promise<void>;
  // Phase 2: absent where the board's starts, copies or git are not wired.
  // exclude: cards a map already holds; running: those of them still at work, whose files and place stay taken.
  ready?(r: { runId: string; projectId: string; undeclared?: 'alone' | 'parallel'; dependsOn?: 'done' | 'integrated'; max?: number; exclude?: string[]; running?: string[] }): Promise<ReadyItem[]>;
  integrate?(r: { runId: string; projectId: string; branch: string; mode: IntegrateMode }): Promise<Integrated>;
  hostCheck?(r: { runId: string; projectId: string; cardId: string }): Promise<HostCheck>;
  admit?(projectId: string, cardId: string): Promise<void>;
  // A session of the card's run started (In progress), and the run ended (In review, Blocked or To do).
  // own: the sessions of the run so far; a card the person holds is refused.
  working?(projectId: string, cardId: string, sessionId: string, own: string[]): Promise<void>;
  ended?(r: { runId: string; projectId: string; cardId: string; outcome: 'finished' | 'failed' | 'cancelled'; reason: string | null; sessions: string[] }): Promise<void>;
}
