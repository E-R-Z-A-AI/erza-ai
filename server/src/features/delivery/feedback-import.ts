import { z } from 'zod';
import type { DraftEvalCase, FeedbackItem } from '../../../../contracts/delivery.ts';
import { maskPersonal } from '../../shared/personal-labels.ts';
import { redactSecrets } from '../../shared/redact.ts';

export interface FeedbackLimits { maxItems: number; chars: number }
export interface ImportedFeedback { items: FeedbackItem[]; drafts: DraftEvalCase[]; missing: string[]; audience: string }

const NAME_CHARS = 60;
const mask = (text: string): string => maskPersonal(redactSecrets(text).text);

const fileSchema = (l: FeedbackLimits) => z.object({
  format: z.literal('erza-delivery-feedback'),
  version: z.literal(1),
  audience: z.string().max(64),
  release: z.number().int().min(0),
  exportedAt: z.string().max(40),
  items: z.array(z.object({
    kind: z.enum(['not-found', 'thumbs-down']),
    question: z.string().max(l.chars),
    answer: z.string().max(l.chars).nullable(),
    day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  }).strict()).max(l.maxItems),
}).strict();

// The client already masked the file; it is masked again here so a file edited by hand cannot bring a key or an address in.
export function importFeedback(raw: unknown, limits: FeedbackLimits): ImportedFeedback {
  const parsed = fileSchema(limits).safeParse(raw);
  if (!parsed.success) throw new Error(`This is not a feedback file the runner wrote: ${parsed.error.issues[0]?.path.join('.') || 'its shape'} does not fit.`);
  const items: FeedbackItem[] = parsed.data.items.map((i) => ({ kind: i.kind, question: mask(i.question), answer: i.answer === null ? null : mask(i.answer), day: i.day }));
  const asked = [...new Set(items.map((i) => i.question.trim()).filter(Boolean))];
  const drafts: DraftEvalCase[] = asked.map((q) => ({ kind: 'answer', name: `feedback: ${q.length > NAME_CHARS ? `${q.slice(0, NAME_CHARS - 1)}…` : q}`, turns: [q], expect: { found: true } }));
  const missing = [...new Set(items.filter((i) => i.kind === 'not-found').map((i) => i.question.trim()).filter(Boolean))];
  return { items, drafts, missing, audience: parsed.data.audience };
}
