import fs from 'node:fs';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { AssistantRouteResponse, DiscoverResponse, EverythingResponse, KnowledgeQueueState, Project, ProjectCardResponse } from '../../contracts/api.ts';
import { makeApp, waitFor, type TestApp } from '../support/app.ts';
import { removeTree, tempDir } from '../support/fixture.ts';
import { ScriptedChat } from '../support/model-fakes.ts';

const dirs: string[] = [];
afterAll(() => { for (const d of dirs) removeTree(d); });
const temp = (prefix: string) => { const d = tempDir(prefix); dirs.push(d); return d; };
const write = (root: string, rel: string, data: string) => { const f = path.join(root, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, data); };

async function twoProjects(env: Record<string, string> = {}) {
  const app = makeApp({ ACC_ARTIFACT_CACHE_MS: '1', ...env }, [], temp('edata'));
  const rota = temp('rota');
  write(rota, 'README.md', '# Rota\n\nClinic booking app for patients and appointments.\n\nMore text.');
  write(rota, 'package.json', JSON.stringify({ name: 'rota-web', dependencies: { hono: '1' } }));
  write(rota, 'docs/reminders.md', 'Reminders are sent the evening before the appointment. The sentinel word is tangerine.');
  const events = temp('events');
  write(events, 'README.md', '# Events\n\nFootball pitch booking.');
  write(events, 'docs/slots.md', 'A slot is locked for ten minutes during payment. The sentinel word is tangerine too.');
  const add = async (p: string, name: string) => (await app.json<{ project: Project }>('/api/projects', { method: 'POST', body: { path: p, name } })).body.project;
  return { app, rota: await add(rota, 'rota'), events: await add(events, 'events') };
}

const queueIdle = (app: TestApp) => waitFor(async () => { const q = (await app.json<KnowledgeQueueState>('/api/knowledge/queue')).body; return !q.running && !q.waiting.length; }, 20_000);

describe('one search across every project', () => {
  it('returns hits from each project with its name, file and snippet, capped per project', async () => {
    const { app, rota, events } = await twoProjects({ ACC_KNOWLEDGE_EVERYTHING_PER_PROJECT: '1' });
    const first = (await app.json<EverythingResponse>('/api/knowledge/everything?q=tangerine')).body;
    expect(first.hits).toEqual([]);
    expect(first.failed.map((f) => f.id).sort()).toEqual([rota.id, events.id].sort());
    await queueIdle(app);
    const r = await app.json<EverythingResponse>('/api/knowledge/everything?q=tangerine');
    expect(r.status).toBe(200);
    expect(r.body.hits.map((h) => [h.projectId, h.path]).sort()).toEqual([[events.id, 'docs/slots.md'], [rota.id, 'docs/reminders.md']].sort());
    expect(r.body.hits.every((h) => h.projectName && h.snippet.includes('tangerine'))).toBe(true);
    expect(r.body.projects.map((p) => p.hits)).toEqual([1, 1]);
    expect((await app.json('/api/knowledge/everything?q=')).status).toBe(400);
  });
});

describe('project cards and aliases', () => {
  it('builds a card from the project itself and suggests names from it, which are saved only when accepted', async () => {
    const { app, rota } = await twoProjects();
    const { card } = (await app.json<ProjectCardResponse>(`/api/projects/${rota.id}/card`)).body;
    expect(card.about).toBe('Clinic booking app for patients and appointments.');
    expect(card.technologies).toEqual(expect.arrayContaining(['Node.js', 'hono']));
    expect(card.entryFiles).toContain('README.md');
    expect(card.suggestedAliases).toContain('rota-web');
    expect(card.suggestedAliases).not.toContain('Rota');
    expect(card.lastWork?.at).toBeTruthy();
    expect((await app.json<{ project: Project }>(`/api/projects/${rota.id}`, { method: 'PATCH', body: { aliases: [' العيادة ', 'العيادة', 'clinic'] } })).body.project.aliases).toEqual(['العيادة', 'clinic']);
    expect(app.registry.get(rota.id)?.aliases).toEqual(['العيادة', 'clinic']);
    expect((await app.json(`/api/projects/${rota.id}`, { method: 'PATCH', body: { aliases: 'x' } })).status).toBe(400);
    const again = (await app.json<ProjectCardResponse>(`/api/projects/${rota.id}/card`)).body.card;
    expect(again.suggestedAliases).not.toContain('clinic');
  });
});

