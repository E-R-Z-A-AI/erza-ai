import { describe, expect, it } from 'vitest';
import type { ScopedValue } from '../../contracts/api.ts';
import { EXTRA_WORDS, matchesExtra, matchesRow, type ExtraGroup } from '../../web/src/features/projects/projectSearch.ts';

const groups = Object.keys(EXTRA_WORDS) as ExtraGroup[];
const found = (words: string) => groups.filter((g) => matchesExtra(g, words));

describe('project settings search', () => {
  it('shows everything for an empty query', () => {
    expect(found('')).toEqual(groups);
  });
  it.each([
    ['automatic', 'autonomy'], ['bypass', 'autonomy'], ['approval', 'autonomy'], ['host', 'hostChecks'], ['tests', 'hostChecks'],
    ['docker', 'isolation'], ['sandbox', 'isolation'], ['webhook', 'triggers'], ['schedule', 'triggers'], ['localhost', 'privateHosts'],
  ])('finds %s in %s', (word, group) => {
    expect(found(word)).toContain(group);
  });
  it('requires every word and finds nothing for nonsense', () => {
    expect(found('check finished cards')).toEqual(['hostChecks']);
    expect(found('zzqx')).toEqual([]);
  });
  it('matches a scoped row by label or shown value', () => {
    const row = { id: 'spend.budget', label: 'Monthly budget', shown: '$50' } as ScopedValue;
    expect(matchesRow(row, 'budget')).toBe(true);
    expect(matchesRow(row, '$50')).toBe(true);
    expect(matchesRow(row, 'persona')).toBe(false);
  });
});
