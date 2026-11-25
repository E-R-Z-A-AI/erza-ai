import { describe, expect, it } from 'vitest';
import { ServiceCatalog } from '../../server/src/features/connections/catalog.ts';
import { problemsOf } from '../../server/src/features/connections/definition.ts';
import { buildRequest, extract } from '../../server/src/features/connections/mapping.ts';

const catalog = new ServiceCatalog(null);
const search = (id: string) => catalog.get(id)!.actions.find((a) => a.id === 'search')!;

// Reply shapes as each provider documents them, cut to the fields read.
const FIXTURES: Record<string, unknown> = {
  'brave-search': { web: { results: [{ title: 'Brave', url: 'https://a.example/1', description: 'First', extra: 1 }] } },
  tavily: { query: 'q', results: [{ title: 'Tavily', url: 'https://b.example/1', content: 'First', score: 0.9 }] },
  serpapi: { organic_results: [{ position: 1, title: 'Serp', link: 'https://c.example/1', snippet: 'First' }] },
};

describe('web search services', () => {
  for (const id of ['brave-search', 'tavily', 'serpapi']) {
    it(`${id}: valid, one search action that is not risky, mapped to results of title, url and snippet`, () => {
      const def = catalog.get(id);
      expect(def, id).toBeDefined();
      expect(problemsOf(def!)).toEqual([]);
      expect(def!.actions.map((a) => a.id)).toEqual(['search']);
      expect(search(id).risky).toBeUndefined();
      const [r] = (extract(FIXTURES[id], search(id).output) as { results: { title: string; url: string; snippet: string }[] }).results;
      expect(Object.keys(r).sort()).toEqual(['snippet', 'title', 'url']);
      expect(r.snippet).toBe('First');
      expect(r.url).toMatch(/^https:\/\//);
    });
  }

  it('sends the query where each provider reads it, and drops a count nobody gave', () => {
    expect(buildRequest(catalog.get('brave-search')!.baseUrl, search('brave-search'), { query: 'erza ai', count: 5 }, {}).url).toBe('https://api.search.brave.com/res/v1/web/search?q=erza+ai&count=5');
    expect(buildRequest(catalog.get('brave-search')!.baseUrl, search('brave-search'), { query: 'x' }, {}).url).not.toContain('count');
    expect(JSON.parse(buildRequest(catalog.get('tavily')!.baseUrl, search('tavily'), { query: 'x' }, {}).body!)).toEqual({ query: 'x' });
    expect(buildRequest(catalog.get('serpapi')!.baseUrl, search('serpapi'), { query: 'x' }, {}).url).toBe('https://serpapi.com/search?engine=google&q=x');
  });

  it('a list mapping that finds no list gives an empty list', () => {
    expect(extract({}, search('tavily').output)).toEqual({ results: [] });
  });
});
