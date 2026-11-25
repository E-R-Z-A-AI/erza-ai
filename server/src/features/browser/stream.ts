import type { Page } from 'playwright-core';
import type { BrowserInputEvent, BrowserStreamEvent } from '../../../../contracts/browser.ts';
import type { Config } from '../../shared/config.ts';
import { HttpError } from '../../shared/http.ts';
import { hostOf, secretFocusHosts } from './inspect.ts';
import type { LiveBrowser } from './sessions.ts';

type Settings = Pick<Config, 'browserStreamQuality' | 'browserStreamMaxWidth' | 'browserViewport' | 'browserInputMaxEvents' | 'browserTextMaxChars' | 'browserKeyMaxChars'>;

// Frames from the active tab only, while someone watches; a slow viewer keeps only the newest frame.
export class Screencast {
  private page: Page | null = null;
  private stopper: { dispose?: () => unknown } | null = null;
  private seq = 0;
  private readonly s: Settings;
  private readonly b: LiveBrowser;

  constructor(s: Settings, b: LiveBrowser) { this.s = s; this.b = b; }

  async follow(): Promise<void> {
    const tab = this.b.watchers.size ? this.b.tabs.get(this.b.active) : undefined;
    const next = tab?.page ?? null;
    if (next === this.page) return;
    await this.stop();
    if (!next || !tab) return;
    this.page = next;
    const { width, height } = this.s.browserViewport;
    const scale = Math.min(1, this.s.browserStreamMaxWidth / width);
    await next.screencast.start({
      quality: this.s.browserStreamQuality, size: { width: Math.round(width * scale), height: Math.round(height * scale) },
      onFrame: ({ data, timestamp, viewportWidth, viewportHeight }) => {
        if (this.b.filling) return;
        const frame: BrowserStreamEvent = { type: 'frame', tabId: tab.id, seq: ++this.seq, at: timestamp, width: viewportWidth, height: viewportHeight, jpeg: data.toString('base64') };
        for (const w of this.b.watchers) w(frame);
      },
    }).catch(() => { this.page = null; });
  }

  async stop(): Promise<void> {
    const page = this.page;
    this.page = null;
    if (page && !page.isClosed()) await page.screencast.stop().catch(() => {});
  }
}

// An SSE writer that never queues frames: while one write is in flight, only the newest event waits.
export function latestOnly(write: (e: BrowserStreamEvent) => Promise<void>): (e: BrowserStreamEvent) => void {
  let waiting: BrowserStreamEvent | null = null;
  const states: BrowserStreamEvent[] = [];
  let busy = false;
  const pump = async () => {
    busy = true;
    try {
      for (;;) {
        const next = states.shift() ?? waiting;
        if (!next) break;
        if (next === waiting) waiting = null;
        await write(next);
      }
    } catch { /* the viewer went away */ } finally { busy = false; }
  };
  return (e) => {
    if (e.type === 'frame') waiting = e; else states.push(e);
    if (!busy) void pump();
  };
}

const BUTTONS = ['left', 'middle', 'right'] as const;
const finite = (n: unknown, max: number): n is number => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= max;

export function checkedEvents(s: Settings, raw: unknown): BrowserInputEvent[] {
  if (!Array.isArray(raw) || raw.length === 0) throw new HttpError('events must be a list of input events.');
  if (raw.length > s.browserInputMaxEvents) throw new HttpError(`At most ${s.browserInputMaxEvents} input events go in one request (ACC_BROWSER_INPUT_MAX_EVENTS).`, 413);
  const { width, height } = s.browserViewport;
  return raw.map((e: Record<string, unknown>) => {
    const at = () => { if (!finite(e.x, width) || !finite(e.y, height)) throw new HttpError('x and y must be inside the page.'); return { x: e.x as number, y: e.y as number }; };
    switch (e?.t) {
      case 'move': return { t: 'move', ...at() };
      case 'down': case 'up': {
        if (!BUTTONS.includes(e.button as never)) throw new HttpError('button must be left, middle or right.');
        const clicks = e.clicks === undefined ? undefined : Number(e.clicks);
        if (clicks !== undefined && !(Number.isInteger(clicks) && clicks >= 1 && clicks <= 3)) throw new HttpError('clicks must be 1 to 3.');
        return { t: e.t, ...at(), button: e.button as 'left', ...(clicks ? { clicks } : {}) };
      }
      case 'wheel': {
        if (typeof e.dx !== 'number' || typeof e.dy !== 'number' || !Number.isFinite(e.dx) || !Number.isFinite(e.dy)) throw new HttpError('dx and dy must be numbers.');
        return { t: 'wheel', ...at(), dx: e.dx, dy: e.dy };
      }
      case 'key': {
        if ((e.phase !== 'down' && e.phase !== 'up') || typeof e.key !== 'string' || !e.key || e.key.length > s.browserKeyMaxChars || typeof e.code !== 'string' || e.code.length > s.browserKeyMaxChars || !Number.isInteger(e.mods)) throw new HttpError('A key event needs phase, key, code and mods.');
        return { t: 'key', phase: e.phase, key: e.key, code: e.code, mods: e.mods as number };
      }
      case 'text': {
        if (typeof e.text !== 'string' || !e.text || e.text.length > s.browserTextMaxChars) throw new HttpError('A text event needs its text.');
        return { t: 'text', text: e.text };
      }
      default: throw new HttpError('Unknown input event.');
    }
  });
}

// shortcut: mods is not applied on mouse events (Playwright's mouse takes none); the panel sends modifier keys as key events.
export async function applyInput(b: LiveBrowser, page: Page, events: BrowserInputEvent[]): Promise<void> {
  let typed = false;
  for (const e of events) {
    if (e.t === 'move') await page.mouse.move(e.x, e.y);
    else if (e.t === 'down' || e.t === 'up') {
      const how = { button: e.button, ...(e.clicks ? { clickCount: e.clicks } : {}) };
      await page.mouse.move(e.x, e.y);
      await (e.t === 'down' ? page.mouse.down(how) : page.mouse.up(how));
    }
    else if (e.t === 'wheel') { await page.mouse.move(e.x, e.y); await page.mouse.wheel(e.dx, e.dy); }
    else if (e.t === 'key') { typed = true; await (e.phase === 'down' ? page.keyboard.down(e.key) : page.keyboard.up(e.key)); }
    else if (e.t === 'text') { typed = true; await page.keyboard.insertText(e.text); }
  }
  const h = b.handoff;
  if (!h) return;
  h.events += events.length;
  const host = hostOf(page.url());
  if (host) h.hosts.add(host);
  if (!typed) return;
  const secret = await secretFocusHosts(page);
  for (const x of secret.length && host ? [host, ...secret] : secret) h.secretHosts.add(x);
}
