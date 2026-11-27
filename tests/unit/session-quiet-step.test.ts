import { expect, test } from 'vitest';
import { isQuietStep } from '../../contracts/sessions.ts';

test('a workflow step session is quiet unless it waits for an answer', () => {
  expect(isQuietStep({ origin: 'workflow', status: 'running', pendingApprovals: 0 })).toBe(true);
  expect(isQuietStep({ origin: 'workflow', status: 'running', pendingApprovals: 1 })).toBe(false);
  expect(isQuietStep({ origin: 'workflow', status: 'awaiting-approval', pendingApprovals: 0 })).toBe(false);
  expect(isQuietStep({ status: 'running', pendingApprovals: 0 })).toBe(false);
});
