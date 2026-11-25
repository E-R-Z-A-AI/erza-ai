import { describe, expect, it } from 'vitest';
import type { BrowserSessionView } from '../../contracts/browser.ts';
import { FrameGate, type Frame } from '../../web/src/features/browser/frames.ts';
import { buttonOf, InputQueue, isOpaqueKey, isReleaseKey, isTextKey, modsOf, toPage } from '../../web/src/features/browser/input.ts';
import { earlierDomains, offeredDomains, ownerText } from '../../web/src/features/browser/text.ts';

const key = (k: string, m: Partial<{ ctrlKey: boolean; altKey: boolean; metaKey: boolean; shiftKey: boolean }> = {}) => ({ key: k, ctrlKey: false, altKey: false, metaKey: false, shiftKey: false, ...m });

describe('browser panel input', () => {
  it('maps a point on the drawn frame to page pixels and keeps it inside the page', () => {
    const box = { left: 100, top: 50, width: 640, height: 400 };
    const page = { width: 1280, height: 800 };
    expect(toPage(420, 250, box, page)).toEqual({ x: 640, y: 400 });
    expect(toPage(0, 0, box, page)).toEqual({ x: 0, y: 0 });
    expect(toPage(2000, 2000, box, page)).toEqual({ x: 1280, y: 800 });
    expect(toPage(5, 5, { left: 0, top: 0, width: 0, height: 0 }, page)).toEqual({ x: 0, y: 0 });
  });

  it('sends printable keys as text, Arabic and AltGr included, and the rest as key presses', () => {
    expect(isTextKey(key('a'))).toBe(true);
    expect(isTextKey(key('ب'))).toBe(true);
    expect(isTextKey(key('😀'))).toBe(true);
    expect(isTextKey(key('@', { ctrlKey: true, altKey: true }))).toBe(true);
    expect(isTextKey(key('a', { ctrlKey: true }))).toBe(false);
    expect(isTextKey(key('v', { metaKey: true }))).toBe(false);
    expect(isTextKey(key('Enter'))).toBe(false);
    expect(isOpaqueKey('Dead')).toBe(true);
    expect(isOpaqueKey('Process')).toBe(true);
    expect(isOpaqueKey('Tab')).toBe(false);
  });

  it('gives the keyboard back only on Shift+Escape, and encodes modifiers as the contract says', () => {
    expect(isReleaseKey(key('Escape', { shiftKey: true }))).toBe(true);
    expect(isReleaseKey(key('Escape'))).toBe(false);
    expect(modsOf(key('x', { altKey: true, ctrlKey: true, metaKey: true, shiftKey: true }))).toBe(15);
    expect(modsOf(key('x', { ctrlKey: true, shiftKey: true }))).toBe(10);
    expect(buttonOf(2)).toBe('right');
    expect(buttonOf(7)).toBe('left');
  });

  it('collapses moves between flushes and splits a flush at the event limit', () => {
    const q = new InputQueue(3);
    q.push({ t: 'move', x: 1, y: 1 });
    q.push({ t: 'move', x: 2, y: 2 });
    q.push({ t: 'down', x: 2, y: 2, button: 'left' });
    q.push({ t: 'move', x: 3, y: 3 });
    q.push({ t: 'up', x: 3, y: 3, button: 'left' });
    q.push({ t: 'text', text: 'سلام' });
    const batches = q.take();
    expect(batches.map((b) => b.length)).toEqual([3, 2]);
    expect(batches[0][0]).toEqual({ t: 'move', x: 2, y: 2 });
    expect(q.take()).toEqual([]);
  });
});

describe('browser panel frames', () => {
  const frame = (seq: number): Frame => ({ tabId: 't', seq, width: 1, height: 1, jpeg: '' });

  it('draws one frame at a time, skips frames that waited behind a newer one, and never draws an older one', async () => {
    const drawn: number[] = [];
    let release!: () => void;
    const gate = new FrameGate((f) => { drawn.push(f.seq); return f.seq === 1 ? new Promise((r) => { release = r; }) : Promise.resolve(); });
    gate.offer(frame(1));
    gate.offer(frame(2));
    gate.offer(frame(3));
    gate.offer(frame(2));
    release();
    await new Promise((r) => setTimeout(r, 0));
    gate.offer(frame(3));
    gate.offer(frame(4));
    await new Promise((r) => setTimeout(r, 0));
    expect(drawn).toEqual([1, 3, 4]);
  });

  it('keeps drawing after a frame fails to decode', async () => {
    const drawn: number[] = [];
    const gate = new FrameGate(async (f) => { drawn.push(f.seq); if (f.seq === 1) throw new Error('bad jpeg'); });
    gate.offer(frame(1));
    await new Promise((r) => setTimeout(r, 0));
    gate.offer(frame(2));
    await new Promise((r) => setTimeout(r, 0));
    expect(drawn).toEqual([1, 2]);
  });
});

describe('browser panel words', () => {
  const view = (over: Partial<BrowserSessionView>): BrowserSessionView => ({
    id: 'b1', projectId: 'p', owner: { kind: 'session', id: 's1' }, status: 'open', controller: 'person', epoch: 2, tabs: [], viewport: { width: 1280, height: 800 },
    profile: null, authorityDomains: [], pending: null, refusals: [], mayControl: true, createdAt: '', lastActiveAt: '', expiresAt: '', ...over,
  });

  it('offers the signed-in sites and the open tabs\' sites, without a blank tab', () => {
    const s = view({ authorityDomains: ['mail.example.com'], tabs: [
      { tabId: '1', url: 'https://www.shop.example/cart', title: 'Cart', active: true },
      { tabId: '2', url: 'about:blank', title: '', active: false },
      { tabId: '3', url: 'https://mail.example.com/', title: 'Mail', active: false },
    ] });
    expect(offeredDomains(s)).toEqual(['www.shop.example', 'shop.example', 'mail.example.com']);
  });

  it('lists the sites open in a tab before the ones signed in before the take-over, and folds those away', () => {
    const s = view({ authorityDomains: ['login.microsoftonline.com', 'login.live.com', 'shop.example'], tabs: [{ tabId: '1', url: 'https://shop.example/account', title: 'Account', active: true }] });
    expect(offeredDomains(s)).toEqual(['shop.example', 'login.microsoftonline.com', 'login.live.com']);
    expect(earlierDomains(s)).toEqual(['login.microsoftonline.com', 'login.live.com']);
  });

  it('names who uses a browser from this conversation\'s side', () => {
    expect(ownerText({ kind: 'session', id: 's1' }, 's1')).toBe('This conversation');
    expect(ownerText({ kind: 'session', id: 's2' }, 's1')).toBe('Another conversation');
    expect(ownerText({ kind: 'person', id: 'owner' })).toBe('Started by you');
  });
});