describe('Find my projects and the index queue', () => {
  it('lists unregistered folders, and a registered project is queued and indexed on its own', async () => {
    const { app } = await twoProjects({ ACC_KNOWLEDGE_AUTO_INDEX: '1' });
    const root = temp('roots');
    write(root, 'alpha/package.json', '{}');
    write(root, 'beta/.git/HEAD', '');
    write(root, 'beta/README.md', 'Beta words: kumquat');
    const found = (await app.json<DiscoverResponse>('/api/projects/discover', { method: 'POST', body: { roots: [root] } })).body;
    expect(found.candidates.map((c) => c.name).sort()).toEqual(['alpha', 'beta']);
    expect((await app.json('/api/projects/discover', { method: 'POST', body: { roots: [] } })).status).toBe(400);

    const beta = (await app.json<{ project: Project }>('/api/projects', { method: 'POST', body: { path: found.candidates.find((c) => c.name === 'beta')!.path } })).body.project;
    await waitFor(async () => {
      const q = (await app.json<KnowledgeQueueState>('/api/knowledge/queue')).body;
      const state = (await app.json<{ files: number }>(`/api/projects/${beta.id}/knowledge/index`)).body;
      return !q.running && q.waiting.length === 0 && state.files > 0;
    }, 20_000);
    expect((await app.json<DiscoverResponse>('/api/projects/discover', { method: 'POST', body: { roots: [root] } })).body.candidates.map((c) => c.name)).toEqual(['alpha']);
  });

  it('indexes the projects it is given one at a time, and asking again for one waiting changes nothing', async () => {
    const { app, rota, events } = await twoProjects();
    const first = (await app.json<{ queued: number } & KnowledgeQueueState>('/api/knowledge/queue', { method: 'POST', body: { projectIds: [rota.id, events.id, rota.id] } })).body;
    expect(first.queued).toBe(2);
    expect(first.running === rota.id || first.waiting.includes(events.id)).toBe(true);
    await waitFor(async () => { const q = (await app.json<KnowledgeQueueState>('/api/knowledge/queue')).body; return !q.running && !q.waiting.length; }, 20_000);
    for (const p of [rota, events]) expect((await app.json<{ files: number }>(`/api/projects/${p.id}/knowledge/index`)).body.files).toBeGreaterThan(0);
  });
});

