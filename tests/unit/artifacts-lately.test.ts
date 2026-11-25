import { describe, expect, it } from 'vitest';
import type { OutputFile, OutputTurn } from '../../contracts/api.ts';
import { changed, openable, sessionBlocks, step, tally, turnOf } from '../../web/src/features/artifacts/lately.ts';
import { diffHunks, inlineSides } from '../../web/src/features/artifacts/preview/diffRows.ts';
import { parseDelimited } from '../../web/src/features/artifacts/preview/csv.ts';

const file = (path: string, change: OutputFile['change'] = 'new', more: Partial<OutputFile> = {}): OutputFile =>
  ({ path, change, artifact: { path, bytes: 1, modifiedAt: '2026-01-01T00:00:00Z', type: 'md', previewable: true, origin: { kind: 'agent', session: null, tool: null } }, observed: false, edited: false, sensitive: false, ...more });
const turn = (sessionId: string, n: number, files: OutputFile[]): OutputTurn =>
  ({ sessionId, title: `Session ${sessionId}`, status: 'completed', turn: n, asked: 'x', seq: n, at: `2026-01-0${n}T00:00:00Z`, point: null, files });

describe('outputs grouped by session and turn', () => {
  const turns = [turn('a', 3, [file('a3.md')]), turn('b', 2, [file('b2.md')]), turn('a', 1, [file('a1.md'), file('a1b.md', 'deleted', { artifact: null })])];

  it('keeps a session together, placed where its newest turn is, turns newest first', () => {
    const blocks = sessionBlocks(turns);
    expect(blocks.map((b) => [b.sessionId, b.turns.map((t) => t.turn)])).toEqual([['a', [3, 1]], ['b', [2]]]);
    expect(blocks[0].at).toBe(turns[0].at);
  });

  it('lists only files that exist, in the order shown, and steps through them', () => {
    const list = openable(sessionBlocks(turns));
    expect(list.map((o) => o.path)).toEqual(['a3.md', 'a1.md', 'b2.md']);
    expect(step(list, 'a3.md', 1)?.path).toBe('a1.md');
    expect(step(list, 'a3.md', -1)).toBeNull();
    expect(step(list, null, 1)?.path).toBe('a3.md');
    expect(step(list, null, -1)?.path).toBe('b2.md');
    expect(step([], 'x', 1)).toBeNull();
  });

  it('finds the turn that last wrote a file', () => {
    expect(turnOf(turns, 'b2.md')?.sessionId).toBe('b');
    expect(turnOf(turns, 'none.md')).toBeNull();
  });

  it('counts what a turn did, observed files apart from compared ones', () => {
    expect(tally([file('1'), file('2'), file('3', 'changed'), file('4', 'same', { observed: true })])).toEqual([['new', 2], ['changed', 1], ['observed', 1]]);
    expect(changed(file('x', 'same'))).toBe(false);
    expect(changed(file('x', 'deleted'))).toBe(true);
  });
});

describe('diff rows', () => {
  const DIFF = ['--- a/x', '+++ b/x', '@@ -1,4 +1,5 @@ heading', ' keep', '-old one', '-old two', '+new one', '+new two', '+new three', ' tail', '\\ No newline at end of file'].join('\n');

  it('pairs a removed run with the added run that replaced it, line by line', () => {
    const [h] = diffHunks(DIFF);
    expect(h.header).toBe('heading');
    expect(h.rows.map((r) => [r.left?.text ?? null, r.right?.text ?? null])).toEqual([['keep', 'keep'], ['old one', 'new one'], ['old two', 'new two'], [null, 'new three'], ['tail', 'tail']]);
    expect(h.rows[1].left).toMatchObject({ n: 2, kind: 'removed' });
    expect(h.rows[3].right).toMatchObject({ n: 4, kind: 'added' });
  });

  it('reads the inline view as removed before added', () => {
    expect(inlineSides(diffHunks(DIFF)[0]).map((s) => `${s.kind}:${s.text}`)).toEqual(['same:keep', 'removed:old one', 'removed:old two', 'added:new one', 'added:new two', 'added:new three', 'same:tail']);
  });

  it('gives one hunk per @@ header and nothing for text that is not a diff', () => {
    expect(diffHunks('@@ -1 +1 @@\n-a\n+b\n@@ -9 +9 @@\n-c\n+d')).toHaveLength(2);
    expect(diffHunks('just text')).toEqual([]);
  });
});

describe('CSV preview', () => {
  it('reads quoted fields with commas, doubled quotes and line breaks', () => {
    expect(parseDelimited('a,"b,1","say ""hi"""\n"two\nlines",x,\n', ',', 10)).toEqual({ rows: [['a', 'b,1', 'say "hi"'], ['two\nlines', 'x', '']], more: false });
  });

  it('handles CRLF, tabs and a last row without a line break', () => {
    expect(parseDelimited('a\tb\r\nc\td', '\t', 10).rows).toEqual([['a', 'b'], ['c', 'd']]);
  });

  it('stops at the row limit and says there is more', () => {
    expect(parseDelimited('1\n2\n3\n4\n', ',', 2)).toEqual({ rows: [['1'], ['2']], more: true });
  });

  it('reads Arabic cells whole', () => {
    expect(parseDelimited('المزوّد,الرسوم\nB,"٢٪"', ',', 5).rows[1]).toEqual(['B', '٢٪']);
  });
});
