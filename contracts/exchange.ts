import type { CardPriority, CardStatus, NewCard } from './board.ts';

export const WORK_SCHEMA = 'erza-work/1';
export const EXCHANGE_FORMATS = ['csv', 'json'] as const;
export type ExchangeFormat = (typeof EXCHANGE_FORMATS)[number];

export const CSV_COLUMNS = ['id', 'kind', 'title', 'description', 'status', 'priority', 'labels', 'assignee', 'parent', 'blocked_by', 'estimate_usd', 'budget_usd', 'criteria', 'external_id', 'external_url', 'iteration'] as const;
export type CsvColumn = (typeof CSV_COLUMNS)[number];

export interface WorkItem {
  id: string; title: string; description?: string; status: CardStatus; priority: CardPriority; labels: string[];
  parentId?: string; blockedBy?: string[]; criteria?: { text: string; state: 'open' | 'met' | 'unmet' }[];
  estimate?: { usd: number; minutes?: number };
  external?: { id: string; url?: string; source?: string };
  comments?: { at: string; text: string }[];
}

export interface WorkFile {
  schema: typeof WORK_SCHEMA;
  exportedAt: string; project: { name: string; prefix: string };
  epics: WorkItem[]; cards: WorkItem[];
  iterations?: { name: string; goal: string; startsAt: string; endsAt: string; cardIds: string[] }[];
}

export interface Mapping { name: string; fields: Record<string, string>; status: Record<string, CardStatus>; priority: Record<string, CardPriority>; split: { labels: string; criteria: string } }

export const SKIP_CODES = ['no-title', 'bad-status', 'bad-field', 'cycle', 'too-long', 'parent-missing', 'over-limit'] as const;
export interface ImportSkip { row: number; code: (typeof SKIP_CODES)[number]; text: string }

export interface ImportDuplicate { externalId: string; cardId: string; cardNumber: number; title: string; diff: string[] }

export interface ImportPreview {
  id: string; format: ExchangeFormat; rows: number; accepted: number; skipped: ImportSkip[]; warnings: string[];
  cards: NewCard[]; epics: NewCard[];
  asReview: number; truncated: number; duplicates: ImportDuplicate[];
  mapping: Mapping; columns: string[]; unmappedStatus: string[]; expiresAt: string;
}

export interface ImportConfirm { created: number; epics: number; updated: number; warnings: string[] }
export interface MappingsResponse { mappings: Mapping[]; defaults: Mapping }

export interface PushRequest { id: string; summary: string; tier: 'external'; count: number; service: string; action: string; expiresAt: string }
export interface PushResult { pushed: number; failed: number }
