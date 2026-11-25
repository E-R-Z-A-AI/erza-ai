import type { ChatMessage, Citation } from '../../../../../contracts/workflow-chat.ts';

type Values = Record<string, unknown>;

// The conversation starts with what the person sent to start the run, so a transcript never begins at the first reply.
export function transcriptOf(values: Values, key: string, input: unknown, now: number): ChatMessage[] {
  const held = values[key];
  if (Array.isArray(held) && held.length) return held as ChatMessage[];
  const first = (input as { message?: unknown } | null)?.message;
  return typeof first === 'string' && first.trim() ? [{ role: 'user', text: first, at: new Date(now).toISOString() }] : [];
}

export const withMessage = (list: ChatMessage[], message: ChatMessage, max: number): ChatMessage[] => [...list, message].slice(-max);

export function assistantSays(values: Values, key: string, input: unknown, text: string, citations: Citation[], max: number, now = Date.now()): ChatMessage[] {
  return withMessage(transcriptOf(values, key, input, now), { role: 'assistant', text, at: new Date(now).toISOString(), ...(citations.length ? { citations } : {}) }, max);
}

// What a person's message arrives as: the text itself, or an object with a message.
export function messageText(value: unknown): string {
  const v = value && typeof value === 'object' && 'message' in value ? (value as { message: unknown }).message : value;
  return typeof v === 'string' ? v : JSON.stringify(v ?? '');
}

// What the assistant said since the person last spoke.
export function latestReplies(list: unknown): ChatMessage[] {
  if (!Array.isArray(list)) return [];
  const at = (list as ChatMessage[]).map((m) => m.role).lastIndexOf('user');
  return (list as ChatMessage[]).slice(at + 1).filter((m) => m.role === 'assistant');
}
