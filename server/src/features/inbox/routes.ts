import { Hono } from 'hono';
import type { InboxResponse } from '../../../../contracts/api.ts';
import type { Config } from '../../shared/config.ts';
import { HttpError, readBody } from '../../shared/http.ts';
import { collectInbox, inboxSources, type InboxSources } from './inbox.ts';
import type { InboxMarks } from './marks.ts';

export interface InboxRouteDeps extends InboxSources {
  config: Config;
  marks: InboxMarks;
}

// The kit check runs git, so its answer is reused for a while rather than on every look.
function cached<T>(read: () => Promise<T>, ms: number): () => Promise<T> {
  let last: { at: number; value: Promise<T> } | null = null;
  return () => {
    if (!last || Date.now() - last.at > ms) {
      const value = read();
      last = { at: Date.now(), value };
      value.catch(() => { if (last?.value === value) last = null; });
    }
    return last.value;
  };
}

// What the Inbox screen lists, for anything else that reports what is waiting (the personal status answer).
export function inboxReader(deps: InboxRouteDeps): () => Promise<InboxResponse> {
  const { config, marks } = deps;
  const sources: InboxSources = { ...deps, kitUpdates: cached(deps.kitUpdates, config.inboxKitCacheMs) };
  return () => collectInbox(inboxSources(sources, config.inboxRecentDays, config.inboxAnswerTiers, config.skillRepairAfter, config.inboxMemoryFoldAt, config.approvalTimeoutMs), marks.dismissed(), { perKind: config.inboxKindLimit, total: config.inboxLimit, approvalPage: config.workflowInboxPage });
}

export function inboxRoutes(deps: InboxRouteDeps, read: () => Promise<InboxResponse> = inboxReader(deps)): Hono {
  const { config, marks } = deps;
  const sources: InboxSources = { ...deps, kitUpdates: cached(deps.kitUpdates, config.inboxKitCacheMs) };
  const app = new Hono();

  app.get('/api/inbox', async (c) => c.json(await read()));

  app.post('/api/inbox/dismiss', async (c) => {
    const { id } = await readBody(c);
    if (typeof id !== 'string' || !id) throw new HttpError('id must name an inbox item.');
    const all = await collectInbox(inboxSources(sources, config.inboxRecentDays, config.inboxAnswerTiers, config.skillRepairAfter, config.inboxMemoryFoldAt, config.approvalTimeoutMs), new Set(), { perKind: Infinity, total: Infinity });
    const item = all.items.find((i) => i.id === id);
    if (!item) throw new HttpError('That item is no longer waiting.', 404);
    if (!item.dismiss || item.dismiss.path !== '/api/inbox/dismiss') throw new HttpError('This item is settled where it lives, not dismissed.', 409);
    marks.dismiss(id);
    return c.json(await read());
  });

  return app;
}
