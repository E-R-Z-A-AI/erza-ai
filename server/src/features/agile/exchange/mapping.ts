import { CARD_PRIORITIES, CARD_STATUSES, type CardPriority, type CardStatus } from '../../../../../contracts/board.ts';
import { CSV_COLUMNS, type Mapping } from '../../../../../contracts/exchange.ts';
import type { AgileConfig } from '../../../shared/config/agile.ts';
import type { BoardConfig } from '../../../shared/config/board.ts';
import { HttpError } from '../../../shared/http.ts';
import { cleanText } from './clean.ts';

export type MappingLimits = Pick<AgileConfig, 'agileImportMappingEntries'> & Pick<BoardConfig, 'boardTitleChars' | 'boardLabelChars'>;

const STATUS_WORDS: Record<CardStatus, string[]> = {
  backlog: ['backlog', 'icebox'],
  todo: ['todo', 'to do', 'open', 'new', 'ready', 'in progress', 'in_progress', 'doing', 'started', 'active'],
  in_progress: [],
  in_review: ['in review', 'in_review', 'review', 'closed', 'done', 'resolved', 'complete', 'completed', 'cancelled', 'canceled', 'finished'],
  blocked: ['blocked', 'on hold', 'waiting'],
  done: [],
};
const PRIORITY_WORDS: Record<CardPriority, string[]> = {
  none: ['none', 'no priority'], low: ['low', 'minor', 'trivial'], medium: ['medium', 'normal', 'moderate'], high: ['high', 'major', 'important'], urgent: ['urgent', 'critical', 'blocker', 'highest'],
};
const invert = <V extends string>(words: Record<V, string[]>) => Object.fromEntries((Object.entries(words) as [V, string[]][]).flatMap(([v, list]) => list.map((w) => [w, v]))) as Record<string, V>;

export const DEFAULT_MAPPING: Mapping = {
  name: 'Standard',
  fields: Object.fromEntries(CSV_COLUMNS.filter((c) => c !== 'iteration').map((c) => [c, c])),
  status: invert(STATUS_WORDS),
  priority: invert(PRIORITY_WORDS),
  split: { labels: '|', criteria: '|' },
};

const UNSAFE = new Set(['__proto__', 'constructor', 'prototype']);
const norm = (v: string) => v.trim().toLowerCase().replace(/\s+/g, ' ');

function dict<V extends string>(raw: unknown, what: string, limits: MappingLimits, value: (v: unknown, key: string) => V): Record<string, V> {
  if (raw === undefined) return {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new HttpError(`${what} must be an object.`);
  const entries = Object.entries(raw as Record<string, unknown>);
  if (entries.length > limits.agileImportMappingEntries) throw new HttpError(`${what} holds at most ${limits.agileImportMappingEntries} entries.`);
  return Object.fromEntries(entries.map(([k, v]) => {
    const key = norm(k);
    if (!key || key.length > limits.boardLabelChars || UNSAFE.has(key) || /[<>]/.test(key)) throw new HttpError(`${what}: "${k.slice(0, 40)}" is not an allowed name.`);
    return [key, value(v, k)];
  }));
}

const oneOf = <T extends string>(list: readonly T[], what: string) => (v: unknown): T => {
  if (typeof v !== 'string' || !(list as readonly string[]).includes(v)) throw new HttpError(`${what} must be one of ${list.join(', ')}.`);
  return v as T;
};

const separator = (v: unknown, what: string): string => {
  if (typeof v !== 'string' || v.length !== 1 || /[\s\\"]/.test(v) || /[\p{L}\p{N}]/u.test(v)) throw new HttpError(`${what} separator must be one punctuation character.`);
  return v;
};

export function parseMapping(raw: unknown, limits: MappingLimits): Mapping {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new HttpError('A mapping must be an object.');
  const m = raw as Record<string, unknown>;
  const name = typeof m.name === 'string' ? cleanText(m.name, limits.boardTitleChars, false).text : '';
  if (!name) throw new HttpError('Give the mapping a name.');
  const split = (m.split ?? {}) as Record<string, unknown>;
  return {
    name,
    fields: dict(m.fields, 'fields', limits, oneOf(CSV_COLUMNS.filter((c) => c !== 'iteration'), 'A field')),
    status: dict(m.status, 'status', limits, oneOf(CARD_STATUSES, 'A status')),
    priority: dict(m.priority, 'priority', limits, oneOf(CARD_PRIORITIES, 'A priority')),
    split: { labels: split.labels === undefined ? DEFAULT_MAPPING.split.labels : separator(split.labels, 'labels'), criteria: split.criteria === undefined ? DEFAULT_MAPPING.split.criteria : separator(split.criteria, 'criteria') },
  };
}

// What the person gave wins; anything left out falls back to the standard mapping.
export function effective(m: Mapping | undefined): Mapping {
  if (!m) return DEFAULT_MAPPING;
  return { name: m.name, fields: Object.keys(m.fields).length ? m.fields : DEFAULT_MAPPING.fields, status: { ...DEFAULT_MAPPING.status, ...m.status }, priority: { ...DEFAULT_MAPPING.priority, ...m.priority }, split: m.split };
}

export const lookup = <V>(table: Record<string, V>, value: string): V | undefined => { const k = norm(value); return Object.hasOwn(table, k) ? table[k] : undefined; };
export const headerKey = norm;

export function splitList(text: string, sep: string): string[] {
  const out: string[] = [];
  let cur = '';
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '\\' && (text[i + 1] === sep || text[i + 1] === '\\')) { cur += text[i + 1]; i++; } else if (ch === sep) { out.push(cur); cur = ''; } else cur += ch;
  }
  out.push(cur);
  return out.map((s) => s.trim()).filter(Boolean);
}

export const joinList = (items: readonly string[], sep: string): string => items.map((s) => s.replaceAll('\\', '\\\\').replaceAll(sep, `\\${sep}`)).join(sep);
