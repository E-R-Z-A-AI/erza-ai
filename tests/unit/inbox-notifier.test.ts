import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import type { InboxItem, InboxResponse } from '../../contracts/api.ts';
import { InboxNotifier, noteFor, send, type Note } from '../../server/src/features/inbox/notifier.ts';

const item = (id: string, kind: InboxItem['kind'], title = 'secret memory text') => ({ id, kind, title, projectId: null, projectName: null, detail: '', since: '', tone: 'neutral', open: { label: '', view: 'inbox', projectId: null }, action: null, dismiss: null }) as InboxItem;
const inbox = (items: InboxItem[]) => ({ items }) as InboxResponse;

describe('inbox notes', () => {
  it('says how many of each kind, never what an item says', () => {
    const note = noteFor([item('a', 'approval'), item('m1', 'memory'), item('m2', 'memory')]);
    expect(note.message).toBe("3 new in ERZA's Inbox: 1 decision, 2 memories to keep.");
    expect(note.message).not.toContain('secret');
  });

  it('tells nothing about what already waited at the first look, then only what is new', async () => {
    let now: InboxItem[] = [item('a', 'approval')];
    const told: Note[] = [];
    const warned: string[] = [];
    const n = new InboxNotifier({ read: async () => inbox(now), tell: async (note) => { told.push(note); }, warn: (l) => warned.push(l) });
    await n.check();
    expect(told).toEqual([]);
    now = [item('a', 'approval'), item('s', 'skill')];
    await n.check();
    await n.check();
    expect(told.map((t) => t.message)).toEqual(["1 new in ERZA's Inbox: 1 skill to review."]);
    const failing = new InboxNotifier({ read: async () => { throw new Error('down'); }, tell: async () => {}, warn: (l) => warned.push(l) });
    await failing.check();
    expect(warned[0]).toContain('down');
  });
});

describe('overlapping looks', () => {
  it('does not start a second read while the first is still waiting', async () => {
    let reads = 0;
    let release: () => void = () => {};
    const n = new InboxNotifier({ read: () => { reads++; return new Promise<InboxResponse>((r) => { release = () => r(inbox([])); }); }, tell: async () => {}, warn: () => {} });
    const first = n.check();
    await n.check();
    expect(reads).toBe(1);
    release();
    await first;
    const again = n.check();
    release();
    await again;
    expect(reads).toBe(2);
  });
});

describe('sending a note', () => {
  let server: http.Server | null = null;
  afterEach(() => { server?.close(); server = null; });
  const receiver = (status = 200) => new Promise<{ url: string; got: { headers: http.IncomingHttpHeaders; body: string }[] }>((resolve) => {
    const got: { headers: http.IncomingHttpHeaders; body: string }[] = [];
    server = http.createServer((req, res) => { let body = ''; req.on('data', (c) => { body += c; }); req.on('end', () => { got.push({ headers: req.headers, body }); res.statusCode = status; res.end(); }); });
    server.listen(0, '127.0.0.1', () => resolve({ url: `http://127.0.0.1:${(server!.address() as AddressInfo).port}/topic`, got }));
  });
  const note = { title: 'ERZA', message: "1 new in ERZA's Inbox: 1 decision." };

  it('posts plain text with a Title header, or JSON with text and content keys', async () => {
    const r = await receiver();
    await send({ url: r.url, format: 'text', timeoutMs: 5000 }, note, fetch);
    await send({ url: r.url, format: 'json', timeoutMs: 5000 }, note, fetch);
    expect(r.got[0]).toMatchObject({ body: note.message, headers: { title: 'ERZA' } });
    expect(JSON.parse(r.got[1].body)).toEqual({ title: 'ERZA', message: note.message, text: note.message, content: note.message });
  });

  it('fails plainly when the address refuses', async () => {
    const r = await receiver(403);
    await expect(send({ url: r.url, format: 'text', timeoutMs: 5000 }, note, fetch)).rejects.toThrow('answered 403');
  });
});
