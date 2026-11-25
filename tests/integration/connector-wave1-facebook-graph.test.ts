import { createHash, createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { deliveryVerifier } from '../../server/src/features/connections/webhook.ts';
import type { ConnectionStore } from '../../server/src/features/connections/store.ts';
import { harness } from '../support/connectors.ts';

const USER = 'USER-token-0123456789';
const PAGE = 'PAGE-token-abcdefghij';
const SCOPES = ['pages_show_list', 'pages_read_engagement', 'pages_manage_posts', 'pages_manage_engagement', 'instagram_basic', 'instagram_content_publish'];

interface Sent { host: string; path: string; method: string; auth: string; body: string }
function graph(o: { status?: () => string } = {}) {
  const sent: Sent[] = [];
  const fetchFn: typeof fetch = async (u, init) => {
    const url = new URL(String(u));
    const auth = String((init?.headers as Record<string, string>).authorization ?? '');
    sent.push({ host: url.host, path: url.pathname, method: init?.method ?? 'GET', auth, body: String(init?.body ?? '') });
    const p = url.pathname.replace('/v21.0', '');
    if (p === '/1001' && url.searchParams.get('fields') === 'access_token') return Response.json({ access_token: PAGE, id: '1001' });
    if (p === '/me/accounts') return Response.json({ data: [{ id: '1001', name: 'Sample Page', category: 'Shop', tasks: ['CREATE_CONTENT'], access_token: PAGE }] });
    if (p === '/1001/posts') return Response.json({ data: [{ id: '1001_1', message: `echo ${auth}` }] });
    if (p === '/1001/feed') return Response.json({ error: { message: `token ${auth} cannot post`, code: 200 } }, { status: 403 });
    if (p === '/2001_3001/comments') return Response.json({ id: '2001_3002' });
    if (p === '/178/media' && init?.method === 'POST') return Response.json({ id: '555' });
    if (p === '/555') return Response.json({ status_code: o.status?.() ?? 'FINISHED' });
    if (p === '/178/media_publish') return Response.json({ id: '999' });
    if (p === '/178/media') return Response.json({ data: [{ id: '1', caption: 'A photo' }] });
    return Response.json({ error: { message: 'unknown path', code: 100 } }, { status: 400 });
  };
  return { sent, fetchFn };
}
const make = (g = graph(), env: Record<string, string> = {}) => ({ g, h: harness('facebook-graph', { creds: { access: USER }, scopes: SCOPES, fetchFn: g.fetchFn, env: { ACC_CONNECTION_RETRY_BASE_MS: '20', ...env } }) });

describe('facebook graph', () => {
  it('lists pages without their page tokens, and derives the page token inside the call only', async () => {
    const { g, h } = make();
    const pages = await h.calls.execute('c1', 'facebook-graph', 'list-pages', {});
    expect(pages.output).toEqual({ pages: [{ id: '1001', name: 'Sample Page', category: 'Shop', tasks: ['CREATE_CONTENT'] }] });
    const posts = await h.calls.execute('c1', 'facebook-graph', 'list-page-posts', { page_id: '1001' });
    expect(JSON.stringify(posts)).toContain('echo Bearer [hidden]');
    const failed = await h.calls.execute('c1', 'facebook-graph', 'post-to-page', { page_id: '1001', message: 'hi' });
    expect(failed.failure).toMatch(/token Bearer \[hidden\] cannot post/);
    const everything = JSON.stringify([pages, posts, failed, h.rows, h.logs]);
    expect(everything).not.toContain(PAGE);
    expect(everything).not.toContain(USER);
    expect(g.sent.filter((s) => s.auth.includes(PAGE)).every((s) => s.host === 'graph.facebook.com')).toBe(true);
    expect(g.sent.some((s) => s.auth === `Bearer ${PAGE}` && s.path.endsWith('/1001/feed'))).toBe(true);
  });

  it('publishes an Instagram photo only after the container is ready', async () => {
    const states = ['IN_PROGRESS', 'IN_PROGRESS', 'FINISHED'];
    const { g, h } = make(graph({ status: () => states.shift() ?? 'FINISHED' }));
    const out = await h.calls.execute('c1', 'facebook-graph', 'publish-instagram-photo', { ig_user_id: '178', image_url: 'https://cdn.example.com/a.jpg', caption: 'Hi' });
    expect(out.output).toEqual({ id: '999' });
    expect(g.sent.filter((s) => s.path.endsWith('/555'))).toHaveLength(3);
    expect(g.sent.filter((s) => s.path.endsWith('/media_publish'))).toHaveLength(1);
  });

  it('a container that never gets ready fails at the deadline without publishing', async () => {
    const { g, h } = make(graph({ status: () => 'IN_PROGRESS' }), { ACC_CONNECTION_SDK_CALL_MS: '1000', ACC_CONNECTION_RETRY_BASE_MS: '100' });
    const out = await h.calls.execute('c1', 'facebook-graph', 'publish-instagram-photo', { ig_user_id: '178', image_url: 'https://cdn.example.com/a.jpg' });
    expect(out.failure).toMatch(/did not finish within 1000 ms/);
    expect(g.sent.some((s) => s.path.endsWith('/media_publish'))).toBe(false);
  });

  it('posting and replying ask first, and the remaining actions run', async () => {
    const { h } = make();
    expect(h.calls.describe('c1', 'facebook-graph', 'post-to-page', { page_id: '1001', message: 'm' }).risky).toBe('publish');
    expect(h.calls.describe('c1', 'facebook-graph', 'reply-to-comment', { page_id: '1001', comment_id: '2001_3001', message: 'm' }).risky).toBe('send');
    expect(h.calls.describe('c1', 'facebook-graph', 'publish-instagram-photo', { ig_user_id: '178', image_url: 'https://x' }).risky).toBe('publish');
    expect((await h.calls.execute('c1', 'facebook-graph', 'reply-to-comment', { page_id: '1001', comment_id: '2001_3001', message: 'thanks' })).output).toEqual({ id: '2001_3002' });
    expect((await h.calls.execute('c1', 'facebook-graph', 'list-instagram-media', { ig_user_id: '178' })).output).toEqual({ media: [{ id: '1', caption: 'A photo' }] });
  });

  it('the page-feed webhook refuses a bad X-Hub-Signature-256', async () => {
    const { h } = make();
    const secret = 'app-secret-0123456789';
    const store = { get: () => h.rec, credentials: async () => ({ signingSecret: secret }) } as unknown as ConnectionStore;
    const verify = deliveryVerifier({ catalog: h.catalog, store, windowMs: 300_000 });
    const raw = JSON.stringify({ object: 'page', entry: [{ id: '1001', time: 1763600000, changes: [] }] });
    const sig = (key: string) => `sha256=${createHmac('sha256', key).update(raw).digest('hex')}`;
    const good = await verify('c1', 'page-feed', { header: (n: string) => (n === 'x-hub-signature-256' ? sig(secret) : undefined), raw, url: 'https://erza.local/hooks/services/c1', now: Date.now() });
    expect(good).toEqual({ verdict: 'ok', delivery: createHash('sha256').update(raw).digest('hex') });
    const other = raw.replace('}', ',"x":1}');
    const second = await verify('c1', 'page-feed', { header: (n: string) => (n === 'x-hub-signature-256' ? `sha256=${createHmac('sha256', secret).update(other).digest('hex')}` : undefined), raw: other, url: 'https://erza.local/hooks/services/c1', now: Date.now() });
    expect(second).toMatchObject({ verdict: 'ok' });
    expect((second as { delivery: string }).delivery).not.toBe((good as { delivery: string }).delivery);
    const bad = await verify('c1', 'page-feed', { header: (n: string) => (n === 'x-hub-signature-256' ? sig('wrong') : undefined), raw, url: 'https://erza.local/hooks/services/c1', now: Date.now() });
    expect(bad.verdict).not.toBe('ok');
  });
});
