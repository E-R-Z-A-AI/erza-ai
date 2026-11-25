import { describe, expect, it } from 'vitest';
import { anchorAt, locate, renderedRange, sourceRange } from '../../web/src/features/artifacts/review/anchor.ts';

const DOC = 'The vendor list.\n\nVendor B is the best fit: the lowest fees for card payments.\n\nRefunds take ten days.\n';
const pick = (text: string, quote: string, from = 0) => { const at = text.indexOf(quote, from); return anchorAt(text, at, at + quote.length, 24); };
const slice = (text: string, r: { start: number; end: number }) => text.slice(r.start, r.end);

describe('review anchors', () => {
  it('keeps the quote with a little text on each side and where it began', () => {
    const a = pick(DOC, 'the lowest fees');
    expect(a).toMatchObject({ quote: 'the lowest fees', at: DOC.indexOf('the lowest fees') });
    expect(a.prefix.endsWith('best fit: ')).toBe(true);
    expect(a.suffix.startsWith(' for card')).toBe(true);
  });

  it('finds the passage after edits before it, by the quote and not by position', () => {
    const a = pick(DOC, 'the lowest fees');
    const edited = `# A new title\n\nSome added lines.\n\n${DOC}`;
    const r = locate(edited, a);
    expect(r.state).toBe('kept');
    expect(slice(edited, r)).toBe('the lowest fees');
  });

  it('finds the passage after edits after it', () => {
    const a = pick(DOC, 'the lowest fees');
    const r = locate(DOC.replace('Refunds take ten days.', 'Refunds take five days with vendor B.'), a);
    expect(r).toMatchObject({ state: 'kept', start: a.at });
  });

  it('marks an edit inside the passage as changed, and covers the new text', () => {
    const a = pick(DOC, 'the lowest fees for card payments');
    const edited = DOC.replace('the lowest fees for card payments', 'cheapest for cards');
    const r = locate(edited, a);
    expect(r.state).toBe('changed');
    expect(slice(edited, r)).toBe('cheapest for cards');
  });

  it('treats spacing and line-wrapping changes as the same passage', () => {
    const a = pick(DOC, 'the lowest fees for card payments');
    const edited = DOC.replace('the lowest fees for card payments', 'the  lowest\n  fees for card\tpayments');
    const r = locate(edited, a);
    expect(r.state).toBe('kept');
    expect(slice(edited, r)).toBe('the  lowest\n  fees for card\tpayments');
  });

  it('marks a deleted passage as gone, at the place it was', () => {
    const a = pick(DOC, 'Vendor B is the best fit: the lowest fees for card payments.');
    const edited = DOC.replace('Vendor B is the best fit: the lowest fees for card payments.', '');
    const r = locate(edited, a);
    expect(r.state).toBe('gone');
    expect(r.start).toBe(edited.indexOf('list.') + 'list.'.length);
  });

  it('marks a passage whose surroundings changed too as lost, never dropping it', () => {
    const a = pick(DOC, 'the lowest fees');
    expect(locate('Something else entirely.\n', a)).toEqual({ state: 'lost', start: -1, end: -1 });
  });

  it('tells equal passages apart by the text around them', () => {
    const text = 'Pay by card. Fees: low.\n\nRefund by card. Fees: low.\n';
    const second = pick(text, 'Fees: low.', text.indexOf('Refund'));
    const edited = `Intro.\n${text}`;
    const r = locate(edited, second);
    expect(r.state).toBe('kept');
    expect(r.start).toBe(edited.indexOf('Fees: low.', edited.indexOf('Refund')));
  });

  it('maps a selection in rendered Markdown back to its source, markup and all', () => {
    const source = '# Plan\n\n- Pick **vendor B** for six months\n- Keep [vendor A](https://a.example) as a fallback\n';
    const rendered = 'PlanPick vendor B for six monthsKeep vendor A as a fallback';
    const start = rendered.indexOf('vendor B for six monthsKeep vendor A');
    const range = sourceRange(source, rendered, start, start + 'vendor B for six monthsKeep vendor A'.length, 24)!;
    expect(source.slice(range[0], range[1])).toBe('vendor B** for six months\n- Keep [vendor A');
    const a = anchorAt(source, range[0], range[1], 24);
    const shown = renderedRange(rendered, a)!;
    expect(rendered.slice(shown[0], shown[1])).toBe('vendor B for six monthsKeep vendor A');
  });

  it('handles Arabic text the same way', () => {
    const text = '# ملخص\n\nاعتماد المزوّد B لفترة تجريبية مدتها ستة أشهر.\n';
    const a = pick(text, 'لفترة تجريبية');
    const r = locate(text.replace('# ملخص', '# ملخص الاجتماع'), a);
    expect(r.state).toBe('kept');
  });
});
