import { describe, expect, it } from 'vitest';
import type { KnowledgeMapEdge } from '../../contracts/api.ts';
import { type Graph, structure } from '../../server/src/features/knowledge/map/graph.ts';
import { owns, reach } from '../../server/src/features/knowledge/map/impact.ts';
import { ImportCollector } from '../../server/src/features/knowledge/map/imports/index.ts';
import { expander } from '../../server/src/features/knowledge/retrieval/expand.ts';
import { exactTokens, isFast } from '../../server/src/features/knowledge/search/fast.ts';
import type { PassageRow } from '../../server/src/features/knowledge/search/store.ts';

const links = (files: Record<string, [string, string]>) => {
  const c = new ImportCollector();
  for (const [file, [type, text]] of Object.entries(files)) c.add(file, type, text);
  return c.links(Object.keys(files));
};
const pairs = (r: { edges: { from: string; to: string }[] }) => r.edges.map((e) => `${e.from} -> ${e.to}`).sort();

const graphOf = (edges: [string, string, KnowledgeMapEdge['kind']][]): Graph => ({
  nodes: new Map(), unresolvedImports: 0,
  edges: edges.map(([from, to, kind]) => ({ from, to, kind, weight: 1, via: [] })),
});

describe('static imports', () => {
  it('resolves relative TypeScript imports, .js written for .ts, index files, re-exports, require and dynamic import', () => {
    const r = links({
      'src/a.ts': ['ts', "import { b } from './b.js';\nexport * from './lib';\nconst c = require('../top');\nawait import('./d');\nimport React from 'react';\nimport { gone } from './missing';"],
      'src/b.ts': ['ts', ''], 'src/lib/index.ts': ['ts', ''], 'top.js': ['js', ''], 'src/d.tsx': ['tsx', ''],
    });
    expect(pairs(r)).toEqual(['src/a.ts -> src/b.ts', 'src/a.ts -> src/d.tsx', 'src/a.ts -> src/lib/index.ts', 'src/a.ts -> top.js']);
    expect(r.unresolved).toBe(1);
  });

  it('follows tsconfig paths of the nearest tsconfig.json, comments and trailing commas allowed', () => {
    const r = links({
      'web/tsconfig.json': ['json', '{ "$schema": "https://json.schemastore.org/tsconfig", // paths\n "compilerOptions": { "baseUrl": ".", "paths": { "@/*": ["src/*"], }, } }'],
      'web/src/app.tsx': ['tsx', "import { x } from '@/shared/x';"], 'web/src/shared/x.ts': ['ts', ''],
    });
    expect(pairs(r)).toEqual(['web/src/app.tsx -> web/src/shared/x.ts']);
  });

  it('links C# files by the types they name in visible namespaces, not by a using alone, and csproj references', () => {
    const r = links({
      'Core/Order.cs': ['cs', 'namespace Shop.Core;\npublic class Order {}\npublic record Line(int N);'],
      'Core/Unused.cs': ['cs', 'namespace Shop.Core { public class Unused {} }'],
      'Api/OrdersController.cs': ['cs', 'using Shop.Core;\nusing Shop.Missing;\nnamespace Shop.Api;\npublic class OrdersController { Order o; }'],
      'Api/Api.csproj': ['csproj', '<ItemGroup><ProjectReference Include="..\\Core\\Core.csproj" /></ItemGroup>'],
      'Core/Core.csproj': ['csproj', '<Project />'],
    });
    expect(pairs(r)).toEqual(['Api/Api.csproj -> Core/Core.csproj', 'Api/OrdersController.cs -> Core/Order.cs']);
    expect(r.unresolved).toBe(1);
  });

  it('resolves Python absolute, relative and submodule imports', () => {
    const r = links({
      'app/main.py': ['py', 'import app.util\nfrom . import models\nfrom .services import billing\nimport os'],
      'app/util.py': ['py', ''], 'app/models.py': ['py', ''], 'app/services/__init__.py': ['py', ''], 'app/services/billing.py': ['py', ''],
    });
    expect(pairs(r)).toEqual(['app/main.py -> app/models.py', 'app/main.py -> app/services/__init__.py', 'app/main.py -> app/services/billing.py', 'app/main.py -> app/util.py']);
  });
});

