import type { ServiceDefinition } from '../../../definition.ts';
import type { CodeConnector, ConnectorContext, NetResponse } from '../../connector.ts';

const GRAPH = 'https://graph.facebook.com/v21.0';
const ID = { type: 'string' as const, pattern: '^[0-9_]{1,40}$' };
const text = (title: string) => ({ type: 'string' as const, title });
const act = (id: string, title: string, summary: string, scopes: string[], properties: Record<string, object>, required: string[], extra: Record<string, unknown> = {}) =>
  ({ id, title, summary, method: 'POST' as const, path: '/', scopes, input: { type: 'object' as const, properties, required }, ...extra });

const definition = {
  id: 'facebook-graph', name: 'Facebook Pages and Instagram', category: 'social', icon: 'share-2', docs: 'https://developers.facebook.com/docs/graph-api/',
  summary: 'List your Pages and their posts, publish to a Page, reply to comments, and publish photos to Instagram, with your own Meta app.',
  baseUrl: GRAPH, transport: 'code',
  auth: { kind: 'oauth2', authorizeUrl: 'https://www.facebook.com/v21.0/dialog/oauth', tokenUrl: `${GRAPH}/oauth/access_token`, pkce: false, scopeSeparator: ',' },
  setup: { console: 'https://developers.facebook.com/apps/', steps: [
    'Open Meta for Developers, create an app of type Business, and add the Facebook Login for Business product.',
    'Under Facebook Login, Settings, add exactly this redirect URI: {redirectUri}',
    'While the app is in development mode it serves only you and the people you add as testers, which is enough for your own Pages; posting for others needs Meta app review.',
    'Copy the app id and app secret into the boxes below. For the Page feed trigger, also enter the app secret as the signing secret and choose a verify token.',
  ] },
  signingSecret: { label: 'App secret', help: 'App settings, Basic, App Secret. It signs each delivery in X-Hub-Signature-256.' },
  verifyToken: { label: 'Verify token', help: 'Any text you choose; type the same into the Verify Token field of the Page webhook in the Meta dashboard.' },
  network: { hosts: ['graph.facebook.com'], privateHosts: false },
  limits: { buckets: { default: { perMinute: 60 }, 'ig-publish': { perDay: 100 } }, concurrent: 2 },
  actions: [
    act('list-pages', 'List my Pages', 'Lists the Facebook Pages you manage, with their ids, names and categories.', ['pages_show_list'], {}, []),
    act('list-page-posts', 'List Page posts', "Lists a Page's recent posts with their text and time, as their authors wrote them.", ['pages_read_engagement'], { page_id: { ...ID, title: 'Page id' } }, ['page_id'], { untrusted: true }),
    act('post-to-page', 'Post to a Page', 'Publishes a post with text and an optional link on a Page, visible to everyone.', ['pages_manage_posts'], { page_id: { ...ID, title: 'Page id' }, message: text('Text'), link: text('Link') }, ['page_id', 'message'], { risky: 'publish' }),
    act('reply-to-comment', 'Reply to a comment', 'Replies to a comment on one of your Page posts, as the Page, visible to everyone.', ['pages_manage_engagement'], { page_id: { ...ID, title: 'Page id' }, comment_id: { ...ID, title: 'Comment id' }, message: text('Reply') }, ['page_id', 'comment_id', 'message'], { risky: 'send' }),
    act('list-instagram-media', 'List Instagram posts', 'Lists recent posts of an Instagram professional account linked to your Page.', ['instagram_basic'], { ig_user_id: { ...ID, title: 'Instagram account id' } }, ['ig_user_id'], { untrusted: true }),
    act('publish-instagram-photo', 'Publish an Instagram photo', 'Publishes a photo from a public image address with a caption, once Instagram has processed it.', ['instagram_content_publish', 'instagram_basic'], { ig_user_id: { ...ID, title: 'Instagram account id' }, image_url: text('Image address (https, public)'), caption: text('Caption') }, ['ig_user_id', 'image_url'], { risky: 'publish', bucket: 'ig-publish' }),
  ],
  triggers: [{
    kind: 'webhook', id: 'page-feed', title: 'Page feed changed', summary: 'Starts when something is posted or commented on a Page you subscribed in the Meta dashboard.', scopes: ['pages_read_engagement'],
    event: { from: 'body', name: 'object', equals: 'page' },
    verify: { scheme: 'hmac-sha256', header: 'x-hub-signature-256', prefix: 'sha256=', signed: '{body}', encoding: 'hex' },
    deliveryId: { from: 'raw' }, handshake: { kind: 'hub-challenge' },
  }],
} as unknown as ServiceDefinition;

// Graph reports rate limits as error codes 4, 17 and 32, often without a 429.
const RATE_CODES = new Set([4, 17, 32]);

