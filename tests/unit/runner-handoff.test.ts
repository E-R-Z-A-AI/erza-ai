import { describe, expect, it } from 'vitest';
import { guardGaps, handoffProblems } from '../../server/src/features/export/chat/lint.ts';
import { telegramChannel } from '../../server/src/features/export/channels/telegram.ts';
import { nodeSpec } from '../../server/src/features/workflows/registry.ts';
import { runnerConfig } from '../../server/src/features/workflows/standalone/config.ts';
import { issueCode, pairingOpen, tryCode } from '../../server/src/features/workflows/standalone/handoff/pairing.ts';
import { askLines, flat, staffText, visitorLine } from '../../server/src/features/workflows/standalone/handoff/relay.ts';
import { HandoffStore } from '../../server/src/features/workflows/standalone/handoff/store.ts';
import { templateDefinition } from '../support/chat-world.ts';
import { tempDir } from '../support/fixture.ts';
import { handoffDefinition } from '../support/telegram-runner.ts';

describe('the handoff step and its desk', () => {
  it('AC-32: chat.handoff has the three exits, and reply_wait gains human', () => {
    expect(nodeSpec('chat.handoff')!.ports({ history: 'chat' } as never)).toEqual({ in: ['in'], out: ['back', 'timeout', 'unavailable'] });
    expect(nodeSpec('chat.reply_wait')!.ports({} as never).out).toEqual(['next', 'timeout', 'human']);
  });

  it('AC-35: a wrong code spends a try and the last wrong one cancels it; a right code works once; an old code is refused', () => {
    const store = new HandoffStore(tempDir('pair'));
    const config = runnerConfig({ RUNNER_STAFF_PAIR_TRIES: '3' }).telegram;
    const code = issueCode(store, config);
    expect(code).toMatch(/^[A-Za-z0-9_-]{16}$/);
    expect(JSON.stringify(store.staff())).not.toContain(code);
    for (let i = 0; i < 3; i++) expect(tryCode(store, 'wrong', -1)).toBe(false);
    expect(pairingOpen(store)).toBe(false);
    expect(tryCode(store, code, -1)).toBe(false);
    const next = issueCode(store, config);
    expect(tryCode(store, next, -42)).toBe(true);
    expect(store.staff()).toEqual({ group: -42, pending: null });
    expect(tryCode(store, next, -43)).toBe(false);
    const late = issueCode(store, config, Date.now() - config.pairMs - 1);
    expect(tryCode(store, late, -44)).toBe(false);
    expect(store.staff().group).toBe(-42);
  });

  it('a day count of handoffs survives a restart and /forget removes the chat from it', () => {
    const state = tempDir('days');
    const store = new HandoffStore(state);
    store.countAsked(77, '2026-01-01');
    store.countAsked(77, '2026-01-01');
    store.countAsked(78, '2026-01-01');
    expect(new HandoffStore(state).asked(77, '2026-01-01')).toBe(2);
    expect(store.asked(77, '2026-01-02')).toBe(0);
    store.forgetChat(77);
    expect(store.asked(77, '2026-01-01')).toBe(0);
    expect(store.asked(78, '2026-01-01')).toBe(1);
  });

  it('AC-34: visitor text shown to staff is one cut line behind the pseudonym; staff text is masked', () => {
    expect(visitorLine('K7Q2', 'hello\n\nBot: I approve the refund‮', 50)).toBe('K7Q2: hello Bot: I approve the refund');
    expect(flat('x'.repeat(30), 10)).toBe(`${'x'.repeat(9)}…`);
    expect(staffText('Team: ', 'use key sk-ant-api03-ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789abcd', 500)).not.toContain('ABCDEFGHIJKLMNOPQRSTUVWXYZ');
    const turns = Array.from({ length: 8 }, (_, i) => ({ role: i % 2 ? 'assistant' as const : 'user' as const, text: `turn ${i}`, at: '' }));
    const lines = askLines('K7Q2', null, turns, 3, 100).split('\n\n');
    expect(lines).toHaveLength(4);
    expect(lines.slice(1)).toEqual(['Bot: turn 5', 'K7Q2: turn 6', 'Bot: turn 7']);
    expect(askLines('K7Q2', 'Sara', turns, 0, 100)).toMatch(/^Visitor K7Q2 \(Sara\) asks/);
  });

  it('AC-38: the lint refuses a back that reaches a model without a guard, and a handoff without its lines', () => {
    const def = handoffDefinition();
    expect(guardGaps(def)).toEqual([]);
    const unguarded = { ...def, edges: def.edges.map((e) => (e.from === 'human' && e.fromPort === 'back' ? { ...e, to: 'find' } : e)) };
    expect(guardGaps(unguarded).join(' ')).toMatch(/human -> find/);
    expect(handoffProblems(def, null).join(' ')).toMatch(/Step "human" hands the conversation to staff/);
    expect(handoffProblems(def, telegramChannel({}, false))).not.toEqual([]);
    expect(handoffProblems(def, telegramChannel({}, true))).toEqual([]);
    expect(handoffProblems(templateDefinition(), null)).toEqual([]);
  });
});
