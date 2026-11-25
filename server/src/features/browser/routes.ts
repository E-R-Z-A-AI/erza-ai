import { Hono, type Context } from 'hono';
import { streamSSE } from 'hono/streaming';
import type { BrowserActionsResponse, BrowserSessionsResponse, BrowserSessionView, BrowserStreamEvent } from '../../../../contracts/browser.ts';
import type { Audit } from '../../shared/audit.ts';
import type { Config } from '../../shared/config.ts';
import { HttpError, readBody } from '../../shared/http.ts';
import { byPersonHere, CREDENTIAL_KEY, type Credential } from '../../shared/security.ts';
import type { BrowserLog } from './action-log.ts';
import { changeControl } from './handoff.ts';
import type { BrowserSessions, LiveBrowser } from './sessions.ts';
import { applyInput, checkedEvents, latestOnly, Screencast } from './stream.ts';
import { checkedUrl, goTo, tabOf } from './tabs.ts';

export interface BrowserRouteDeps { config: Config; sessions: BrowserSessions; log: BrowserLog; audit: Audit; projectExists: (id: string) => boolean }

const TAB_ACTIONS = ['open', 'activate', 'close', 'navigate', 'back', 'forward', 'reload'] as const;

// The state a device away from this computer sees: addresses without their query, and no control.
const forAway = (v: BrowserSessionView): BrowserSessionView => ({ ...v, mayControl: false, tabs: v.tabs.map((t) => { try { const u = new URL(t.url); u.search = ''; u.hash = ''; return { ...t, url: u.href }; } catch { return { ...t, url: '' }; } }) });

