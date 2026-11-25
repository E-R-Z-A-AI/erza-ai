import fs from 'node:fs';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { MemoryEntry, MemoryResponse, Project } from '../../contracts/api.ts';
import { sessionExtras } from '../../server/src/session-context.ts';
import { makeApp, type TestApp } from '../support/app.ts';
import { plainRepo, removeTree } from '../support/fixture.ts';

const dirs: string[] = [];
afterAll(() => { for (const d of dirs) removeTree(d); });

const register = async (app: TestApp, name: string) => {
  const root = plainRepo('mem', name);
  dirs.push(root);
  return (await app.json<{ project: Project }>('/api/projects', { method: 'POST', body: { path: root } })).body.project;
};
const add = (app: TestApp, body: Record<string, unknown>) => app.json<MemoryResponse>('/api/memory/entries', { method: 'POST', body });
const extras = (app: TestApp, project: Project) => {
  const { config, library, connections, memory, registry } = app.services;
  return sessionExtras({ config, library, connections, memory })(registry.require(project.id), null);
};

describe('the profile', () => {
  it('saves, reads back, and refuses text over the limit', async () => {
    const app = makeApp({ ACC_MEMORY_IDENTITY_CHARS: '20' });
    const saved = await app.json<MemoryResponse>('/api/memory/identity', { method: 'PUT', body: { identity: 'I am a designer.\r\n' } });
    expect(saved.status).toBe(200);
    expect(saved.body.identity).toBe('I am a designer.\n');
    expect((await app.json('/api/memory/identity', { method: 'PUT', body: { identity: 'x'.repeat(21) } })).status).toBe(400);
    expect((await app.json('/api/memory/identity', { method: 'PUT', body: { identity: 5 } })).status).toBe(400);
    expect((await app.json<MemoryResponse>('/api/memory')).body.identity).toBe('I am a designer.\n');
  });
});

describe('entries', () => {
  it('adds, edits and removes one, with kind and scope', async () => {
    const app = makeApp();
    const p = await register(app, 'alpha');
    const created = await add(app, { text: '  Prefers short answers  ', kind: 'preference', projectId: p.id });
    expect(created.status).toBe(201);
    const [entry] = created.body.entries;
    expect(entry).toMatchObject({ text: 'Prefers short answers', kind: 'preference', projectId: p.id });

    // An edit writes a new entry that supersedes the old one, which stays in the history.
    const everywhere = await app.json<MemoryResponse>(`/api/memory/entries/${entry.id}`, { method: 'PATCH', body: { projectId: null, kind: 'decision', text: 'Uses metric' } });
    const edited = everywhere.body.entries[0];
    expect(edited).toMatchObject({ text: 'Uses metric', kind: 'decision', projectId: null, supersedes: [entry.id] });
    expect(everywhere.body.history.find((e) => e.id === entry.id)).toMatchObject({ status: 'superseded' });
    expect((await app.json(`/api/memory/entries/${entry.id}`, { method: 'PATCH', body: { text: 'again' } })).status).toBe(409);
    const kept = await app.json<MemoryResponse>(`/api/memory/entries/${edited.id}`, { method: 'PATCH', body: { text: 'Uses metric units' } });
    const current = kept.body.entries[0];
    expect(current).toMatchObject({ text: 'Uses metric units', kind: 'decision', projectId: null });

    expect((await app.json<MemoryResponse>(`/api/memory/entries/${current.id}`, { method: 'DELETE' })).body.entries).toEqual([]);
    expect((await app.json(`/api/memory/entries/${current.id}`, { method: 'DELETE' })).status).toBe(404);
  });

  it('defaults to a fact and refuses empty text, an unknown kind, an unknown project and over-long text', async () => {
    const app = makeApp({ ACC_MEMORY_ENTRY_CHARS: '10' });
    expect((await add(app, { text: 'fine' })).body.entries[0].kind).toBe('fact');
    expect((await add(app, { text: '   ' })).status).toBe(400);
    expect((await add(app, { text: 'ok', kind: 'rumour' })).status).toBe(400);
    expect((await add(app, { text: 'x'.repeat(11) })).status).toBe(400);
    expect((await add(app, { text: 'ok', projectId: 'nope' })).status).toBeGreaterThanOrEqual(400);
  });

  it('stops at the entry limit', async () => {
    const app = makeApp({ ACC_MEMORY_ENTRY_LIMIT: '2' });
    await add(app, { text: 'one' });
    await add(app, { text: 'two' });
    expect((await add(app, { text: 'three' })).status).toBe(400);
  });

  it('refuses ids that point outside the entries folder and leaves the file alone', async () => {
    const app = makeApp();
    const outside = path.join(app.config.memoryDir, 'identity.md');
    fs.mkdirSync(app.config.memoryDir, { recursive: true });
    fs.writeFileSync(outside, 'secret profile');
    for (const id of ['..%2Fidentity', '..%2F..%2Fidentity', '%2E%2E%2Fidentity']) {
      expect((await app.json(`/api/memory/entries/${id}`, { method: 'DELETE' })).status).toBe(404);
      expect((await app.json(`/api/memory/entries/${id}`, { method: 'PATCH', body: { text: 'overwritten' } })).status).toBe(404);
    }
    expect(fs.readFileSync(outside, 'utf8')).toBe('secret profile');
  });

  it('reads a hand-written file without a header as a fact for every project', async () => {
    const app = makeApp();
    const dir = path.join(app.config.memoryDir, 'entries');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'by-hand.md'), 'Works in Amman.\r\n');
    fs.writeFileSync(path.join(dir, 'empty.md'), '---\nkind: fact\n---\n');
    fs.writeFileSync(path.join(dir, 'bad name.md'), 'ignored');
    const entries = (await app.json<MemoryResponse>('/api/memory')).body.entries;
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ id: 'by-hand', kind: 'fact', text: 'Works in Amman.', projectId: null });
  });
});

