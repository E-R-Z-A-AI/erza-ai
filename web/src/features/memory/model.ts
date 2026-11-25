import { BookText, Lightbulb, Scale, SlidersHorizontal, type LucideIcon } from 'lucide-react';
import type { MemoryBasis, MemoryEntry, MemoryKind, MemoryProposal, MemoryResponse, MemoryStatus } from '../../../../contracts/api.ts';

export type Act = (label: string, run: () => Promise<MemoryResponse>) => Promise<boolean>;

export const KIND_LABEL: Record<MemoryKind, string> = { decision: 'Decision', lesson: 'Lesson', preference: 'Preference', fact: 'Fact' };
export const KIND_PLURAL: Record<MemoryKind, string> = { decision: 'Decisions', lesson: 'Lessons', preference: 'Preferences', fact: 'Facts' };
export const KIND_ICON: Record<MemoryKind, LucideIcon> = { decision: Scale, lesson: Lightbulb, preference: SlidersHorizontal, fact: BookText };
export const KIND_HINT: Record<MemoryKind, string> = {
  decision: 'What was decided and why, so no chat reopens it. Saved into a project\'s kit as a decisions/ record.',
  lesson: 'Something learned the hard way that should change how work is done, like the kit\'s learn/ chapters.',
  preference: 'How you want to be helped: tone, length, language, what to check before acting.',
  fact: 'Lasting facts about you and your work that every chat should start from.',
};

export const STATUS_LABEL: Record<MemoryStatus, string> = { current: 'Current', superseded: 'Replaced', quarantined: 'Held: looks like an instruction' };
const TRUST_LABEL = { stated: 'Your words', evidence: 'From evidence', 'model-written': 'Model-written' } as const;
const SOURCE_LABEL = { session: 'a chat', file: 'a file', person: 'you', model: 'a model' } as const;
export const sourceLabel = (e: Pick<MemoryEntry, 'source' | 'trust'>) => `${TRUST_LABEL[e.trust]}, from ${SOURCE_LABEL[e.source.kind]}`;

export const entrySize = (e: Pick<MemoryEntry, 'text' | 'why' | 'alternative'>) => e.text.length + (e.why?.length ?? 0) + (e.alternative?.length ?? 0);

// Mirrors the server's rule: newest first, stopping at the first entry that no longer fits.
export function toldIds(entries: MemoryEntry[], budget: number): string[] {
  const ids: string[] = [];
  for (const e of entries) {
    if (entrySize(e) > budget) break;
    budget -= entrySize(e);
    ids.push(e.id);
  }
  return ids;
}

export const PROPOSED_ID = 'proposed-memories';
export const IMPORT_NAME = { chatgpt: 'ChatGPT', claude: 'Claude' } as const;

export type SourceKey = MemoryBasis['by'] | 'you' | 'unknown';
export const SOURCE_NAME: Record<SourceKey, string> = { you: 'Saved by you', rule: 'Found by rule', model: 'Suggested by the chat model', import: 'From your history', unknown: 'Not recorded' };

export interface Origin { by: SourceKey; because: string | null; quote?: string; from?: 'person' | 'reply'; title?: string; session?: { id: string; projectId: string | null }; seen?: number; importedFrom?: keyof typeof IMPORT_NAME }

export function originOfEntry(e: MemoryEntry): Origin {
  const b = e.basis;
  const session = e.source.kind === 'session' && e.source.ref ? { id: e.source.ref, projectId: b?.sessionProjectId ?? e.projectId } : undefined;
  if (b) return { by: b.by, because: b.because, quote: b.quote, from: b.from, title: b.sessionTitle, seen: b.seen, ...(session && b.by !== 'import' ? { session } : {}) };
  if (e.source.kind === 'person') return { by: 'you', because: e.source.ref === 'edit' ? 'You edited it.' : 'You saved it yourself.' };
  return { by: 'unknown', because: null, ...(session ? { session } : {}) };
}

export const originOfProposal = (p: MemoryProposal): Origin => ({
  by: p.source, because: p.because ?? null, quote: p.quote, from: p.from, title: p.sessionTitle, seen: p.seen, importedFrom: p.importedFrom,
  ...(p.source === 'import' ? {} : { session: { id: p.sessionId, projectId: p.sessionProjectId ?? p.projectId } }),
});
