import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SecretVault } from '../../server/src/features/access/index.ts';
import { createApprovalChannels } from '../../server/src/features/approval-channels/service.ts';
import type { TelegramApi } from '../../server/src/shared/telegram-api.ts';
import { TelegramLink } from '../../server/src/features/approval-channels/telegram-link.ts';
import { TelegramPoller } from '../../server/src/shared/telegram-poller.ts';
import { ServiceCatalog } from '../../server/src/features/connections/catalog.ts';
import { Poller } from '../../server/src/features/connections/poller.ts';
import { EventBus, HeadWatcher } from '../../server/src/features/events/index.ts';
import { RunService } from '../../server/src/features/workflows/engine/service.ts';
import { InboxTrigger } from '../../server/src/features/workflows/triggers/inbox-trigger.ts';
import { Subscribers } from '../../server/src/features/workflows/triggers/subscribers.ts';
import { approvalChannelsConfig } from '../../server/src/shared/config/approval-channels.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { readHeadSha } from '../../server/src/shared/git-head.ts';
import { IdleGate } from '../../server/src/shared/idle-gate.ts';
import { perfCounts } from '../../server/src/shared/perf-counters.ts';
import { Store } from '../../server/src/shared/store.ts';
import { KeyVault } from '../../server/src/shared/vault.ts';
import { isolatedEnv } from '../support/app.ts';
import { git, plainRepo, removeTree, tempDir } from '../support/fixture.ts';

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const dirs: string[] = [];
afterEach(() => { vi.useRealTimers(); for (const d of dirs.splice(0)) removeTree(d); });
const fresh = () => { const dir = tempDir('idle-timers'); dirs.push(dir); return new Store(dir); };
const TOKEN = '123456:ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const linkOf = (store: Store) => {
  const config = loadConfig({ ...isolatedEnv(store.dir), ACC_VAULT_PASSPHRASE: 'p' });
  return { link: new TelegramLink(store, new SecretVault(new KeyVault(config, store, undefined, 'linux', 'k.json')), { pairMs: 60_000, pairTries: 3 }), config };
};

