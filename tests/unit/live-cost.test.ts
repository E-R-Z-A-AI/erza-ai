import { describe, expect, it } from 'vitest';
import { claudeCall } from '../../server/src/features/sessions/providers/claude.ts';
import { TurnEstimate } from '../../server/src/features/sessions/live-cost.ts';
import { sameModel } from '../../server/src/features/sessions/model-check.ts';

const price = { inPerM: 10, outPerM: 50, checkedAt: null };
const known = (model: string | undefined) => (model === 'known' ? price : null);

describe('the live estimate of a turn', () => {
  it('prices streamed calls from the table, cache reads at their share, and a repeated call replaces its figure', () => {
    const e = new TurnEstimate(known, 0.1);
    e.report('a', 'known', { input_tokens: 1_000_000, output_tokens: 0 });
    expect(e.usd()).toBeCloseTo(10);
    e.report('a', 'known', { input_tokens: 1_000_000, output_tokens: 100_000, cached_input_tokens: 500_000 });
    e.report('b', 'known', { input_tokens: 0, output_tokens: 20_000 });
    expect(e.usd()).toBeCloseTo(5 + 0.5 + 5 + 1);
  });

  it('is null when any call is for a model without a price', () => {
    const e = new TurnEstimate(known, 0.1);
    e.report('a', 'known', { input_tokens: 10, output_tokens: 10 });
    e.report('b', 'other', { input_tokens: 10, output_tokens: 10 });
    expect(e.usd()).toBeNull();
  });

  it('reads a call from a Claude assistant message', () => {
    const call = claudeCall({ type: 'assistant', message: { id: 'm1', model: 'known', usage: { input_tokens: 5, cache_read_input_tokens: 20, output_tokens: 7 }, content: [] } });
    expect(call).toEqual({ key: 'm1', model: 'known', usage: { input_tokens: 25, output_tokens: 7, cached_input_tokens: 20 } });
    expect(claudeCall({ type: 'user' })).toBeNull();
  });
});

describe('a live estimate that does not fail open', () => {
  const fallback = () => price;
  const tokens = { input_tokens: 1_000_000, output_tokens: 0 };

  it('prices an unpriced call at the fallback rate and skips calls without tokens', () => {
    const e = new TurnEstimate(known, 0.1, fallback);
    e.report('a', 'other', tokens);
    e.report('b', 'known', { input_tokens: 0, output_tokens: 0 });
    e.report('c', undefined, { input_tokens: 0, output_tokens: 0 });
    expect(e.usd()).toBeCloseTo(10);
  });

  it('gives no estimate only when nothing can be priced', () => {
    expect(new TurnEstimate(known, 0.1).usd()).toBeNull();
    expect(new TurnEstimate(known, 0.1, () => null).usd()).toBeNull();
    const e = new TurnEstimate(known, 0.1, () => null);
    e.report('a', 'other', tokens);
    expect(e.usd()).toBeNull();
  });

  it('treats a non-finite total as infinite', () => {
    const e = new TurnEstimate(known, 0.1);
    e.report('a', 'known', { input_tokens: Infinity, output_tokens: 1 });
    expect(e.usd()).toBe(Infinity);
  });

  it('drops negative and non-finite usage and keys anonymous messages apart', () => {
    const call = (usage: object) => claudeCall({ type: 'assistant', message: { model: 'known', usage, content: [] } });
    expect(call({ input_tokens: -5, output_tokens: NaN })).toBeNull();
    expect(call({ input_tokens: 5, output_tokens: Infinity })?.usage).toEqual({ input_tokens: 5, output_tokens: 0 });
    expect(call({ input_tokens: 1 })?.key).not.toBe(call({ input_tokens: 1 })?.key);
  });

  it('does not match an empty or very short model to a catalog entry', () => {
    expect(sameModel('claude-opus-4', '')).toBe(false);
    expect(sameModel('claude-opus-4', 'o')).toBe(false);
    expect(sameModel('claude-opus-4', 'claude-opus-4-20250101')).toBe(true);
  });
});
