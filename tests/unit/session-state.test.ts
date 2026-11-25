import { expect, it } from 'vitest';
import { endedUnanswered, isRunningSession, isWaitingSession } from '../../contracts/api.ts';
import { sessionLook } from '../../web/src/shared/status.ts';

it('a chat waiting for a decision is waiting, not running; one with nothing pending runs', () => {
  expect(isWaitingSession({ status: 'awaiting-approval' })).toBe(true);
  expect(isRunningSession({ status: 'awaiting-approval' })).toBe(false);
  expect(isWaitingSession({ status: 'running', pendingApprovals: 1 })).toBe(true);
  expect(isRunningSession({ status: 'running', pendingApprovals: 0 })).toBe(true);
  expect(isWaitingSession({ status: 'completed', pendingApprovals: 1 })).toBe(false);
});

it('a finished chat whose last turn had an approval expire reads as one problem state, not Completed', () => {
  const ev = (turn: number, state: string) => ({ kind: 'approval', turn, state });
  expect(endedUnanswered({ status: 'completed', turn: 2, events: [ev(2, 'expired')] })).toBe(true);
  expect(endedUnanswered({ status: 'completed', turn: 2, events: [ev(1, 'expired'), ev(2, 'allowed')] })).toBe(false);
  expect(endedUnanswered({ status: 'failed', turn: 1, events: [ev(1, 'expired')] })).toBe(false);
  expect(sessionLook('completed', null, true).label).toBe('Ended with a problem');
  expect(sessionLook('completed', null, false).label).toBe('Completed');
});
