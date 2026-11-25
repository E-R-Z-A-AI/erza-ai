import { expect, test } from 'vitest';
import { isQuietStep } from '../../contracts/sessions.ts';

test('a workflow step session is quiet unless it waits for an answer', () => {
  expect(isQuietStep({ origin: 'workflow', pendingApprovals: 0 })).toBe(true);
  expect(isQuietStep({ origin: 'workflow', pendingApprovals: 1 })).toBe(false);
  expect(isQuietStep({ pendingApprovals: 0 })).toBe(false);
});
