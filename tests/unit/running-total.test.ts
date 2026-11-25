import { describe, expect, it } from 'vitest';
import type { SessionEvent } from '../../contracts/api.ts';
import { mapClaudeMessage } from '../../server/src/features/sessions/providers/claude.ts';
import { ownShare } from '../../server/src/features/sessions/running-total.ts';

// Three resumed turns of one conversation as Claude Code reported them: each result carries the total so far.
const reported = [
  { total_cost_usd: 0.0070342, usage: { input_tokens: 2, output_tokens: 3, cache_read_input_tokens: 0, cache_creation_input_tokens: 34541 }, modelUsage: { haiku: { inputTokens: 1175, outputTokens: 17, cacheReadInputTokens: 0, cacheCreationInputTokens: 34541 } } },
  { total_cost_usd: 0.00838299, usage: { input_tokens: 2, output_tokens: 3, cache_read_input_tokens: 29309, cache_creation_input_tokens: 5270 }, modelUsage: { haiku: { inputTokens: 1177, outputTokens: 20, cacheReadInputTokens: 29309, cacheCreationInputTokens: 39811 } } },
  { total_cost_usd: 0.00874283, usage: { input_tokens: 2, output_tokens: 3, cache_read_input_tokens: 34554, cache_creation_input_tokens: 63 }, modelUsage: { haiku: { inputTokens: 1179, outputTokens: 23, cacheReadInputTokens: 63863, cacheCreationInputTokens: 39874 } } },
];

function record(results: object[]): SessionEvent[] {
  const events: SessionEvent[] = [];
  results.forEach((raw, i) => {
    const [body] = mapClaudeMessage({ type: 'result', subtype: 'success', is_error: false, ...raw }, { outputChars: 1000, summaryChars: 200 });
    if (body.kind !== 'result') throw new Error('not a result');
    events.push({ ...ownShare(body, events), seq: i + 1, at: 'x', turn: i + 1 } as SessionEvent);
  });
  return events;
}

describe("a turn's own share of what the runtime reports for the conversation", () => {
  it('adds up to the last running total, not to the sum of the totals, and counts every model call', () => {
    const turns = record(reported).flatMap((e) => (e.kind === 'result' ? [e] : []));
    expect(turns.reduce((n, t) => n + (t.costUsd ?? 0), 0)).toBeCloseTo(0.00874283, 8);
    expect(turns.map((t) => Number((t.costUsd ?? 0).toFixed(8)))).toEqual([0.0070342, 0.00134879, 0.00035984]);
    expect(turns.map((t) => t.usage)).toEqual([
      { input_tokens: 35716, output_tokens: 17, cached_input_tokens: 0 },
      { input_tokens: 34581, output_tokens: 3, cached_input_tokens: 29309 },
      { input_tokens: 34619, output_tokens: 3, cached_input_tokens: 34554 },
    ]);
  });

  it('counts sub-agents, which the main loop figure leaves out', () => {
    const [turn] = record([{ total_cost_usd: 1, usage: { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 100, cache_creation_input_tokens: 0 },
      modelUsage: { main: { inputTokens: 10, outputTokens: 5, cacheReadInputTokens: 100, cacheCreationInputTokens: 0 }, helper: { inputTokens: 40, outputTokens: 20, cacheReadInputTokens: 900, cacheCreationInputTokens: 50 } } }]);
    expect(turn.kind === 'result' && turn.usage).toEqual({ input_tokens: 1100, output_tokens: 25, cached_input_tokens: 1000 });
  });

  it('takes a total that went down as a conversation that began again, and leaves a runtime without a running total alone', () => {
    const turns = record([reported[2], reported[0]]).flatMap((e) => (e.kind === 'result' ? [e] : []));
    expect(turns[1].costUsd).toBe(0.0070342);
    expect(turns[1].usage).toEqual({ input_tokens: 35716, output_tokens: 17, cached_input_tokens: 0 });
    expect(ownShare({ costUsd: 0.5, usage: { input_tokens: 9 } }, [])).toEqual({ costUsd: 0.5, usage: { input_tokens: 9 } });
  });
});
