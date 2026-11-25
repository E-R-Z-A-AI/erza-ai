import { afterEach, expect, it } from 'vitest';
import type { ApprovalCard } from '../../contracts/inbox.ts';
import { ApprovalAnswers } from '../../server/src/features/approval-channels/answers.ts';
import { ApprovalDispatcher } from '../../server/src/features/approval-channels/dispatcher.ts';
import { SentLog } from '../../server/src/features/approval-channels/sent-log.ts';
import { ActionTokens } from '../../server/src/features/approval-channels/tokens.ts';
import { RateLimiter } from '../../server/src/shared/rate-limit.ts';
import { Store } from '../../server/src/shared/store.ts';
import { removeTree, tempDir } from '../support/fixture.ts';

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) removeTree(d); });

const card = (dueAt: number | null): ApprovalCard => ({
  runId: 'r1', interruptId: 'i1', workflowId: 'w1', workflowName: 'Weekly note', step: 'ask', question: 'Send it?', why: 'waits', preview: '', onApprove: 'goes on', onReject: 'stops',
  risk: null, dueAt, since: 'then', canNote: true, remember: null,
});

it('reminds once, shortly before the deadline, and never for an approval without one', async () => {
  const dir = tempDir('approvals'); dirs.push(dir);
  const store = new Store(dir);
  const tokens = new ActionTokens(store);
  const clock = { t: 1_000_000 };
  const out: string[] = [];
  const channel = { id: 'telegram', ready: async () => true, send: async () => '1:1', notice: async (text: string) => { out.push(text); }, settle: async () => {} };
  const answers = new ApprovalAnswers({ channel: 'telegram', tokens, enabled: () => true, allowed: () => null, open: async () => null, decide: async () => {}, audit: () => {}, limiter: new RateLimiter({ perMinute: 1, burst: 1, maxKeys: 1 }), tokenMaxMs: 1000, confirmMs: 1000 });
  const open = [card(clock.t + 600_000)];
  const d = new ApprovalDispatcher({ channel, answers, tokens, sent: new SentLog(store), open: async () => open, outcome: async () => '', allowed: () => true, maxPending: 5, perWorkflowPerMin: 100, remindBeforeMs: 120_000, audit: () => {}, warn: () => {}, now: () => clock.t });
  await d.sync();
  expect(out).toEqual([]);
  clock.t += 400_000;
  await d.sync();
  expect(out).toEqual([]);
  clock.t += 100_000;
  await d.sync();
  await d.sync();
  expect(out).toHaveLength(1);
  expect(out[0]).toContain('Weekly note: ask closes in about 2 min');
  open[0] = { ...card(null), interruptId: 'i2' };
  await d.sync();
  expect(out).toHaveLength(1);
});

it('does not remind again after a restart inside the window', async () => {
  const dir = tempDir('approvals'); dirs.push(dir);
  const store = new Store(dir);
  const tokens = new ActionTokens(store);
  const out: string[] = [];
  const channel = { id: 'telegram', ready: async () => true, send: async () => '1:1', notice: async (text: string) => { out.push(text); }, settle: async () => {} };
  const answers = new ApprovalAnswers({ channel: 'telegram', tokens, enabled: () => true, allowed: () => null, open: async () => null, decide: async () => {}, audit: () => {}, limiter: new RateLimiter({ perMinute: 1, burst: 1, maxKeys: 1 }), tokenMaxMs: 1000, confirmMs: 1000 });
  const open = [card(1_050_000)];
  const make = () => new ApprovalDispatcher({ channel, answers, tokens, sent: new SentLog(store), open: async () => open, outcome: async () => '', allowed: () => true, maxPending: 5, perWorkflowPerMin: 100, remindBeforeMs: 120_000, audit: () => {}, warn: () => {}, now: () => 1_000_000 });
  await make().sync();
  await make().sync();
  expect(out).toHaveLength(1);
});
