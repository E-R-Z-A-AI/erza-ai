import { describe, expect, it } from 'vitest';
import { anchorAt, locate } from '../../web/src/features/artifacts/review/anchor.ts';

const DOC = [
  '# Vendors', '', 'Intro paragraph about how we compare vendors for the card project.', '',
  'Vendor B is the best fit: the lowest fees for card payments.', '',
  'Refunds take ten days and are paid to the original card.', '',
  'Support is available on weekdays from nine to five.', '',
].join('\n');
const QUOTE = 'the lowest fees for card payments';
const a = anchorAt(DOC, DOC.indexOf(QUOTE), DOC.indexOf(QUOTE) + QUOTE.length, 24);
const states = (edited: string) => locate(edited, a).state;

describe('a passage the agent deleted', () => {
  it('is gone when only the sentence is removed', () => {
    expect(states(DOC.replace('Vendor B is the best fit: the lowest fees for card payments.\n\n', ''))).toBe('gone');
  });

  it('is gone when the whole paragraph is removed with the one before it left alone', () => {
    expect(states(DOC.replace('Vendor B is the best fit: the lowest fees for card payments.\n\n', ''))).toBe('gone');
  });

  it('is gone when just the quoted words are cut from the sentence', () => {
    expect(states(DOC.replace(QUOTE, ''))).toBe('gone');
  });

  it('is gone when the next paragraph was reworded at the same time', () => {
    const edited = DOC.replace('Vendor B is the best fit: the lowest fees for card payments.\n\n', '').replace('Support is available', 'Help is offered');
    expect(states(edited)).toBe('gone');
  });

  it('is gone when the paragraph before it was removed too', () => {
    const edited = DOC.replace(/Intro paragraph[^\n]*\n\nVendor B is the best fit[^\n]*\n\n/, '');
    expect(states(edited)).toBe('gone');
  });

  it('is gone when it was the last thing in the file', () => {
    const doc = 'Intro.\n\nWe pick vendor B for the lowest fees for card payments';
    const q = 'the lowest fees for card payments';
    const anchor = anchorAt(doc, doc.indexOf(q), doc.length, 24);
    expect(locate('Intro.\n\nWe pick vendor B for ', anchor).state).toBe('gone');
    expect(locate('Intro.\n\nWe pick vendor', anchor).state).toBe('gone');
  });

  it('stays lost when the passage and the text around it are all gone', () => {
    expect(states(DOC.replace(/Vendor B is the best fit.*\n\nRefunds take[^\n]*\n\n/, ''))).toBe('lost');
  });

  it('stays lost when the file is something else entirely', () => {
    expect(states('Nothing in common.\n')).toBe('lost');
  });
});
