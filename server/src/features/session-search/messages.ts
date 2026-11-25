import type { SessionEvent, SessionSpeaker } from '../../../../contracts/api.ts';
import { redactSecrets } from '../../shared/redact.ts';
import { foldText } from '../../shared/text.ts';

export interface Message { seq: number; who: SessionSpeaker; at: string; text: string; folded: string }

// Whitespace is one space in the folded text, so a quoted phrase matches across a line break.
export const foldPhrase = (text: string): string => foldText(text).replace(/\s+/g, ' ').trim();

// What was said, not what was done: tool output and file contents stay out, being large and where secrets and
// injected text live. A final result that repeats its turn's text is that text again.
export function messagesOf(events: SessionEvent[], maxChars: number): Message[] {
  const said = new Set(events.flatMap((e) => (e.kind === 'text' ? [`${e.turn}:${e.text.trim()}`] : [])));
  return events.flatMap((e): Message[] => {
    const raw = e.kind === 'prompt' || e.kind === 'text' ? e.text : e.kind === 'result' && e.text && !said.has(`${e.turn}:${e.text.trim()}`) ? e.text : '';
    if (!raw.trim()) return [];
    const text = redactSecrets(raw.slice(0, maxChars)).text;
    return [{ seq: e.seq, who: e.kind === 'prompt' ? 'person' : 'agent', at: e.at, text, folded: foldPhrase(text) }];
  });
}
