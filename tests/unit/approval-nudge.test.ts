import { expect, it } from 'vitest';
import type { InboxItem } from '../../contracts/api.ts';
import { approvalToast, newNudgeState, nudges, timeLeft, waitingOf } from '../../web/src/features/home/nudge.ts';

const item = (id: string, dueAt?: number, extra: Partial<InboxItem> = {}) => ({ id, kind: 'approval', title: id, detail: 'd', ...(dueAt ? { dueAt } : {}), ...extra }) as unknown as InboxItem;
const MIN = 60_000;

it('announces an approval once, reminds once inside the window, and forgets one that closed', () => {
  const state = newNudgeState();
  const now = 1_000_000;
  const open = waitingOf([item('approval:s:1', now + 10 * MIN), item('unreviewed:p')]);
  expect(open.map((w) => w.id)).toEqual(['approval:s:1']);
  expect(nudges(open, state, now, 2 * MIN)).toMatchObject({ opened: [{ id: 'approval:s:1' }], remind: [] });
  expect(nudges(open, state, now + 5 * MIN, 2 * MIN).remind).toEqual([]);
  expect(nudges(open, state, now + 8.5 * MIN, 2 * MIN).remind).toHaveLength(1);
  expect(nudges(open, state, now + 9 * MIN, 2 * MIN)).toEqual({ opened: [], remind: [] });
  nudges([], state, now + 9 * MIN, 2 * MIN);
  expect(nudges(open, state, now + 9 * MIN, 2 * MIN).opened).toHaveLength(1);
});

it('does not announce twice an approval first seen already inside the window, and never nudges past the deadline', () => {
  const state = newNudgeState();
  const now = 1_000_000;
  const late = waitingOf([item('approval:s:2', now + MIN)]);
  expect(nudges(late, state, now, 2 * MIN)).toMatchObject({ opened: [{}], remind: [] });
  expect(nudges(late, state, now + 30_000, 2 * MIN).remind).toEqual([]);
  const none = waitingOf([item('approval:s:3')]);
  expect(nudges(none, state, now + 99 * MIN, 2 * MIN).remind).toEqual([]);
  expect(timeLeft(90_000)).toBe('about 2 minutes');
  expect(timeLeft(30_000)).toBe('under a minute');
});

it('says every waiting approval in one toast, and a reminder before the tally', () => {
  const now = 1_000_000;
  const [a, b] = waitingOf([item('approval:s:a', now + 10 * MIN), item('approval:s:b', now + MIN)]);
  expect(approvalToast([], [], now)).toBeNull();
  expect(approvalToast([a], [], now)).toMatchObject({ title: 'Waiting for your approval', detail: 'approval:s:a', one: a });
  expect(approvalToast([a, b], [], now)).toMatchObject({ title: '2 need you', detail: 'approval:s:a, approval:s:b', one: null });
  expect(approvalToast([a, b], [b], now)).toMatchObject({ title: 'Approval closing soon', detail: 'approval:s:b: denied in under a minute unless you answer.', one: null });
});

it('names a workflow approval by its workflow and step kind, never by the step id', () => {
  const approval = { workflowName: 'Weekly note', step: 'ask', stepType: 'human.approval' };
  expect(waitingOf([item('workflow-approval:i1', undefined, { title: 'Weekly note: ask', approval } as Partial<InboxItem>)])[0].title).toBe('Weekly note: Ask for approval');
  expect(waitingOf([item('workflow-approval:i2', undefined, { title: 'Weekly note: ask', approval: { ...approval, stepType: null } } as Partial<InboxItem>)])[0].title).toBe('Weekly note');
});