describe('Ask ERZA names the project', () => {
  const chat = (answer: string) => new ScriptedChat(JSON.stringify({ reason: 't', route: 'answer', target: 'none', confidence: 0.9 }), JSON.stringify({ answer, sources: [] }));
  const ask = (app: TestApp, text: string, projectId?: string) => app.json<AssistantRouteResponse>('/api/assistant/route', { method: 'POST', body: { text, projectId } });

  it('answers from the project a request names by alias, with its name first', async () => {
    const { app, rota } = await twoProjects();
    app.services.models.chat = () => chat('Reminders go out the evening before.');
    await app.json(`/api/projects/${rota.id}`, { method: 'PATCH', body: { aliases: ['العيادة'] } });
    const r = (await ask(app, 'متى ترسل التذكيرات في العيادة')).body;
    expect(r.project).toEqual({ id: rota.id, name: 'rota' });
    expect(r.answer?.text).toBe('rota: Reminders go out the evening before.');
  });

  it('lists a project before its card exists by name only, and builds the card for the next question', async () => {
    const { app } = await twoProjects();
    const first = chat('Two projects.');
    app.services.models.chat = () => first;
    await ask(app, 'how many projects do we have');
    const before = first.calls.at(-1)!.messages.map((m) => m.content).join('\n');
    expect(before).toContain('Registered projects: 2');
    expect(before).toMatch(/\[projects\] - rota$/m);
    await waitFor(async () => {
      const next = chat('Two projects.');
      app.services.models.chat = () => next;
      await ask(app, 'how many projects do we have');
      return /- rota: .*[Hh]ono/.test(next.calls.at(-1)!.messages.map((m) => m.content).join('\n'));
    }, 20_000);
  });

  it('gives every question the list of projects and their technologies, so one about all of them can be answered', async () => {
    const { app, rota, events } = await twoProjects();
    for (const p of [rota, events]) await app.json(`/api/projects/${p.id}/card`);
    const scripted = chat('Two projects; rota uses Hono.');
    app.services.models.chat = () => scripted;
    const r = (await ask(app, 'how many projects do we have and which one uses hono')).body;
    expect(r.answer?.text).toBe('Two projects; rota uses Hono.');
    const given = scripted.calls.at(-1)!.messages.map((m) => m.content).join('\n');
    expect(given).toContain('Registered projects: 2');
    expect(given).toMatch(/- rota: .*[Hh]ono/);
    expect(given).toContain('- events');
  });

  it('keeps the list of all projects when the question is asked from inside one project', async () => {
    const { app, rota, events } = await twoProjects();
    for (const p of [rota, events]) await app.json(`/api/projects/${p.id}/card`);
    const scripted = chat('Two projects.');
    app.services.models.chat = () => scripted;
    await ask(app, 'how many projects do we have', events.id);
    const given = scripted.calls.at(-1)!.messages.map((m) => m.content).join('\n');
    expect(given).toContain('Registered projects: 2');
    expect(given).toMatch(/- rota: .*[Hh]ono/);
  });

  it('leaves a project excluded from memory out of the list, its count and its passages', async () => {
    const { app, rota } = await twoProjects();
    await app.json(`/api/memory/projects/${rota.id}/excluded`, { method: 'PUT', body: { excluded: true } });
    const scripted = chat('One project.');
    app.services.models.chat = () => scripted;
    await ask(app, 'how many projects do we have and what is the sentinel word');
    const given = scripted.calls.at(-1)!.messages.map((m) => m.content).join('\n');
    expect(given).toContain('Registered projects: 1');
    expect(given).toContain('- events');
    expect(given).not.toMatch(/rota|Rota|reminders|evening before/i);
    expect(scripted.calls.map((c) => c.messages.map((m) => m.content).join('\n')).join('\n')).not.toMatch(/rota/i);
  });

  it('lists no more projects than ACC_ASSISTANT_PORTFOLIO_LIMIT, and says how many there are', async () => {
    const { app } = await twoProjects({ ACC_ASSISTANT_PORTFOLIO_LIMIT: '1' });
    const scripted = chat('Two projects.');
    app.services.models.chat = () => scripted;
    await ask(app, 'how many projects do we have');
    const given = scripted.calls.at(-1)!.messages.map((m) => m.content).join('\n');
    expect(given).toContain('Registered projects: 2 (the first 1 listed)');
    expect(given.match(/\[projects\] - (rota|events)/g)).toHaveLength(1);
  });

  it('does not put a guessed project in front of an answer that drew only on the list of projects', async () => {
    const { app, rota, events } = await twoProjects();
    for (const p of [rota, events]) await app.json(`/api/projects/${p.id}/card`);
    app.services.models.chat = () => new ScriptedChat(JSON.stringify({ reason: 't', route: 'answer', target: 'none', confidence: 0.9 }), JSON.stringify({ answer: 'Two projects; rota uses Hono.', sources: ['projects'] }));
    const r = (await ask(app, 'which one uses hono')).body;
    expect(r.answer?.text).toBe('Two projects; rota uses Hono.');
  });

  it('answers across both projects instead of asking when only file hits point at each', async () => {
    const { app } = await twoProjects({ ACC_ASSISTANT_PROJECT_MIN_SCORE: '1' });
    app.services.models.chat = () => new ScriptedChat(JSON.stringify({ reason: 't', route: 'answer', target: 'none', confidence: 0.9 }));
    await app.json('/api/knowledge/everything?q=tangerine');
    await queueIdle(app);
    const r = (await ask(app, 'what is the sentinel word')).body;
    expect(r.choice).toBeUndefined();
    expect(r.project).toBeUndefined();
    expect(r.answer?.text).toBeTruthy();
  });
});