describe('the head watcher', () => {
  it('reads HEAD from git files, starts no process per tick, and still sees a commit', async () => {
    const root = plainRepo('head-files');
    const bus = new EventBus();
    const moved: { from: string | null; to: string }[] = [];
    bus.on((e) => { if (e.name === 'git-head-moved') moved.push({ from: e.from, to: e.to }); });
    const watcher = new HeadWatcher({ projects: () => [{ id: 'p', path: root }], head: async (f) => readHeadSha(f), intervalMs: 0 }, bus);
    const spawns = () => perfCounts()['process-spawn'] ?? 0;
    const before = spawns();
    for (let i = 0; i < 5; i++) await watcher.check();
    expect(spawns()).toBe(before);
    expect(moved).toHaveLength(0);
    fs.writeFileSync(path.join(root, 'more.txt'), 'x');
    git(root, 'add', '-A');
    git(root, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-q', '-m', 'second');
    await watcher.check();
    expect(moved).toHaveLength(1);
    expect(moved[0].to).toBe(git(root, 'rev-parse', 'HEAD').trim());
    expect(spawns()).toBe(before);
  });

  it('follows packed refs, a detached HEAD, a linked worktree and a folder inside the repository', () => {
    const root = plainRepo('head-shapes');
    const sha = git(root, 'rev-parse', 'HEAD').trim();
    expect(readHeadSha(root)).toBe(sha);
    git(root, 'pack-refs', '--all');
    expect(fs.existsSync(path.join(root, '.git', 'packed-refs'))).toBe(true);
    expect(readHeadSha(root)).toBe(sha);
    const inside = path.join(root, 'sub', 'dir');
    fs.mkdirSync(inside, { recursive: true });
    expect(readHeadSha(inside)).toBe(sha);
    const linked = path.join(tempDir('head-linked'), 'wt');
    git(root, 'worktree', 'add', '-q', '-b', 'side', linked);
    expect(readHeadSha(linked)).toBe(sha);
    git(root, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-q', '--allow-empty', '-m', 'main moves');
    expect(readHeadSha(linked)).toBe(sha);
    git(linked, 'checkout', '-q', '--detach');
    expect(readHeadSha(linked)).toBe(sha);
    expect(readHeadSha(tempDir('head-none'))).toBeNull();
  });
});

describe('the workflow listener table', () => {
  const published = [{ id: 'w1', publishedVersionId: 'v1', active: true }];
  const world = () => {
    let revision = 0;
    let lists = 0;
    const workflows = {
      get revision() { return revision; },
      list: async () => { lists++; return published as never; },
      version: async () => ({ definition: { entry: 's', inputs: {}, nodes: [{ id: 's', type: 'trigger.inbox', config: { kinds: ['health'] } }] } }) as never,
    };
    const subscribers = new Subscribers({ workflows, service: { start: async () => 'r' } as never, warn: () => {} });
    return { subscribers, lists: () => lists, bump: () => { revision++; } };
  };

  it('asks the database once until a publish, switch or removal moves the revision', async () => {
    const w = world();
    for (let i = 0; i < 10; i++) expect(await w.subscribers.of('trigger.inbox')).toHaveLength(1);
    expect(w.lists()).toBe(1);
    w.bump();
    await w.subscribers.of('trigger.inbox');
    expect(w.lists()).toBe(2);
  });

  it('does not read the Inbox on any tick while no workflow listens, and learns what waits once one does', async () => {
    let listening = false;
    let reads = 0;
    const subscribers = { of: async () => (listening ? [{ workflowId: 'w', config: { kinds: ['health'] } }] : []), start: async () => 'r' } as unknown as Subscribers;
    const trigger = new InboxTrigger({ subscribers, read: async () => { reads++; return { items: [], counts: {}, total: 0, unavailable: [] } as never; }, warn: () => {}, idleMs: 60_000 });
    for (let i = 0; i < 10; i++) await trigger.check();
    expect(reads).toBe(0);
    listening = true;
    await trigger.check();
    expect(reads).toBe(1);
  });

  it('reads the Inbox again only after something changed or the idle wait passed', async () => {
    let reads = 0;
    const subscribers = { of: async () => [{ workflowId: 'w', config: { kinds: ['health'] } }], start: async () => 'r' } as unknown as Subscribers;
    const trigger = new InboxTrigger({ subscribers, read: async () => { reads++; return { items: [], counts: {}, total: 0, unavailable: [] } as never; }, warn: () => {}, idleMs: 60_000 });
    await trigger.check();
    for (let i = 0; i < 5; i++) await trigger.check();
    expect(reads).toBe(1);
    trigger.poke();
    await trigger.check();
    expect(reads).toBe(2);
  });

  it('the idle gate lets a tick through after a poke or after the idle wait, and always at 0', () => {
    vi.useFakeTimers();
    const gate = new IdleGate(1000);
    expect(gate.due()).toBe(true);
    expect(gate.due()).toBe(false);
    gate.poke();
    expect(gate.due()).toBe(true);
    vi.advanceTimersByTime(1001);
    expect(gate.due()).toBe(true);
    const always = new IdleGate(0);
    expect([always.due(), always.due()]).toEqual([true, true]);
  });
});

describe('the Telegram poller', () => {
  const setup = async (paired: boolean, updates: () => Promise<unknown[]>, settings: { pauseMs: number; seconds: number; backoffMaxMs: number; idleWaitMs?: number }) => {
    const { link } = linkOf(fresh());
    if (paired) { await link.setToken(TOKEN); link.startPairing(); }
    let calls = 0;
    const api = { updates: async () => { calls++; return updates(); } } as unknown as TelegramApi;
    const poller = new TelegramPoller({ api, handle: async () => {}, active: () => link.active(), offset: link.offset, settings, warn: () => {} });
    return { poller, link, calls: () => calls };
  };

  it('backs off when an empty answer comes back at once instead of asking again each pause', async () => {
    const t = await setup(true, async () => [], { pauseMs: 10, seconds: 25, backoffMaxMs: 80 });
    t.poller.start();
    await wait(400);
    t.poller.stop();
    expect(t.calls()).toBeLessThan(10);
    expect(t.calls()).toBeGreaterThan(2);
  });

  it('keeps the plain pause when the answer was held for the long poll or carried news', async () => {
    const held = await setup(true, async () => { await wait(40); return []; }, { pauseMs: 5, seconds: 0.05, backoffMaxMs: 500 });
    held.poller.start();
    await wait(300);
    held.poller.stop();
    expect(held.calls()).toBeGreaterThan(4);
  });

  it('does not look at all while no token is saved, and starts at once when pairing begins', async () => {
    const t = await setup(false, async () => [], { pauseMs: 10, seconds: 25, backoffMaxMs: 80, idleWaitMs: 60_000 });
    let statuses = 0;
    const status = t.link.status.bind(t.link);
    t.link.status = () => { statuses++; return status(); };
    t.poller.start();
    await wait(200);
    expect(statuses).toBe(1);
    expect(t.calls()).toBe(0);
    await t.link.setToken(TOKEN);
    t.link.startPairing();
    t.poller.resume();
    await wait(100);
    expect(t.calls()).toBeGreaterThan(0);
    t.poller.stop();
  });
});

describe('approval reminders', () => {
  const build = async (open: () => Promise<unknown[]>) => {
    const store = fresh();
    const { link, config } = linkOf(store);
    await link.setToken(TOKEN);
    store.writeJson('approval-telegram.json', { paired: { chatId: '1', userId: '1', at: '2026-01-01T00:00:00.000Z' } });
    let opens = 0;
    const fetchFn = (async () => new Response(JSON.stringify({ ok: true, result: { message_id: 1 } }))) as unknown as typeof fetch;
    const channels = createApprovalChannels({
      config: { ...approvalChannelsConfig({ ...isolatedEnv(store.dir), ACC_APPROVAL_CHANNEL_POLL_SECONDS: '0' }), approvalRemindCheckMs: 30, approvalRemindBeforeMs: 60_000 },
      store, vault: new SecretVault(new KeyVault(config, store, undefined, 'linux', 'k.json')), fetchFn, audit: () => {}, warn: () => {},
      open: async () => { opens++; return open() as never; }, decide: async () => {}, outcome: async () => null, on: () => () => {},
    });
    return { channels, opens: () => opens };
  };

  it('schedules no reminder pass while nothing is open', async () => {
    const t = await build(async () => []);
    t.channels.start();
    await wait(300);
    t.channels.stop();
    expect(t.opens()).toBe(1);
  });

  it('keeps passing while an approval is open and stops when it closes', async () => {
    const cards = [{ runId: 'r1', interruptId: 'i1', workflowId: 'w1', workflowName: 'W', step: 's', question: 'Send?', why: '', preview: '', onApprove: '', onReject: '', risk: null, dueAt: null, since: 'now', canNote: false, remember: null }];
    let live = cards;
    const t = await build(async () => live);
    t.channels.start();
    await vi.waitFor(() => expect(t.opens()).toBeGreaterThan(3), { timeout: 5000 });
    live = [];
    let settled = -1;
    await vi.waitFor(async () => { const before = t.opens(); await wait(150); expect(t.opens()).toBe(before); settled = before; }, { timeout: 5000 });
    await wait(250);
    t.channels.stop();
    expect(t.opens()).toBe(settled);
  });
});

describe('service connection polling', () => {
  const rss = {
    id: 'feed', name: 'Feed', category: 'content', icon: 'rss', docs: 'https://example.invalid', summary: 's', baseUrl: 'http://x.invalid', auth: { kind: 'none' }, settings: {}, actions: [],
    triggers: [{ kind: 'polling', id: 'new', title: 'New', summary: 's', request: { path: '/f' }, itemsPath: 'items', idPath: 'id' }],
  };
  const world = (backoff: number) => {
    let sends = 0;
    let items: { id: string }[] = [{ id: 'a' }];
    const polls: { id: string; setPoll: unknown }[] = [];
    const state = new Map<string, unknown>();
    const store = { list: () => [{ id: 'c1', name: 'feed', service: 'feed', settings: {} }], get: () => ({ id: 'c1', name: 'feed', service: 'feed', settings: {} }), poll: (k: string) => state.get(k), setPoll: (k: string, v: unknown) => { state.set(k, v); polls.push({ id: k, setPoll: v }); } };
    const calls = { poll: async () => { sends++; return { ok: true, status: 200, body: { items } }; }, send: async () => ({ ok: true, status: 200, body: {} }) };
    const config = { connectionPollMs: 100, connectionPollMinMs: 100, connectionPollMaxMs: 10_000, connectionPollBackoff: backoff, connectionPollPages: 1, connectionSeenIds: 50 };
    const poller = new Poller({ config: config as never, catalog: { get: () => rss } as never, store: store as never, calls: calls as never, deliver: async () => 1, listening: async () => true, warn: () => {} });
    return { poller, sends: () => sends, set: (v: { id: string }[]) => { items = v; } };
  };

  it('waits longer between checks that find nothing, and checks promptly again after a new item', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    const w = world(3);
    const at: number[] = [];
    for (let s = 0; s <= 2000; s += 50) {
      const before = w.sends();
      await w.poller.tick();
      if (w.sends() > before) at.push(s);
      vi.advanceTimersByTime(50);
    }
    const gaps = at.slice(1).map((v, i) => v - at[i]);
    expect(gaps.slice(0, 4)).toEqual([100, 200, 300, 300]);
    expect(gaps.every((g) => g <= 300)).toBe(true);
    w.set([{ id: 'b' }, { id: 'a' }]);
    for (let i = 0; i < 8; i++) { await w.poller.tick(); vi.advanceTimersByTime(50); }
    const after = w.sends();
    vi.advanceTimersByTime(100);
    await w.poller.tick();
    expect(w.sends()).toBeGreaterThan(after - 1);
  });

  it('keeps the plain interval when the backoff is 1', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    const w = world(1);
    for (let s = 0; s < 1000; s += 50) { await w.poller.tick(); vi.advanceTimersByTime(50); }
    expect(w.sends()).toBe(10);
  });

  it('parses the imported service files once until the folder changes', () => {
    const dir = tempDir('catalog-held');
    dirs.push(dir);
    const catalog = new ServiceCatalog(path.join(dir, 'mine'), path.join(dir, 'none'));
    const spy = vi.spyOn(fs, 'readFileSync');
    catalog.saveUser({ ...rss, id: 'one' } as never);
    expect(catalog.get('one')).toBeDefined();
    const reads = spy.mock.calls.length;
    for (let i = 0; i < 20; i++) catalog.get('one');
    expect(spy.mock.calls.length).toBe(reads);
    catalog.removeUser('one');
    expect(catalog.get('one')).toBeUndefined();
    spy.mockRestore();
  });
});

