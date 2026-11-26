import { describe, expect, it, vi } from 'vitest';
import type { TurnContext } from '../../server/src/features/sessions/index.ts';
import { createClaudeProvider } from '../../server/src/features/sessions/providers/claude.ts';
import { passEnv } from '../support/pass-env.ts';
import { removeTree, tempDir } from '../support/fixture.ts';

const sdk = { closed: 0 };
const result = { type: 'result', subtype: 'success', is_error: false, result: 'done', num_turns: 1, duration_ms: 1, total_cost_usd: 0, usage: { input_tokens: 0, output_tokens: 0 } };
// A turn that gives its final answer and then never ends, as a Stop hook that reopened it can leave Claude Code.
vi.mock('@anthropic-ai/claude-agent-sdk', () => ({
  query: () => ({
    interrupt: async () => {}, close: () => {},
    [Symbol.asyncIterator]() {
      let sent = false;
      return {
        next: () => (sent ? new Promise(() => {}) : (sent = true, Promise.resolve({ value: result, done: false }))),
        return: async () => { sdk.closed++; return { value: undefined, done: true }; },
      };
    },
  }),
}));

const turn = (afterResultMs?: number) => {
  const root = tempDir('after-result');
  const events: { kind: string; text?: string }[] = [];
  const ctx = { root, prompt: 'hi', mode: 'default', resume: null, mcpServers: [], signal: new AbortController().signal, emit: (e: { kind: string; text?: string }) => events.push(e), requestApproval: async () => ({ allow: true, reason: '' }) } as unknown as TurnContext;
  const p = createClaudeProvider({ agentEnv: passEnv, executable: () => null, model: null, limits: { outputChars: 4_000, summaryChars: 400 }, listTimeoutMs: 1_000, stopGraceMs: 200, ...(afterResultMs ? { afterResultMs } : {}) } as never);
  return { run: p.runTurn(ctx).finally(() => removeTree(root)), events };
};

describe('a Claude turn that stays silent after its final answer', () => {
  it('is closed after the configured quiet time, and the answer is kept', async () => {
    const t = turn(50);
    await t.run;
    expect(t.events.some((e) => e.kind === 'result')).toBe(true);
    expect(t.events.find((e) => e.kind === 'log' && e.text?.includes('after its final answer'))).toBeTruthy();
    expect(sdk.closed).toBe(1);
  });

  it('waits as before when no quiet time is set', async () => {
    const t = turn();
    const settled = await Promise.race([t.run.then(() => 'ended'), new Promise((r) => setTimeout(() => r('still open'), 200))]);
    expect(settled).toBe('still open');
  });
});
