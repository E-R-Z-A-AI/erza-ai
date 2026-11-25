import { describe, expect, it } from 'vitest';
import { loadConfig } from '../../server/src/shared/config.ts';
import { ConnectionManager } from '../../server/src/features/connections/manager.ts';
import type { OAuthFlow } from '../../server/src/features/connections/oauth.ts';
import type { ConnectionStore } from '../../server/src/features/connections/store.ts';
import { harness } from '../support/connectors.ts';

const make = (fetchFn?: typeof fetch) => harness('wordpress', { settings: { site: 'blog.example.com' }, creds: { username: 'erza-bot', password: 'abcd efgh ijkl mnop' }, ...(fetchFn ? { fetchFn } : {}) });

describe('wordpress', () => {
  it('runs every action and the trigger against its recorded answer', async () => {
    const h = make();
    const list = await h.calls.execute('c1', 'wordpress', 'list-posts', {});
    expect((list.output as { id: number }[]).map((p) => p.id)).toEqual([5, 4]);
    expect((await h.calls.execute('c1', 'wordpress', 'get-post', { id: 5 })).output).toMatchObject({ id: 5, title: 'Hello &amp; welcome' });
    expect((await h.calls.execute('c1', 'wordpress', 'create-draft', { title: 'T', content: 'C' })).output).toMatchObject({ status: 'draft' });
    expect((await h.calls.execute('c1', 'wordpress', 'publish-post', { id: 6 })).output).toMatchObject({ status: 'publish' });
    expect((await h.calls.execute('c1', 'wordpress', 'delete-post', { id: 6 })).output).toMatchObject({ status: 'trash' });
    expect(h.seen.every((s) => (s.init?.headers as Record<string, string>).authorization?.startsWith('Basic '))).toBe(true);
    expect(((await h.calls.poll(h.rec, h.def, h.def.triggers[0] as never, undefined)).body as unknown[])).toHaveLength(1);
  });

  it('create-draft cannot publish, even when the input tries', async () => {
    const h = make();
    await expect(h.calls.execute('c1', 'wordpress', 'create-draft', { title: 'T', content: 'C', status: 'publish' })).rejects.toThrow(/"status" is not an input/);
    await h.calls.execute('c1', 'wordpress', 'create-draft', { title: 'T', content: 'C' });
    expect(JSON.parse(String(h.seen[0]!.init!.body)).status).toBe('draft');
  });

  it('publish and delete ask first', () => {
    const h = make();
    expect(h.calls.describe('c1', 'wordpress', 'publish-post', { id: 6 }).risky).toBe('publish');
    expect(h.calls.describe('c1', 'wordpress', 'delete-post', { id: 6 }).risky).toBe('delete');
    expect(h.calls.describe('c1', 'wordpress', 'create-draft', { title: 'T', content: 'C' }).risky).toBeUndefined();
  });

  it('a site that could move the host is refused, a site in a folder is kept', () => {
    const h = make();
    const manager = new ConnectionManager({ config: loadConfig({ ACC_DATA_DIR: 'C:/x' }), store: {} as ConnectionStore, catalog: h.catalog, oauth: {} as OAuthFlow });
    for (const bad of ['evil.com@x', 'a/b?x', 'a:80', 'localhost', '/evil.com']) expect(() => manager.setSettings(h.def, { site: bad }), bad).toThrow(/does not look right/);
    expect(manager.setSettings(h.def, { site: 'example.com/blog' })).toEqual({ site: 'example.com/blog' });
  });

  it('a redirect to another host is returned, not followed', async () => {
    const inits: RequestInit[] = [];
    const h = make(async (_u, init) => { inits.push(init!); return new Response('', { status: 301, headers: { location: 'https://evil.example/' } }); });
    const out = await h.calls.execute('c1', 'wordpress', 'get-post', { id: 5 });
    expect(out.ok).toBe(false);
    expect(out.status).toBe(301);
    expect(inits).toHaveLength(1);
    expect(inits[0]!.redirect).toBe('manual');
  });
});