describe('graph expansion', () => {
  const graph = graphOf([['a.ts', 'b.ts', 'imports'], ['c.ts', 'a.ts', 'imports'], ['b.ts', 'deep.ts', 'imports'], ['notes.md', 'a.ts', 'link'], ['a.ts', 'x.md', 'meaning' as const]]);

  it('adds what the top hits import and what imports them, at a decayed score, and never follows meaning edges', () => {
    const order = expander(graph, { seeds: 1, depth: 1, decay: 0.5, maxDegree: 10 })(['a.ts', 'z.ts', 'y.ts'], 10);
    expect(order.map((o) => o.path)).toEqual(['a.ts', 'z.ts', 'b.ts', 'c.ts', 'notes.md', 'y.ts']);
    expect(order.find((o) => o.path === 'b.ts')?.via).toEqual({ from: 'a.ts', kind: 'imports' });
    expect(order.find((o) => o.path === 'a.ts')?.via).toBeNull();
  });

  it('stays within the limit and the depth, and skips a side with more edges than maxDegree', () => {
    expect(expander(graph, { seeds: 1, depth: 2, decay: 0.5, maxDegree: 10 })(['a.ts'], 10).map((o) => o.path)).toContain('deep.ts');
    expect(expander(graph, { seeds: 1, depth: 1, decay: 0.5, maxDegree: 10 })(['a.ts'], 2)).toHaveLength(2);
    expect(expander(graph, { seeds: 1, depth: 1, decay: 0.5, maxDegree: 1 })(['a.ts'], 10).map((o) => o.path)).toEqual(['a.ts', 'b.ts']);
  });
});

describe('impact', () => {
  it('lists dependents and dependencies at their shortest depth and stops at the limit', () => {
    const { out, in: back } = structure(graphOf([['a', 'b', 'imports'], ['b', 'c', 'imports'], ['a', 'c', 'imports'], ['d', 'a', 'link']]));
    expect(reach('a', out, 3, 10).files).toEqual([{ path: 'b', depth: 1, kind: 'imports' }, { path: 'c', depth: 1, kind: 'imports' }]);
    expect(reach('c', back, 3, 10).files.map((f) => [f.path, f.depth])).toEqual([['b', 1], ['a', 1], ['d', 2]]);
    expect(reach('c', back, 3, 1)).toEqual({ files: [{ path: 'b', depth: 1, kind: 'imports' }], truncated: true });
  });

  it('matches kit scope paths as prefixes on folder boundaries', () => {
    expect(owns('src/Orders/', 'src/Orders/Api.cs')).toBe(true);
    expect(owns('src/Orders', 'src/OrdersLegacy/Api.cs')).toBe(false);
  });
});

describe('fast path', () => {
  const row = (path: string, text: string): PassageRow => ({ id: 1, path, type: 'ts', locations: '[]', text, folded: text.toLowerCase(), name: path.replace(/[/._-]+/g, ' ').toLowerCase(), modifiedAt: '' });

  it('finds paths, file names, identifiers and quoted phrases, and nothing in plain prose', () => {
    expect(exactTokens('fix queryTerms in search/rank.ts and "strong coverage"')).toEqual(['strong coverage', 'queryterms', 'search/rank.ts']);
    expect(exactTokens('make the search faster for long questions')).toEqual([]);
  });

  it('fires only when the best file holds every exact name and enough of the other words', () => {
    const top = row('server/rank.ts', 'export function queryTerms(query) { return terms }');
    expect(isFast('queryTerms query', ['queryterms', 'query'], top, 1)).toBe(true);
    expect(isFast('queryTerms budget', ['queryterms', 'budget'], top, 1)).toBe(false);
    expect(isFast('the query words', ['the', 'query', 'words'], top, 0.1)).toBe(false);
    expect(isFast('queryTerms query', ['queryterms', 'query'], top, 2)).toBe(false);
  });
});
