import { describe, expect, it } from 'vitest';
import { distinctTail } from '../../web/src/shared/distinct.ts';

describe('distinctTail', () => {
  const titles = ['Dnaara MVP feedback, 14 Nov: "Add National Address"', 'Dnaara MVP feedback, 14 Nov: "Email invites broken"', 'Deep check of the app'];
  it('shows where alike titles differ, cut back to a word', () => {
    expect(distinctTail(titles[0], titles, 24)).toBe('…"Add National Address"');
    expect(distinctTail(titles[1], titles, 24)).toBe('…"Email invites broken"');
  });
  it('keeps a title whole when no other starts the same way', () => {
    expect(distinctTail(titles[2], titles, 24)).toBe('Deep check of the app');
  });
});
