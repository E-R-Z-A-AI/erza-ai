import { describe, expect, it } from 'vitest';
import { suggestMcp, type McpCandidate } from '../../server/src/features/routing/mcp-pick.ts';

const own: McpCandidate = { id: 'builtin-erza', name: 'erza-tools', text: 'search knowledge', builtin: true };
const github: McpCandidate = { id: 'gh', name: 'github', text: 'create_issue Open an issue on a repository', builtin: false };
const notion: McpCandidate = { id: 'nt', name: 'notion', text: 'query_database Read a notion page', builtin: false };
const code = { id: 'code', kinds: [], words: [], sources: {} };

describe('MCP suggestion for a request', () => {
  it('keeps the servers the request names and ERZA\'s own', () => {
    const s = suggestMcp('open an issue about the login bug', code, [own, github, notion], 4);
    expect(s?.suggested).toEqual(['builtin-erza', 'gh']);
    expect(s?.reason).toContain('github matches "issue"');
  });
  it('suggests nothing when no server is named or all of them are', () => {
    expect(suggestMcp('rename this variable', code, [own, github, notion], 4)).toBeUndefined();
    expect(suggestMcp('open an issue from the notion page', code, [github, notion], 4)).toBeUndefined();
  });
  it('reads the domain and its sources as words too', () => {
    const docs = { id: 'documents', kinds: [], words: [], sources: { documents: 'where the files are' } };
    expect(suggestMcp('tidy this up', docs, [own, notion, { id: 'dc', name: 'drive', text: 'search documents', builtin: false }], 4)?.suggested).toEqual(['builtin-erza', 'dc']);
  });
});
