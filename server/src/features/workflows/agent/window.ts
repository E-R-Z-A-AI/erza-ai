import type { ModelMessage } from 'ai';

// The last n turns of the loop: the opening messages stay, then only the final n assistant turns with the tool results that follow each, so no result is ever kept without its call.
export function windowed(messages: ModelMessage[], turns: number | null | undefined): ModelMessage[] {
  if (!turns) return messages;
  const starts = messages.flatMap((m, i) => (m.role === 'assistant' ? [i] : []));
  if (starts.length <= turns) return messages;
  return [...messages.slice(0, starts[0]), ...messages.slice(starts[starts.length - turns])];
}
