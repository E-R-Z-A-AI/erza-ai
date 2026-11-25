import type { DynamicBindings } from '../../engine/dynamic-port.ts';
import type { FlowBindings, KnowledgeHit } from '../../engine/flow-port.ts';
import type { GuardSettings } from '../../engine/port.ts';
import { PACK_DOCUMENT_SOURCE, type LoadedPack, type PackHit } from '../knowledge/pack.ts';
import type { BundleLimits } from './limits.ts';

const unavailable = (what: string) => async (): Promise<never> => { throw new Error(`${what} is not available in a delivered bundle.`); };

function titleOf(pack: LoadedPack, c: { title: string; section: string; page: number | null }): string {
  return `${c.title}${c.section ? ` - ${c.section}` : ''}${c.page === null ? '' : ` (p. ${c.page})`}`;
}

// Reciprocal rank fusion as documents/service.ts does it: rank decides the order, and each passage keeps its best own score.
const RRF_K = 60;
export function fused(lists: PackHit[][], count: number): PackHit[] {
  const by = new Map<string, { hit: PackHit; rank: number }>();
  for (const list of lists) list.forEach((h, i) => {
    const kept = by.get(h.chunk.id);
    by.set(h.chunk.id, { hit: { chunk: h.chunk, score: Math.max(kept?.hit.score ?? 0, h.score) }, rank: (kept?.rank ?? 0) + 1 / (RRF_K + i + 1) });
  });
  return [...by.values()].sort((a, b) => b.rank - a.rank || a.hit.chunk.id.localeCompare(b.hit.chunk.id)).slice(0, count).map((x) => x.hit);
}

export type Embed = (text: string) => Promise<Float32Array>;

export function flowBindings(limits: BundleLimits, pack: LoadedPack | null, embed: Embed | null = null): FlowBindings {
  const asHit = (h: PackHit): KnowledgeHit => ({ sourceId: 'documents', ref: h.chunk.doc, projectId: PACK_DOCUMENT_SOURCE, title: titleOf(pack!, h.chunk), snippet: h.chunk.text, score: h.score });
  const hits = async (query: string, count: number): Promise<KnowledgeHit[]> => {
    if (!pack) return [];
    const lexical = pack.search(query, count).filter((h) => h.score >= pack.pack.minScore);
    const meaning = pack.pack.embedding && embed ? pack.nearest(await embed(query), count).filter((h) => h.score >= pack.pack.embedding!.minScore) : null;
    return (meaning ? fused([lexical, meaning], count) : lexical).map(asHit);
  };
  return {
    bundled: true,
    limits: { foreachMax: limits.foreachMax, searchLimit: limits.searchLimit, ragTopK: limits.ragTopK, ragMinScore: limits.ragMinScore, ragSnippetChars: limits.ragSnippetChars, ragQueryChars: limits.ragQueryChars, ragContextTurns: limits.ragContextTurns, ragNotFound: limits.ragNotFound, ragPrompt: limits.ragPrompt },
    knowledge: hits,
    read: async (ref) => {
      const text = [...(pack?.chunks.values() ?? [])].filter((c) => c.doc === ref).map((c) => c.text).join('\n\n');
      return text ? [{ sourceId: 'documents', ref, projectId: PACK_DOCUMENT_SOURCE, title: ref, text }] : [];
    },
    memorySearch: unavailable('Memory'), memoryOffer: unavailable('Memory'), startChild: unavailable('A child workflow'),
  };
}

export function dynamicBindings(limits: BundleLimits): DynamicBindings {
  return {
    limits: { mapMax: 1, mapConcurrency: 1, mapConcurrencyMax: 1, routerContextChars: limits.routerContextChars, itemLabelChars: 1, mapRolling: false, chatReplyTimeoutMs: limits.chatReplyTimeoutMs, chatHistoryMax: limits.chatHistoryMax },
    items: undefined as never, startChild: unavailable('A child workflow'), child: unavailable('A child workflow'), cancelChild: unavailable('A child workflow'), recordedRoute: async () => null,
  };
}

export const guardSettings = (limits: BundleLimits): GuardSettings => ({ limits: { regexChars: limits.guard.regexChars, textChars: limits.guard.textChars }, threshold: limits.guard.threshold, checkPrompt: limits.guard.checkPrompt, retryPrompt: limits.guard.retryPrompt });
