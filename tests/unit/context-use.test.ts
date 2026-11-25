import { describe, expect, it } from 'vitest';
import { claudeContextUsed, withContext } from '../../server/src/features/sessions/providers/claude.ts';

const result = { kind: 'result' as const, ok: true, subtype: 'success' };

describe('how full the context is after a Claude turn', () => {
  it('reads the main loop’s last call, cache included, and skips a sub-agent’s', () => {
    expect(claudeContextUsed({ type: 'assistant', parent_tool_use_id: null, message: { usage: { input_tokens: 10, cache_read_input_tokens: 90_000, cache_creation_input_tokens: 5_000, output_tokens: 2_000 } } })).toBe(97_010);
    expect(claudeContextUsed({ type: 'assistant', parent_tool_use_id: 'tool-1', message: { usage: { input_tokens: 10, output_tokens: 1 } } })).toBeNull();
    expect(claudeContextUsed({ type: 'user' })).toBeNull();
  });
  it('puts the model window on the result, and nothing when either number is missing', () => {
    expect(withContext(result, 140_000, { modelUsage: { a: { contextWindow: 200_000 }, b: { contextWindow: 100_000 } } })).toMatchObject({ context: { used: 140_000, window: 200_000 } });
    expect(withContext(result, null, { modelUsage: { a: { contextWindow: 200_000 } } })).not.toHaveProperty('context');
    expect(withContext(result, 140_000, {})).not.toHaveProperty('context');
  });
});
