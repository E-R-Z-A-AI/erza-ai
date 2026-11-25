import { describe, expect, it } from 'vitest';
import { toPassages } from '../../server/src/features/knowledge/search/passages.ts';
import { fuse } from '../../server/src/features/knowledge/search/hybrid.ts';
import { queryTerms } from '../../server/src/features/knowledge/search/rank.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { containsTerm, snippet } from '../../server/src/features/knowledge/search/snippet.ts';
import type { PassageRow } from '../../server/src/features/knowledge/search/store.ts';

const line = (text: string, n: number, group = '') => ({ text, location: `line ${n}`, group });

describe('knowledge passages and snippets', () => {
  it('joins lines up to the size, cuts at a blank line once half full, and never spans groups', () => {
    const passages = toPassages([line('a'.repeat(30), 1), line('', 2), line('b'.repeat(30), 3), line('c'.repeat(10), 4, 'other')], 50);
    expect(passages).toEqual([
      { text: 'a'.repeat(30), locations: ['line 1'] },
      { text: 'b'.repeat(30), locations: ['line 3'] },
      { text: 'c'.repeat(10), locations: ['line 4'] },
    ]);
  });

  it('cuts a line longer than the size into pieces that keep its location', () => {
    expect(toPassages([line('x'.repeat(120), 7)], 50).map((p) => [p.text.length, p.locations])).toEqual([[50, ['line 7']], [50, ['line 7']], [20, ['line 7']]]);
  });

  it('centres the snippet on the line with the most terms and marks matches in the original spelling', () => {
    const text = ['intro line', 'الميزانيّة والتسويق for the budget', 'closing'].join('\n');
    const s = snippet(text, queryTerms('الميزانية budget', 32), 280);
    expect(s.lines).toBe(1);
    expect(s.marks.map(([a, b]) => s.snippet.slice(a, b))).toEqual(['الميزانيّة', 'budget']);
  });

  it('keeps an identifier whole and folds the rest of a query', () => {
    expect(queryTerms('ORDERS_PORT default إدارة', 32)).toEqual(['orders_port', 'default', 'اداره']);
  });

  it('drops the Arabic article from a query term, but never below three letters', () => {
    expect(queryTerms('الدفع بالتقسيط للطلاب الأم', 32)).toEqual(['دفع', 'تقسيط', 'طلاب', 'الام']);
  });

  it('matches a Latin term from a word start or an identifier word, never from inside a word', () => {
    expect(containsTerm('the port is 8080', 'port')).toBe(true);
    expect(containsTerm('ports and orders_port', 'port')).toBe(true);
    expect(['support', 'export', 'passport', 'import'].some((w) => containsTerm(w, 'port'))).toBe(false);
    expect(containsTerm('addwallet(company)', 'wallet', 'AddWallet(company)')).toBe(true);
    expect(containsTerm('paymentiwalletnumber', 'wallet', 'paymentIWalletNumber')).toBe(true);
    expect(containsTerm('swallet', 'wallet', 'Swallet')).toBe(false);
    expect(containsTerm('بالدفع', 'دفع')).toBe(true);
  });

  it('marks whole words, points at the content line rather than its heading, and lights identifier words', () => {
    const s = snippet(['## Budget', 'Budgets for the launch', 'other'].join('\n'), queryTerms('budget', 32), 280);
    expect(s.lines).toBe(1);
    expect(s.marks.map(([a, b]) => s.snippet.slice(a, b))).toEqual(['Budget', 'Budgets']);
    const id = snippet('await add.Handle(AddWallet(company))', ['wallet'], 280);
    expect(id.marks.map(([a, b]) => id.snippet.slice(a, b))).toEqual(['Wallet']);
    expect(snippet('We support exports.', ['port'], 280).marks).toEqual([]);
  });

  it('never ranks a weaker lead above a file that is not one', () => {
    const row = (path: string) => ({ id: 0, path, type: 'md', locations: '[]', text: path, folded: path, name: path, modifiedAt: '' }) as PassageRow;
    const { fused } = fuse([{ row: row('strong.md'), score: 2, partial: false }], [{ row: row('lead.md'), similarity: 0.4 }, { row: row('strong.md'), similarity: 0.35 }], 60, 1, 0.6);
    expect(fused.map((h) => h.row.path)).toEqual(['strong.md', 'lead.md']);
    const { fused: alone } = fuse([{ row: row('strong.md'), score: 2, partial: false }], [{ row: row('lead.md'), similarity: 0.4 }], 60, 1, 0.6);
    expect(alone.map((h) => [h.row.path, h.partial])).toEqual([['strong.md', false], ['lead.md', true]]);
  });

  it('does not let a file with a vector pass a better word hit that has none', () => {
    const row = (path: string) => ({ id: 0, path, type: 'md', locations: '[]', text: path, folded: path, name: path, modifiedAt: '' }) as PassageRow;
    const lexical = [{ row: row('code.ts'), score: 3, partial: false }, { row: row('doc.md'), score: 2, partial: false }];
    const nearest = [{ row: row('doc.md'), similarity: 0.9 }];
    expect(fuse(lexical, nearest, 60, 1, 0.6).fused.map((h) => h.row.path)).toEqual(['doc.md', 'code.ts']);
    expect(fuse(lexical, nearest, 60, 1, 0.6, (file) => file === 'doc.md').fused.map((h) => h.row.path)).toEqual(['code.ts', 'doc.md']);
  });

  it('keeps a word hit that holds part of a long question above a file found by meaning alone when its fused score is higher', () => {
    const row = (path: string) => ({ id: 0, path, type: 'md', locations: '[]', text: path, folded: path, name: path, modifiedAt: '' }) as PassageRow;
    const { fused } = fuse([{ row: row('words.ts'), score: 2, partial: true }], [{ row: row('meaning.md'), similarity: 0.9 }], 60, 0.5, 0.6);
    expect(fused.map((h) => [h.row.path, h.partial])).toEqual([['words.ts', true], ['meaning.md', false]]);
  });
});

describe('what the index leaves out', () => {
  it('skips agent machinery and blank templates, and keeps what the project wrote', async () => {
    const { skipped } = await import('../../server/src/features/knowledge/search/service.ts');
    const rules = loadConfig({}).knowledgeSkipPaths;
    for (const f of ['.claude/hooks/run', 'apps/web/.claude/settings.json', '.codex/hooks.json', '.harness-archive/2026/AGENTS.md', '.agents/index.generated.json', '.agents/HARNESS.md', '.agents/specs/_TEMPLATE.md', '.agents/tasks/_TEMPLATE/PROMPT.md']) expect(skipped(f, rules), f).toBe(true);
    for (const f of ['.agents/decisions/0001-rounding.md', '.agents/map/api.md', 'docs/HARNESS.md', 'src/claude/client.ts', 'AGENTS.md']) expect(skipped(f, rules), f).toBe(false);
  });
});
