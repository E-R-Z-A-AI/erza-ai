import { PassThrough } from 'node:stream';
import { expect, it, vi } from 'vitest';
import type { TurnContext } from '../../server/src/features/sessions/index.ts';
import { createClaudeProvider } from '../../server/src/features/sessions/providers/claude.ts';
import { SandboxedProcess, type MxcChild } from '../../server/src/features/sandbox/mxc-process.ts';
import { passEnv } from '../support/pass-env.ts';
import { removeTree, tempDir } from '../support/fixture.ts';

const result = { type: 'result', subtype: 'success', is_error: false, result: 'done', num_turns: 1, duration_ms: 1, total_cost_usd: 0, usage: { input_tokens: 0, output_tokens: 0 } };
const idle = { type: 'system', subtype: 'session_state_changed', state: 'idle' };
let proc: SandboxedProcess | null = null;
const killed = { count: 0 };

// Claude Code answers, reports idle, and the container never exits.
vi.mock('@anthropic-ai/claude-agent-sdk', () => ({
  query: ({ options }: { options: { abortController: AbortController; spawnClaudeCodeProcess: (o: unknown) => SandboxedProcess } }) => {
    proc = options.spawnClaudeCodeProcess({ signal: options.abortController.signal, command: 'claude', args: [], env: {} });
    return {
      interrupt: async () => {}, close: () => {},
      [Symbol.asyncIterator]() {
        const queue = [result, idle];
        return { next: () => (queue.length ? Promise.resolve({ value: queue.shift(), done: false }) : new Promise(() => {})), return: async () => ({ value: undefined, done: true }) };
      },
    };
  },
}));

it('a sandboxed turn whose container never exits after the answer settles, keeps the answer and kills the container', async () => {
  const child: MxcChild = { id: 7, standardInput: new PassThrough(), standardOutput: new PassThrough(), standardError: new PassThrough(), wait: () => new Promise(() => {}), kill: () => { killed.count++; }, dispose() {} };
  const root = tempDir('after-result-sandbox');
  const events: { kind: string; text?: string }[] = [];
  const sandbox = { claude: { instructions: '', disallowedTools: [], spawn: (o: { signal?: AbortSignal }) => { const pr = new SandboxedProcess(Promise.resolve(child)); o.signal?.addEventListener('abort', () => pr.kill(), { once: true }); return pr; } } };
  const ctx = { root, prompt: 'hi', mode: 'default', resume: null, mcpServers: [], sandbox, signal: new AbortController().signal, emit: (e: { kind: string; text?: string }) => events.push(e), requestApproval: async () => ({ allow: true, reason: '' }) } as unknown as TurnContext;
  const p = createClaudeProvider({ agentEnv: passEnv, executable: () => null, model: null, limits: { outputChars: 4_000, summaryChars: 400 }, listTimeoutMs: 1_000, stopGraceMs: 200, afterResultMs: 50 } as never);
  await Promise.race([p.runTurn(ctx), new Promise((_, no) => setTimeout(() => no(new Error('turn did not settle')), 3_000))]).finally(() => removeTree(root));
  expect(events.some((e) => e.kind === 'result')).toBe(true);
  expect(events.filter((e) => e.kind === 'log' && e.text?.includes('after its final answer'))).toHaveLength(1);
  expect(events.some((e) => e.kind === 'error')).toBe(false);
  expect(killed.count).toBe(1);
  expect(proc).not.toBeNull();
});
