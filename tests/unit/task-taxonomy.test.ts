import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { pointerOf } from '../../server/src/features/routing/pointer.ts';
import { classifyDomain, loadTaxonomy } from '../../server/src/features/routing/taxonomy.ts';
import { loadConfig } from '../../server/src/shared/config.ts';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'taxonomy-'));
const config = loadConfig({ ACC_DATA_DIR: dir });
const { domains } = loadTaxonomy(config);

describe('the domain of a request', () => {
  it.each([
    ['fix the bug in the login function', 'software', 'code'],
    ['draft the contract letter for the supplier', 'general', 'documents'],
    ['compare the market alternatives', 'general', 'research'],
    ['build a spreadsheet of sales data', 'general', 'data'],
    ['plan the family trip and the budget', 'general', 'personal'],
    ['set up the backup and monitoring', 'software', 'operations'],
    ['write the campaign headline and newsletter', 'general', 'marketing'],
    ['ابحث وقارن المنافسين', 'general', 'research'],
  ] as const)('%s -> %s', (text, kind, id) => {
    expect(classifyDomain(text, kind, domains)?.id).toBe(id);
  });
  it('gives a general project no domain, and a software one code, when no word decides', () => {
    expect(classifyDomain('do the thing', 'general', domains)).toBeNull();
    expect(classifyDomain('do the thing', 'software', domains)?.id).toBe('code');
  });
  it('lets a code word put a general project in code', () => {
    expect(classifyDomain('why does this function fail', 'general', domains)?.id).toBe('code');
  });
});

describe('your own taxonomy file', () => {
  it('adds a domain and replaces a shipped one, with no code change', () => {
    const userFile = path.join(dir, 'taxonomy.json');
    fs.writeFileSync(userFile, JSON.stringify({ domains: [{ id: 'legal', words: ['lawsuit'], sources: { memory: 'cases' } }, { id: 'data', words: ['ledger'] }] }));
    const merged = loadTaxonomy(config).domains;
    expect(classifyDomain('review the lawsuit', 'general', merged)?.id).toBe('legal');
    expect(classifyDomain('open the ledger', 'general', merged)?.id).toBe('data');
    expect(classifyDomain('open the csv', 'general', merged)).toBeNull();
  });
  it('skips a broken file and says so', () => {
    fs.writeFileSync(path.join(dir, 'taxonomy.json'), '{');
    const loaded = loadTaxonomy(config);
    expect(loaded.problem).toMatch(/was not used/);
    expect(loaded.domains.length).toBeGreaterThan(5);
  });
  it('keeps only kinds that exist', () => {
    expect(domains.every((d) => d.kinds.length > 0)).toBe(true);
  });
});

describe('the pointer', () => {
  const limits = { maxItems: 2, minWordLength: 4 };
  const skills = [
    { name: 'invoice-review', description: 'Check invoices against purchase orders' },
    { name: 'seo-audit', description: 'Audit a site for search ranking' },
    { name: 'deploy', description: 'Ship releases' },
  ];
  const marketing = domains.find((d) => d.id === 'marketing')!;
  const code = domains.find((d) => d.id === 'code')!;

  it('names the skills whose words appear in the request, with the matching word', () => {
    const p = pointerOf('audit the site seo', marketing, { skills, card: null }, limits);
    expect(p.filter((i) => i.type === 'skill')).toEqual([{ type: 'skill', name: 'seo-audit', reason: 'it matches "audit"' }]);
  });
  it('adds the domain sources, and the card only when there is one', () => {
    const without = pointerOf('write copy', marketing, { skills: [], card: null }, limits).map((i) => i.name);
    expect(without).toEqual(['documents', 'memory']);
    const withCard = pointerOf('write copy', marketing, { skills: [], card: { entryFiles: [] } }, limits).map((i) => i.name);
    expect(withCard).toContain('card');
  });
  it('lists entry files from the card for a domain that asks for them, capped', () => {
    const p = pointerOf('fix it', code, { skills: [], card: { entryFiles: ['a.ts', 'b.ts', 'c.ts'] } }, limits);
    expect(p.filter((i) => i.type === 'file').map((i) => i.name)).toEqual(['a.ts', 'b.ts']);
  });
  it('points at nothing for a request with no domain and no matching skill', () => {
    expect(pointerOf('hello there', null, { skills, card: null }, limits)).toEqual([]);
  });
});