describe('what a session is given', () => {
  const stamp = (app: TestApp, id: string, createdAt: string) => {
    const file = path.join(app.config.memoryDir, 'entries', `${id}.md`);
    fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace(/created: .*/, `created: ${createdAt}`));
  };

  it('takes newest first within the character budget and only this project or every project', async () => {
    const app = makeApp({ ACC_MEMORY_CONTEXT_CHARS: '15' });
    const a = await register(app, 'alpha');
    const b = await register(app, 'beta');
    const ids: string[] = [];
    for (const [text, projectId] of [['oldest', null], ['for-beta', b.id], ['for-alpha', a.id], ['newest', null]] as const) ids.push((await add(app, { text, projectId })).body.entries.find((e) => e.text === text)!.id);
    ids.forEach((id, i) => stamp(app, id, `2026-01-0${i + 1}T00:00:00.000Z`));

    const texts = (project: Project) => app.services.memory.forSession(project.id).entries.map((e: MemoryEntry) => e.text);
    expect(texts(a)).toEqual(['newest', 'for-alpha']);
    expect(texts(b)).toEqual(['newest', 'for-beta']);
  });

  it('tells everything that fits; past the budget, the entries matching the request, still newest first', async () => {
    const app = makeApp({ ACC_MEMORY_CONTEXT_CHARS: '75' });
    const p = await register(app, 'alpha');
    const ids: string[] = [];
    for (const text of ['Invoices go out on the first', 'Deploy only on weekdays', 'Use pnpm, not npm', 'Prefer short answers']) ids.push((await add(app, { text })).body.entries.find((e) => e.text === text)!.id);
    ids.forEach((id, i) => stamp(app, id, `2026-01-0${i + 1}T00:00:00.000Z`));
    const told = (request: string) => app.services.memory.forSession(p.id, request).entries.map((e: MemoryEntry) => e.text);

    expect(told('')).toEqual(['Prefer short answers', 'Use pnpm, not npm', 'Deploy only on weekdays']);
    expect(told('Can we deploy the invoices today?')).toEqual(['Prefer short answers', 'Deploy only on weekdays', 'Invoices go out on the first']);
  });

  it('puts the profile and entries in the preamble and says so in the capabilities', async () => {
    const app = makeApp();
    const p = await register(app, 'alpha');
    await app.json('/api/memory/identity', { method: 'PUT', body: { identity: 'I run a bakery.' } });
    await add(app, { text: 'Never use em dashes', kind: 'preference' });
    const e = await extras(app, p);
    expect(e.preamble).toContain('I run a bakery.');
    expect(e.preamble).toContain('preference');
    expect(e.preamble).toContain('Never use em dashes');
    expect(e.capabilities!.memory).toEqual({ identity: true, entries: 1 });
  });

  it('withholds everything while paused or for an excluded project, and reports why', async () => {
    const app = makeApp();
    const a = await register(app, 'alpha');
    const b = await register(app, 'beta');
    await app.json('/api/memory/identity', { method: 'PUT', body: { identity: 'I run a bakery.' } });
    await add(app, { text: 'Never use em dashes' });

    await app.json(`/api/memory/projects/${a.id}/excluded`, { method: 'PUT', body: { excluded: true } });
    const excluded = await extras(app, a);
    expect(excluded.preamble ?? '').not.toContain('bakery');
    expect(excluded.preamble ?? '').not.toContain('em dashes');
    expect(excluded.capabilities!.memory).toEqual({ identity: false, entries: 0, withheld: 'excluded' });
    expect((await extras(app, b)).capabilities!.memory?.withheld).toBeUndefined();

    await app.json('/api/memory/paused', { method: 'PUT', body: { paused: true } });
    const paused = await extras(app, b);
    expect(paused.preamble ?? '').not.toContain('bakery');
    expect(paused.capabilities!.memory?.withheld).toBe('paused');

    await app.json('/api/memory/paused', { method: 'PUT', body: { paused: false } });
    await app.json(`/api/memory/projects/${a.id}/excluded`, { method: 'PUT', body: { excluded: false } });
    expect((await extras(app, a)).preamble).toContain('bakery');
  });

  it('refuses a non-boolean pause or exclusion and an unknown project', async () => {
    const app = makeApp();
    expect((await app.json('/api/memory/paused', { method: 'PUT', body: { paused: 'yes' } })).status).toBe(400);
    expect((await app.json('/api/memory/projects/nope/excluded', { method: 'PUT', body: { excluded: true } })).status).toBeGreaterThanOrEqual(400);
  });
});

describe('removing a project', () => {
  it('detaches its entries and drops its exclusion, so adding the folder again brings back neither', async () => {
    const app = makeApp();
    const p = await register(app, 'alpha');
    const entryId = (await add(app, { text: 'Alpha uses tabs', projectId: p.id })).body.entries[0].id;
    await app.json(`/api/memory/projects/${p.id}/excluded`, { method: 'PUT', body: { excluded: true } });

    expect((await app.json(`/api/projects/${p.id}`, { method: 'DELETE' })).status).toBe(200);
    const after = (await app.json<MemoryResponse>('/api/memory')).body;
    expect(after.excludedProjects).toEqual([]);
    expect(after.entries.find((e) => e.id === entryId)?.projectId).toBe(`removed-${p.id}`);

    const again = await app.json<{ project: Project }>('/api/projects', { method: 'POST', body: { path: p.path } });
    expect(again.body.project.id).toBe(p.id);
    expect(app.services.memory.forSession(p.id).entries).toEqual([]);
    expect(app.services.memory.withheld(p.id)).toBeNull();
  });
});
