import { describe, expect, it } from 'vitest';
import { needsYouCount } from '../../web/src/features/inbox/count.ts';

describe('needsYouCount', () => {
  it('counts every listed item when the server sent them all', () => expect(needsYouCount(4, 4, 4)).toBe(4));
  it('adds what the server counts beyond the page it sent', () => expect(needsYouCount(30, 20, 20)).toBe(30));
  it('drops items settled here while their Undo waits', () => expect(needsYouCount(4, 4, 3)).toBe(3));
  it('adds approvals read past the first page, which the server total leaves out', () => expect(needsYouCount(30, 20, 25)).toBe(35));
  it('never goes below zero', () => expect(needsYouCount(0, 2, 0)).toBe(0));
});
