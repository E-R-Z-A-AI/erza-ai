import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseService, problemsOf, riskOf, safeHostPattern, ServiceSchema } from '../../server/src/features/connections/definition.ts';
import { hostsOf } from '../../server/src/features/connections/manager.ts';

const DIR = path.join(import.meta.dirname, '../../server/src/features/connections/services');
const files = fs.readdirSync(DIR).filter((f) => f.endsWith('.json'));
const raw = (f: string) => JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8')) as Record<string, unknown>;

const base = { id: 'demo', name: 'Demo', category: 'other', icon: 'plug', docs: 'https://example.com/docs', baseUrl: 'https://api.example.com', auth: { kind: 'bearer' } };
const act = (extra: Record<string, unknown> = {}) => ({ id: 'get-thing', title: 'Get', summary: 'Reads a thing', method: 'GET', path: '/x', input: { type: 'object', properties: {} }, ...extra });

describe('service definition v2', () => {
  it('every built-in service still parses and passes problemsOf unchanged', () => {
    expect(files.length).toBeGreaterThanOrEqual(36);
    for (const f of files) {
      const { problems } = parseService(raw(f), new Set(['redis', 'facebook-graph', 'email-imap-smtp']));
      expect(problems, f).toEqual([]);
    }
  });

  it('risky takes the five risks and refuses anything else', () => {
    for (const r of ['send', 'delete', 'share', 'pay', 'publish']) expect(ServiceSchema.safeParse({ ...base, actions: [act({ risky: r })] }).success).toBe(true);
    expect(ServiceSchema.safeParse({ ...base, actions: [act({ risky: 'launch' })] }).success).toBe(false);
  });

  it('refuses a missing bucket, cursor paging without nextPath, paging without itemsPath and limits without a default bucket', () => {
    const limits = { buckets: { default: { perMinute: 10 } } };
    expect(problemsOf(ServiceSchema.parse({ ...base, limits, actions: [act({ bucket: 'nope' })] }))).toEqual([expect.stringContaining('bucket "nope"')]);
    expect(problemsOf(ServiceSchema.parse({ ...base, actions: [act({ paginate: { mode: 'cursor', param: 'start', itemsPath: 'data' } })] }))).toEqual([expect.stringContaining('nextPath')]);
    expect(ServiceSchema.safeParse({ ...base, actions: [act({ paginate: { mode: 'page', param: 'page' } })] }).success).toBe(false);
    expect(ServiceSchema.safeParse({ ...base, limits: { buckets: { read: { perMinute: 1 } } }, actions: [] }).success).toBe(false);
  });

  it('a code service needs network hosts and a registered connector', () => {
    const code = ServiceSchema.parse({ ...base, id: 'redis', transport: 'code', actions: [act()] });
    expect(problemsOf(code, new Set(['redis']))).toEqual([expect.stringContaining('"network"')]);
    const withNet = ServiceSchema.parse({ ...base, id: 'redis', transport: 'code', network: { hosts: ['{host}'] }, actions: [act()] });
    expect(problemsOf(withNet, new Set())).toEqual([expect.stringContaining('No code connector')]);
    expect(problemsOf(withNet, new Set(['redis']))).toEqual([]);
  });

  it('riskOf reads the action, hostsOf fills {setting} hosts and adds network hosts', () => {
    const def = ServiceSchema.parse({ ...base, baseUrl: 'https://{site}/wp-json', settings: { site: { label: 'Site', pattern: '^[a-z0-9.-]+$' } }, network: { hosts: ['cdn.example.com', '{site}'] }, actions: [act({ risky: 'publish' }), act({ id: 'other' })] });
    expect(riskOf(def, 'get-thing')).toBe('publish');
    expect(riskOf(def, 'other')).toBeNull();
    expect(hostsOf(def)).toEqual(['cdn.example.com']);
    expect(hostsOf(def, { site: 'Blog.Example.org' })).toEqual(['blog.example.org', 'cdn.example.com']);
  });

  it('a header that can carry a login is never captured into output', () => {
    for (const h of ['set-cookie', 'authorization', 'www-authenticate']) expect(ServiceSchema.safeParse({ ...base, actions: [act({ output: { headers: [h] } })] }).success, h).toBe(false);
    expect(ServiceSchema.safeParse({ ...base, actions: [act({ output: { headers: ['x-restli-id'] } })] }).success).toBe(true);
  });

  it('a host pattern is safe only when it refuses /, @, : and spaces', () => {
    expect(safeHostPattern(undefined)).toBe(true);
    expect(safeHostPattern('^[a-z0-9-]{1,63}$')).toBe(true);
    expect(safeHostPattern('^.+$')).toBe(false);
    expect(safeHostPattern('([')).toBe(false);
  });
});