async function call(ctx: ConnectorContext, token: string, method: string, path: string, params: Record<string, string> = {}): Promise<Record<string, unknown>> {
  const url = new URL(`${GRAPH}${path}`);
  const form = new URLSearchParams(Object.entries(params).filter(([, v]) => v !== ''));
  if (method === 'GET') for (const [k, v] of form) url.searchParams.set(k, v);
  const res: NetResponse = await ctx.net.fetch(url.href, { method, headers: { authorization: `Bearer ${token}`, ...(method === 'GET' ? {} : { 'content-type': 'application/x-www-form-urlencoded' }) }, ...(method === 'GET' ? {} : { body: form.toString() }) });
  const body = (res.body && typeof res.body === 'object' ? res.body : {}) as Record<string, unknown>;
  const err = body.error as { message?: string; code?: number } | undefined;
  if (res.status >= 300 || err) throw new Error(err?.code !== undefined && RATE_CODES.has(err.code) ? `Facebook is limiting calls (code ${err.code}); try again later.` : `Facebook answered ${res.status}: ${err?.message ?? 'no reason given'}`);
  return body;
}

// The Page token is derived from the person's token for this call only: concealed at once, never stored, returned or logged.
async function pageToken(ctx: ConnectorContext, pageId: string): Promise<string> {
  const got = await call(ctx, ctx.secret('access'), 'GET', `/${pageId}`, { fields: 'access_token' });
  const token = typeof got.access_token === 'string' ? got.access_token : '';
  ctx.conceal(token);
  if (!token) throw new Error('Facebook gave no Page token; check that you manage this Page and granted the Page permissions.');
  return token;
}

const sleep = (ms: number, signal: AbortSignal) => new Promise<void>((resolve, reject) => { const t = setTimeout(resolve, ms); signal.addEventListener('abort', () => { clearTimeout(t); reject(signal.reason); }, { once: true }); });

async function publishPhoto(ctx: ConnectorContext, input: Record<string, unknown>): Promise<unknown> {
  const user = ctx.secret('access');
  const ig = String(input.ig_user_id);
  const image = String(input.image_url);
  if (!/^https:\/\//i.test(image)) throw new Error('The image address must start with https://.');
  const container = String((await call(ctx, user, 'POST', `/${ig}/media`, { image_url: image, caption: String(input.caption ?? '') })).id ?? '');
  if (!/^[0-9]+$/.test(container)) throw new Error('Instagram did not create a media container.');
  // Bounded by the call deadline: an abort ends the wait and nothing is published.
  for (;;) {
    const status = String((await call(ctx, user, 'GET', `/${container}`, { fields: 'status_code' })).status_code ?? '');
    if (status === 'FINISHED') break;
    if (status === 'ERROR' || status === 'EXPIRED') throw new Error(`Instagram could not process the photo (${status}).`);
    await sleep(ctx.limits.pollMs, ctx.signal);
  }
  const done = await call(ctx, user, 'POST', `/${ig}/media_publish`, { creation_id: container });
  return { id: done.id ?? null };
}

export const facebookGraph: CodeConnector = {
  definition,
  async run(action, input, ctx) {
    const s = (k: string) => String(input[k] ?? '');
    switch (action) {
      case 'list-pages': {
        const got = await call(ctx, ctx.secret('access'), 'GET', '/me/accounts', { fields: 'id,name,category,tasks' });
        return { output: { pages: Array.isArray(got.data) ? got.data.map((p: Record<string, unknown>) => ({ id: p.id, name: p.name, category: p.category, tasks: p.tasks })) : [] } };
      }
      case 'list-page-posts': return { output: { posts: (await call(ctx, await pageToken(ctx, s('page_id')), 'GET', `/${s('page_id')}/posts`, { fields: 'id,message,created_time,permalink_url', limit: String(Math.min(ctx.limits.items, 100)) })).data ?? [] } };
      case 'post-to-page': return { output: { id: (await call(ctx, await pageToken(ctx, s('page_id')), 'POST', `/${s('page_id')}/feed`, { message: s('message'), link: s('link') })).id ?? null } };
      case 'reply-to-comment': return { output: { id: (await call(ctx, await pageToken(ctx, s('page_id')), 'POST', `/${s('comment_id')}/comments`, { message: s('message') })).id ?? null } };
      case 'list-instagram-media': return { output: { media: (await call(ctx, ctx.secret('access'), 'GET', `/${s('ig_user_id')}/media`, { fields: 'id,caption,media_type,permalink,timestamp', limit: String(Math.min(ctx.limits.items, 100)) })).data ?? [] } };
      case 'publish-instagram-photo': return { output: await publishPhoto(ctx, input) };
      default: throw new Error(`Facebook has no action ${action}.`);
    }
  },
};
