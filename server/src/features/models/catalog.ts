import fs from 'node:fs';
import { CATALOG_RUNTIMES, ERZA_EFFORTS, TASK_KINDS, type TaskKind, type CatalogEntry, type CatalogPrice, type CatalogResponse, type ErzaEffort } from '../../../../contracts/api.ts';
import type { Config } from '../../shared/config.ts';
import { bareModelId } from './vendor-models.ts';

export const DISCOVERED = 'discovered';

// The optional fields are what a vendor's own models endpoint said; the shipped catalog stays the source for anything it lists.
export interface DiscoveredModel { provider: string; id: string; local: boolean; contextTokens?: number | null; toolCalling?: boolean | null; effort?: string[] | null; price?: CatalogPrice | null }

const text = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null);
const bool = (v: unknown): boolean | null => (typeof v === 'boolean' ? v : null);

function price(v: any): CatalogPrice | null {
  if (!v || typeof v !== 'object') return null;
  const p = { inPerM: num(v.inPerM), outPerM: num(v.outPerM), checkedAt: text(v.checkedAt) };
  return p.inPerM === null && p.outPerM === null ? null : p;
}

const kindsOf = (v: unknown): TaskKind[] | null => (Array.isArray(v) ? v.filter((k): k is TaskKind => (TASK_KINDS as readonly unknown[]).includes(k)) : null);

export function entryOf(raw: any): CatalogEntry | null {
  const id = text(raw?.id);
  const provider = text(raw?.provider);
  if (!id || !provider) return null;
  const runtimes = Array.isArray(raw.runtimes) ? raw.runtimes.filter((r: unknown) => (CATALOG_RUNTIMES as readonly unknown[]).includes(r)) : [];
  const effort = Array.isArray(raw.effort) ? raw.effort.map(text).filter((e: string | null): e is string => e !== null) : [];
  return {
    id, provider, runtimes, contextTokens: num(raw.contextTokens), toolCalling: bool(raw.toolCalling), vision: bool(raw.vision), caching: bool(raw.caching),
    effort: effort.length ? effort : null, price: price(raw.price), local: bool(raw.local), minVramGb: num(raw.minVramGb),
    tier: text(raw.tier), kinds: kindsOf(raw.kinds), aliases: Array.isArray(raw.aliases) ? raw.aliases.map(text).filter((a: string | null): a is string => a !== null) : null,
    source: text(raw.source) ?? '', checkedAt: text(raw.checkedAt),
  };
}

function readList(file: string): unknown[] {
  const raw: unknown = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!Array.isArray(raw)) throw new Error('must hold a list of entries');
  return raw;
}

const keyOf = (e: { provider: string; id: string }) => `${e.provider}/${e.id}`;

// A user entry replaces the shipped one with the same provider and id; a discovered model only fills a gap.
export function loadCatalog(config: Config, discovered: DiscoveredModel[] = []): CatalogResponse {
  const byKey = new Map<string, CatalogEntry>();
  for (const raw of readList(config.modelCatalogFile)) { const e = entryOf(raw); if (e) byKey.set(keyOf(e), e); }
  let problem: string | null = null;
  if (fs.existsSync(config.modelCatalogUserFile)) {
    // An entry saved before aliases existed keeps the shipped aliases.
    try { for (const raw of readList(config.modelCatalogUserFile)) { const e = entryOf(raw); if (e) byKey.set(keyOf(e), { ...e, aliases: e.aliases ?? byKey.get(keyOf(e))?.aliases ?? null }); } }
    catch (e) { problem = `Your catalog file ${config.modelCatalogUserFile} was not used: ${(e as Error).message}.`; }
  }
  for (const found of discovered) {
    const d = { ...found, id: bareModelId(found.id) };
    if (byKey.has(keyOf(d))) continue;
    byKey.set(keyOf(d), { id: d.id, provider: d.provider, runtimes: ['api'], contextTokens: d.contextTokens ?? null, toolCalling: d.toolCalling ?? null, vision: null, caching: null, effort: d.effort ?? null, price: d.price ?? null, local: d.local, minVramGb: null, tier: null, kinds: null, source: DISCOVERED, checkedAt: null });
  }
  return { entries: [...byKey.values()], problem };
}

const SNAPSHOT = /^-\d{8}$/;
const CONTEXT_SUFFIX = /\[[^\]]*\]$/;

// Exact id, then an alias a runtime reports (opus, sonnet[1m]), then the longest id the model is a dated snapshot of
// (claude-haiku-4-5-20251001 -> claude-haiku-4-5).
export function lookupEntry(entries: CatalogEntry[], model: string | null | undefined): CatalogEntry | null {
  if (!model) return null;
  const exact = entries.find((e) => e.id === model);
  if (exact) return exact;
  const bare = model.replace(CONTEXT_SUFFIX, '');
  return entries.find((e) => e.id === bare || e.aliases?.includes(bare))
    ?? entries.filter((e) => bare.startsWith(e.id) && SNAPSHOT.test(bare.slice(e.id.length))).sort((a, b) => b.id.length - a.id.length)[0] ?? null;
}

export function priceOf(entries: CatalogEntry[], model: string | null | undefined): { inPerM: number; outPerM: number } | null {
  const base = lookupEntry(entries.filter((e) => e.price?.inPerM != null && e.price.outPerM != null), model);
  return base ? { inPerM: base.price!.inPerM!, outPerM: base.price!.outPerM! } : null;
}

export interface MappedEffort { level: string | null; mapped: boolean; note: string }

// Entry levels run weakest to strongest; light, standard and deep take the first, middle and last.
export function mapEffort(wanted: ErzaEffort, supported: string[] | null): MappedEffort {
  if (!supported?.length) return { level: null, mapped: false, note: 'This model lists no effort levels, so none is sent.' };
  const at = { light: 0, standard: (supported.length - 1) / 2, deep: supported.length - 1 }[wanted];
  const level = supported[Math.round(at)]!;
  const exact = supported.length === ERZA_EFFORTS.length || (supported.length > 1 && wanted !== 'standard');
  return { level, mapped: !exact, note: exact ? `${wanted} is ${level}.` : `${wanted} was mapped to the nearest level this model supports: ${level}.` };
}
