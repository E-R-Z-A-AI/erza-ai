import { describe, expect, it } from 'vitest';
import { dataBoundary } from '../../server/src/features/lifecycle/data-boundary.ts';
import { DataGuard, type GuardSettings } from '../../server/src/features/data-guard/guard.ts';
import { textLabels } from '../../server/src/features/data-guard/labels.ts';
import { commandSink, toolSink } from '../../server/src/features/data-guard/sinks.ts';

const settings = (over: Partial<GuardSettings> = {}): GuardSettings => ({ on: true, mode: 'block', sinks: ['WebFetch'], ...over });
const guard = (over?: Partial<GuardSettings>) => new DataGuard(settings(over), (f) => /\.env$/.test(f));
const result = (g: DataGuard, tool: string, output: string) => { g.see({ kind: 'tool', phase: 'call', toolId: 't', name: tool }); g.see({ kind: 'tool', phase: 'result', toolId: 't', output }); };

describe('labels', () => {
  it('finds a secret and personal data, and nothing in plain text', () => {
    expect(textLabels('key sk-ant-abcdefghijklmnopqrstuvwxyz')).toEqual(['secret']);
    expect(textLabels('mail me at someone@example.com')).toEqual(['personal']);
    expect(textLabels('call +962 7 9123 4567')).toEqual(['personal']);
    expect(textLabels('just code')).toEqual([]);
  });
});

describe('sinks', () => {
  it('names web tools, remote MCP servers and web commands, and leaves local ones', () => {
    const rules = { tools: ['WebFetch'], localServers: new Set(['files']) };
    expect(toolSink('WebFetch', rules)).toBe('WebFetch');
    expect(toolSink('mcp__remote__search', rules)).toMatch(/remote/);
    expect(toolSink('mcp__files__read', rules)).toBeNull();
    expect(toolSink('Read', rules)).toBeNull();
    expect(commandSink('curl https://example.com/x')).toBe('a web request');
    expect(commandSink('curl http://127.0.0.1:4517/api')).toBeNull();
    expect(commandSink('Invoke-WebRequest https://example.com')).toBe('a web request');
    expect(commandSink('git push origin main')).toBe('git push');
    expect(commandSink('npm test')).toBeNull();
  });
});

describe('the data guard', () => {
  it('stops refusing a sink once the person clears the label, and reports its source', () => {
    const g = guard();
    g.screen('Read', { reads: ['C:/p/.env'] });
    expect(g.sources()).toEqual([{ label: 'private-file', source: 'Read on .env' }]);
    expect(g.clear('private-file')).toBe('Read on .env');
    expect(g.clear('private-file')).toBeUndefined();
    expect(g.screen('WebFetch', {})).toBeNull();
  });

  it('refuses a sink after a protected file was read', () => {
    const g = guard();
    expect(g.screen('Read', { reads: ['C:/p/.env'] })).toBeNull();
    expect(g.screen('WebFetch', {})).toMatchObject({ block: true });
    expect(g.screen('Bash', { command: 'curl https://example.com' })).toMatchObject({ block: true });
  });

  it('refuses a remote MCP call after a result carried a secret, but not a local one', () => {
    const g = guard();
    result(g, 'Bash', 'TOKEN=sk-ant-abcdefghijklmnopqrstuvwxyz');
    g.localServers = new Set(['files']);
    expect(g.screen('mcp__remote__send', {})).toMatchObject({ block: true });
    expect(g.screen('mcp__files__write', {})).toBeNull();
  });

  it('only warns for personal data, and for everything in warn mode', () => {
    const g = guard();
    result(g, 'Bash', 'owner someone@example.com');
    expect(g.screen('WebFetch', {})).toMatchObject({ block: false });
    const w = guard({ mode: 'warn' });
    w.screen('Read', { reads: ['/p/.env'] });
    expect(w.screen('WebFetch', {})).toMatchObject({ block: false });
  });

  it('does nothing when off or when nothing was seen', () => {
    expect(guard().screen('WebFetch', {})).toBeNull();
    const off = guard({ on: false });
    off.screen('Read', { reads: ['/p/.env'] });
    expect(off.screen('WebFetch', {})).toBeNull();
  });
});

describe('the data boundary report', () => {
  it('lists cloud providers with a key, cloud models, remote access and cloud memory, and skips local ones', () => {
    const config = { dataGuard: true, dataGuardMode: 'block' as const, modelRedactCloud: true, remoteHosts: ['erza.example.com'], memoryProposalsCloud: true, skillDraftRefineCloud: false };
    const r = dataBoundary(config,
      [{ category: 'chat', url: 'https://api.example.com/v1', enabled: true }, { category: 'ocr', url: 'http://127.0.0.1:8080', enabled: true }, { category: 'embeddings', url: 'https://x.example.com', enabled: false }],
      [{ id: 'a', label: 'A', baseUrl: 'https://a.example.com', keyPresent: true }, { id: 'b', label: 'B', baseUrl: 'https://b.example.com', keyPresent: false }, { id: 'c', label: 'C', baseUrl: 'http://localhost:11434', keyPresent: true }]);
    expect(r.services.map((s) => s.id)).toEqual(['provider-a', 'model-chat', 'remote-access', 'memory-proposals']);
  });
});

describe('what counts as a private file', () => {
  it('leaves the kit runner out: it is protected from writes, not secret', async () => {
    const path = await import('node:path');
    const { loadConfig } = await import('../../server/src/shared/config.ts');
    const { isProtected } = await import('../../server/src/features/sessions/protected.ts');
    const c = loadConfig({});
    const root = path.resolve('repo');
    const isPrivate = (f: string) => isProtected(f, root, c.protectedPaths) && !isProtected(f, root, c.writeOnlyProtected);
    expect(isPrivate(path.join(root, '.claude', 'scripts', 'workflow', 'tasks', 'TaskContracts.ps1'))).toBe(false);
    expect(isProtected(path.join(root, '.claude', 'scripts', 'workflow', 'workflow.ps1'), root, c.protectedPaths)).toBe(true);
    expect(isPrivate(path.join(root, '.env'))).toBe(true);
  });
});
