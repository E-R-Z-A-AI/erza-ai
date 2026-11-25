import { redactSecrets } from '../../../../shared/redact.ts';
import { maskPersonal } from '../../../../shared/personal-labels.ts';
import type { Conversations } from './conversations.ts';

export const FEEDBACK_FORMAT = 'erza-delivery-feedback';
export interface FeedbackItem { kind: 'not-found' | 'thumbs-down'; question: string; answer: string | null; day: string }
export interface FeedbackFile { format: typeof FEEDBACK_FORMAT; version: 1; audience: string; release: number; exportedAt: string; items: FeedbackItem[] }

export const maskText = (text: string): string => maskPersonal(redactSecrets(text).text);

// The questions the bot could not answer and the turns a visitor rated down, masked; no conversation id leaves with them.
export function feedbackFile(conversations: Conversations, notFound: string, meta: { audience: string; release: number }, now = new Date()): FeedbackFile {
  const items: FeedbackItem[] = [];
  for (const summary of conversations.list()) {
    const rec = conversations.read(summary.id);
    if (!rec) continue;
    const askedBefore = (i: number): string => { for (let j = i - 1; j >= 0; j--) if (rec.messages[j]!.role === 'user') return rec.messages[j]!.text; return ''; };
    const day = (summary.startedAt ?? now.toISOString()).slice(0, 10);
    const down = new Set((rec.ratings ?? []).filter((r) => r.rating === 'down').map((r) => r.messageIndex));
    rec.messages.forEach((m, i) => {
      if (m.role !== 'assistant') return;
      if (down.has(i)) items.push({ kind: 'thumbs-down', question: maskText(askedBefore(i)), answer: maskText(m.text), day });
      else if (m.text === notFound) items.push({ kind: 'not-found', question: maskText(askedBefore(i)), answer: null, day });
    });
  }
  return { format: FEEDBACK_FORMAT, version: 1, audience: meta.audience, release: meta.release, exportedAt: now.toISOString(), items };
}
