import type { SessionRecord } from '../../../../../contracts/api.ts';

export interface Digest { prompts: string[]; reply: string; tools: { name: string; count: number }[]; turns: number; toolCalls: number }

// Only what the person said, the final reply and tool names: never tool output, file contents or commands.
export function digestOf(record: SessionRecord): Digest {
  const counts = new Map<string, number>();
  for (const e of record.events) if (e.kind === 'tool' && e.phase === 'call') counts.set(e.name, (counts.get(e.name) ?? 0) + 1);
  const result = record.events.findLast((e) => e.kind === 'result');
  const reply = (result?.kind === 'result' && result.text) || record.events.findLast((e) => e.kind === 'text')?.text || '';
  return {
    prompts: record.events.flatMap((e) => (e.kind === 'prompt' ? [e.text] : [])),
    reply,
    tools: [...counts].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count),
    turns: record.turn,
    toolCalls: [...counts.values()].reduce((a, b) => a + b, 0),
  };
}