describe('the workflow run sweep', () => {
  const sweepWith = (open: boolean, retention: { days: number; batch: number; everyMs?: number } | undefined) => {
    const calls: string[] = [];
    const rec = (name: string, value: unknown) => async () => { calls.push(name); return value; };
    const runs = {
      releaseAnswering: rec('release', 0), anyOpen: rec('anyOpen', open), orphans: rec('orphans', []), pruneFinished: rec('prune', 0),
      waitersOfEnded: rec('w1', []), parentsOfEndedChildren: rec('w2', []), parkedOnAnswered: rec('w3', []), dueInterrupts: rec('due', []), openOf: rec('openOf', []),
    };
    const service = new RunService({ runs, ...(retention ? { retention } : {}) } as never);
    return { service, calls };
  };

  it('asks one question and nothing else while no run is open', async () => {
    const w = sweepWith(false, undefined);
    await w.service.sweep();
    w.calls.length = 0;
    for (let i = 0; i < 5; i++) await w.service.sweep();
    expect(w.calls).toEqual(Array(5).fill('anyOpen'));
  });

  it('does the full pass while a run is open, and prunes on its own schedule', async () => {
    const w = sweepWith(true, { days: 30, batch: 10, everyMs: 3_600_000 });
    await w.service.sweep();
    await w.service.sweep();
    expect(w.calls.filter((c) => c === 'orphans')).toHaveLength(2);
    expect(w.calls.filter((c) => c === 'prune')).toHaveLength(1);
    const idle = sweepWith(false, { days: 30, batch: 10, everyMs: 3_600_000 });
    await idle.service.sweep();
    await idle.service.sweep();
    expect(idle.calls.filter((c) => c === 'prune')).toHaveLength(1);
    expect(idle.calls).not.toContain('orphans');
  });
});
