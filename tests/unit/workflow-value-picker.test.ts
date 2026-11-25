import { describe, expect, it } from 'vitest';
import type { CanvasNote } from '../../contracts/workflows.ts';
import { insertAt, insertValue, pickable, preview, show } from '../../web/src/features/workflows/details/valuePicker.ts';
import { addNote, dropNotes, isNoteId, patchNote, tintOf } from '../../web/src/features/workflows/notes/notes.ts';
import { isPlaceholder, needsModel } from '../../web/src/features/workflows/templates/placeholders.ts';

const SIZE = { w: 200, h: 100 };
const run = { input: { topic: 'refunds', count: 3 }, values: { draft: 'Hello', score: 8, review: { ok: true, notes: ['a'] } } };

describe('the value picker', () => {
  const upstream = [{ key: 'draft', type: 'text' as const, from: 'write' }, { key: 'score', type: 'number' as const, from: 'rate' }];

  it('lists what earlier steps keep, then the run inputs, each with its value from the run', () => {
    const list = pickable(upstream, { topic: { type: 'string' }, count: { type: 'integer' } }, run);
    expect(list.map((p) => p.ref)).toEqual(['state.draft', 'state.score', 'inputs.topic', 'inputs.count']);
    expect(list.map((p) => p.sample)).toEqual(['Hello', 8, 'refunds', 3]);
    expect(list[3]).toMatchObject({ kind: 'input', type: 'number', from: null });
  });

  it('has no sample when no run is on screen', () => {
    expect(pickable(upstream, {}, null).every((p) => p.sample === undefined)).toBe(true);
  });
});

describe('the live preview', () => {
  it('reads a state or input path from the run, however deep', () => {
    expect(preview('state.draft', run)).toEqual({ kind: 'value', value: 'Hello' });
    expect(preview('state.review.ok', run)).toEqual({ kind: 'value', value: true });
    expect(preview('inputs.topic', run)).toEqual({ kind: 'value', value: 'refunds' });
  });

  it('shows a literal, and text joined with a plus outside quotes', () => {
    expect(preview('"billing"', run)).toEqual({ kind: 'value', value: 'billing' });
    expect(preview('state.draft + " world"', run)).toEqual({ kind: 'value', value: 'Hello world' });
    expect(preview('"a + b"', run)).toEqual({ kind: 'value', value: 'a + b' });
    expect(preview('state.score + 2', run)).toEqual({ kind: 'value', value: 10 });
    expect(preview('state.draft + state.score', run)).toEqual({ kind: 'value', value: 'Hello8' });
  });

  it('says why it cannot show a value, and never guesses', () => {
    expect(preview('state.draft', null)).toMatchObject({ kind: 'none', why: expect.stringContaining('Run the test') });
    expect(preview('state.missing', run)).toMatchObject({ kind: 'none', why: expect.stringContaining('no value') });
    expect(preview('size(state.draft) > 2', run)).toMatchObject({ kind: 'none', why: expect.stringContaining('single value') });
    expect(preview('  ', run)).toMatchObject({ kind: 'none' });
  });

  it('shortens a long value and shows structures as JSON', () => {
    expect(show('x'.repeat(10), 4)).toBe('xxxx…');
    expect(show({ a: 1 }, 100)).toBe('{\n  "a": 1\n}');
  });
});

describe('inserting a value', () => {
  it('replaces the selection and puts the caret after the value', () => {
    expect(insertAt('a == b', 0, 1, 'state.x')).toEqual({ next: 'state.x == b', caret: 7 });
    expect(insertAt('abc', 3, 3, '!')).toEqual({ next: 'abc!', caret: 4 });
  });
});

describe('sticky notes', () => {
  it('add with a fresh id, change one note, and drop several', () => {
    const one = addNote([], { x: 10, y: 20 }, SIZE);
    const two = addNote(one, { x: 0, y: 0 }, SIZE);
    expect(two.map((n) => n.id)).toEqual(['n1', 'n2']);
    const edited = patchNote(two, 'n2', { text: 'Check the limit', color: 'blue' });
    expect(edited[1]).toMatchObject({ text: 'Check the limit', color: 'blue' });
    expect(edited[0]).toBe(two[0]);
    expect(dropNotes(edited, ['n1']).map((n: CanvasNote) => n.id)).toEqual(['n2']);
    expect(addNote(dropNotes(two, ['n1']), { x: 0, y: 0 }, SIZE).map((n) => n.id)).toEqual(['n2', 'n3']);
  });

  it('tell a note from a step, and fall back to the first colour', () => {
    expect(isNoteId('note:n1')).toBe(true);
    expect(isNoteId('classify')).toBe(false);
    expect(tintOf('unknown')).toBe(tintOf('yellow'));
  });
});

describe('the model placeholder of a template', () => {
  it('is recognised with or without spaces, and only for the profile', () => {
    expect(isPlaceholder('{{profile}}')).toBe(true);
    expect(isPlaceholder('{{ profile }}')).toBe(true);
    expect(isPlaceholder('{{secret.X}}')).toBe(false);
    expect(isPlaceholder('claude-fast')).toBe(false);
    expect(needsModel({ profileId: '{{profile}}', prompt: 'x' })).toBe(true);
    expect(needsModel({ profileId: 'p1' })).toBe(false);
    expect(needsModel(null)).toBe(false);
  });
});

describe('inserting a value into an expression', () => {
  it('replaces an empty literal and joins later values with +', () => {
    const a = insertValue('""', 2, 2, 'state.hits');
    expect(a.next).toBe('state.hits');
    const b = insertValue(a.next, a.caret, a.caret, 'state.brief');
    expect(b.next).toBe('state.hits + state.brief');
    expect(insertValue("''", 1, 1, 'inputs.topic').next).toBe('inputs.topic');
    expect(insertValue('', 0, 0, 'inputs.topic').next).toBe('inputs.topic');
  });

  it('does not double a joiner', () => {
    expect(insertValue('"a" +', 5, 5, 'state.x').next).toBe('"a" +state.x');
    expect(insertValue('f(', 2, 2, 'state.x').next).toBe('f(state.x');
    expect(insertValue('+ b', 0, 0, 'state.x').next).toBe('state.x+ b');
  });

  it('joins on both sides in the middle of text', () => {
    expect(insertValue('"a" "b"', 4, 4, 'state.x').next).toBe('"a" + state.x + "b"');
  });
});