// The person's routes: watching needs the paired page; driving needs the person at this computer.
export function browserRoutes(d: BrowserRouteDeps): Hono {
  const { config: c, sessions } = d;
  const app = new Hono();
  const paired = (ctx: Context) => {
    if ((ctx.get(CREDENTIAL_KEY) as Credential | undefined)?.kind !== 'browser') throw new HttpError('The agent browser is watched from the ERZA page.', 403);
  };
  const here = (ctx: Context) => {
    if (!byPersonHere(ctx, c)) throw new HttpError('The agent browser is driven only by the person at this computer, from the ERZA page.', 403);
  };
  const viewOf = (ctx: Context, b: LiveBrowser) => sessions.view(b, byPersonHere(ctx, c));
  const epochOf = (body: Record<string, unknown>) => {
    if (typeof body.epoch !== 'number' || !Number.isInteger(body.epoch)) throw new HttpError('epoch must be the whole number the page last saw.');
    return body.epoch;
  };

  app.get('/api/browser/sessions', async (ctx) => {
    paired(ctx);
    const projectId = ctx.req.query('projectId') || undefined;
    const problem = c.browserEnabled ? await sessions.problem() : null;
    return ctx.json({ sessions: await Promise.all(sessions.list(projectId).map((b) => viewOf(ctx, b))), max: c.browserMaxSessions, enabled: c.browserEnabled, problem: problem?.text ?? null, problemDetail: problem?.detail ?? null } satisfies BrowserSessionsResponse);
  });

  app.post('/api/browser/sessions', async (ctx) => {
    here(ctx);
    const body = await readBody(ctx);
    if (typeof body.projectId !== 'string' || !d.projectExists(body.projectId)) throw new HttpError('projectId must be a project ERZA knows.');
    const url = body.url === undefined ? undefined : checkedUrl(body.url);
    if (body.profileId !== undefined && typeof body.profileId !== 'string') throw new HttpError('profileId must be the id of a saved browser profile.');
    const b = await sessions.start(body.projectId, { kind: 'person', id: 'owner' }, url, body.profileId as string | undefined);
    return ctx.json(await viewOf(ctx, b), 201);
  });

  app.get('/api/browser/sessions/:id', async (ctx) => { paired(ctx); return ctx.json(await viewOf(ctx, sessions.get(ctx.req.param('id')))); });

  app.delete('/api/browser/sessions/:id', async (ctx) => {
    here(ctx);
    await sessions.close(sessions.get(ctx.req.param('id')).id, 'person');
    return ctx.body(null, 204);
  });

  app.get('/api/browser/sessions/:id/stream', (ctx) => {
    if (c.browserRemoteWatch) paired(ctx); else here(ctx);
    const b = sessions.get(ctx.req.param('id'));
    const away = !byPersonHere(ctx, c);
    return streamSSE(ctx, async (s) => {
      let closed = false;
      let wake: (() => void) | null = null;
      const send = latestOnly(async (e: BrowserStreamEvent) => {
        if (away && e.type === 'frame' && (b.handoff || b.filling)) return;
        await s.writeSSE({ data: JSON.stringify(e.type === 'state' && away ? { type: 'state', session: forAway(e.session) } : e) });
        if (e.type === 'closed') { closed = true; wake?.(); }
      });
      s.onAbort(() => { closed = true; wake?.(); });
      send({ type: 'state', session: await viewOf(ctx, b) });
      b.watchers.add(send);
      b.cast ??= new Screencast(c, b);
      await b.cast.follow();
      try {
        while (!closed && b.status !== 'closed') {
          await Promise.race([new Promise<void>((r) => { wake = r; }), new Promise<void>((r) => setTimeout(r, c.streamPingMs))]);
          wake = null;
          if (!closed) await s.write(': ping\n\n');
        }
      } finally {
        b.watchers.delete(send);
        sessions.touch(b);
        await b.cast?.follow();
      }
    });
  });

  app.post('/api/browser/sessions/:id/control', async (ctx) => {
    here(ctx);
    const b = sessions.get(ctx.req.param('id'));
    await changeControl({ ...d, trackers: c.browserTrackerCookies }, b, await readBody(ctx));
    return ctx.json(await viewOf(ctx, b));
  });

  app.post('/api/browser/sessions/:id/input', async (ctx) => {
    here(ctx);
    const b = sessions.get(ctx.req.param('id'));
    const body = await readBody(ctx);
    b.control.current(epochOf(body));
    if (b.control.controller !== 'person') throw new HttpError('Take over the browser before using it.', 409);
    const events = checkedEvents(c, body.events);
    const tab = tabOf(b, typeof body.tabId === 'string' ? body.tabId : undefined);
    await applyInput(b, tab.page, events);
    sessions.touch(b);
    return ctx.body(null, 204);
  });

  app.post('/api/browser/sessions/:id/tabs', async (ctx) => {
    here(ctx);
    const b = sessions.get(ctx.req.param('id'));
    const body = await readBody(ctx);
    b.control.current(epochOf(body));
    const action = body.action as (typeof TAB_ACTIONS)[number];
    if (!TAB_ACTIONS.includes(action)) throw new HttpError(`action must be one of ${TAB_ACTIONS.join(', ')}.`);
    if (b.control.controller !== 'person') throw new HttpError('Take over the browser before changing its pages.', 409);
    const url = body.url === undefined ? undefined : checkedUrl(body.url);
    if (action === 'open') {
      if (b.tabs.size >= c.browserMaxTabs) throw new HttpError(`The browser has ${c.browserMaxTabs} tabs open, the most it may.`, 409);
      const page = await b.context!.newPage();
      const tab = [...b.tabs.values()].find((t) => t.page === page);
      if (tab) { b.active = tab.id; if (url) await goTo(tab, url, c.browserNavTimeoutMs).catch(() => {}); }
    } else {
      const tab = tabOf(b, typeof body.tabId === 'string' ? body.tabId : undefined);
      if (action === 'activate') { b.active = tab.id; await tab.page.bringToFront().catch(() => {}); }
      else if (action === 'close') await tab.page.close();
      else if (action === 'navigate') { if (!url) throw new HttpError('url must be a web address.', 422); await goTo(tab, url, c.browserNavTimeoutMs).catch(() => {}); }
      else if (action === 'back') await tab.page.goBack().catch(() => null);
      else if (action === 'forward') await tab.page.goForward().catch(() => null);
      else await tab.page.reload().catch(() => null);
    }
    sessions.touch(b);
    sessions.changed(b);
    return ctx.json(await viewOf(ctx, b));
  });

  app.get('/api/browser/sessions/:id/actions', async (ctx) => {
    paired(ctx);
    const b = sessions.get(ctx.req.param('id'));
    const after = Number(ctx.req.query('after') ?? 0);
    if (!Number.isInteger(after) || after < 0) throw new HttpError('after must be a whole number.');
    return ctx.json(await d.log.list(b.id, after, c.browserActionsPage) satisfies BrowserActionsResponse);
  });

  return app;
}
