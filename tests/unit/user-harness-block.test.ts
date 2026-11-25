import { describe, expect, it } from 'vitest';
import { blockState, END, renderBlock, START, withBlock, withoutBlock } from '../../server/src/features/user-harness/block.ts';

const NAME = 'erza';

describe('the marked block in the user instructions file', () => {
  it('creates the block in an empty file and removes it again', () => {
    const made = withBlock('', NAME);
    expect(made).toBe(`${renderBlock(NAME)}\n`);
    expect(blockState(made, NAME)).toBe('present');
    expect(withoutBlock(made)).toBe('');
  });

  it('keeps every other byte, including CRLF line endings, and restores the file on removal', () => {
    const original = '# Mine\r\n\r\nUse tabs.\r\n';
    const made = withBlock(original, NAME);
    expect(made.startsWith(original)).toBe(true);
    expect(made.replace(/\r\n/g, '')).not.toContain('\n');
    expect(withoutBlock(made)).toBe(original);
  });

  it('is idempotent and replaces an edited block in place between untouched text', () => {
    const once = withBlock('top\n', NAME);
    expect(withBlock(once, NAME)).toBe(once);
    const edited = once.replace('call `list_projects` first', 'do whatever');
    expect(blockState(edited, NAME)).toBe('changed');
    expect(withBlock(`before\n${edited}after\n`, NAME)).toBe(`before\n${once}after\n`);
  });

  it('adds the missing final line break and still removes cleanly around text after the block', () => {
    const made = withBlock('no newline', NAME);
    expect(made.startsWith('no newline\n\n<!--')).toBe(true);
    expect(withoutBlock(`a\n\n${renderBlock(NAME)}\nb\n`)).toBe('a\nb\n');
  });

  it('names the state: absent, present, changed, unbalanced', () => {
    expect(blockState('plain\n', NAME)).toBe('absent');
    expect(blockState(withBlock('', NAME), NAME)).toBe('present');
    expect(blockState(withBlock('', 'other'), NAME)).toBe('changed');
  });

  it('refuses to act when the markers are not one balanced pair', () => {
    for (const text of [`${START}\nx\n`, `x\n${END}\n`, `${END}\n${START}\n`, `${START}${END}\n${START}${END}\n`]) {
      expect(blockState(text, NAME)).toBe('unbalanced');
      expect(() => withBlock(text, NAME)).toThrow(/balanced/);
      expect(() => withoutBlock(text)).toThrow(/balanced/);
    }
  });
});
