import { describe, expect, it } from 'vitest';
import type { HealthResponse, Project, TrialExport, TrialMarkResponse, TrialResponse } from '../../contracts/api.ts';
import { makeApp, waitFor, type TestApp } from '../support/app.ts';
import { seedDashboardHistory } from '../support/dashboard-history.ts';
import { tempDir } from '../support/fixture.ts';
import { scriptedProvider } from '../support/providers.ts';

const provider = scriptedProvider('claude', async (ctx) => {
  ctx.emit({ kind: 'init', providerSessionId: `t-${Math.random()}` });
  ctx.emit({ kind: 'tool', phase: 'call', toolId: 'a', name: 'Bash', summary: 'git status' });
  ctx.emit({ kind: 'tool', phase: 'call', toolId: 'b', name: 'mcp__erza-tools__knowledge_search', summary: 'orders' });
  ctx.emit({ kind: 'result', ok: true, subtype: 'success', costUsd: 0.2, usage: { input_tokens: 100, cached_input_tokens: 60, output_tokens: 10 } });
});

const start = async (app: TestApp, projectId: string) => {
  const id = (await app.json<{ session: { id: string } }>('/api/sessions', { method: 'POST', body: { projectId, provider: 'claude', prompt: 'go', mode: 'default' } })).body.session.id;
  await waitFor(async () => app.sessions.get(id)?.status === 'completed');
  return id;
};
const measure = (t: TrialResponse, section: string, id: string) => t.sections.find((s) => s.id === section)!.measures.find((m) => m.id === id)!;

describe('field trial routes', () => {
  it('counts a finished session, keeps a mark with its note on this machine, and exports every scope', async () => {
    const app = makeApp({ ACC_TRIAL_NOTE_CHARS: '20', ACC_TRIAL_MIN_COUNT: '2' }, [provider]);
    const p = (await app.json<{ project: Project }>('/api/projects', { method: 'POST', body: { name: 'Alpha' } })).body.project;
    const id = await start(app, p.id);

    const t = (await app.json<TrialResponse>('/api/trial?period=7d')).body;
    expect(t).toMatchObject({ period: '7d', minCount: 2, noteChars: 20, marks: { finished: 1, waiting: [{ sessionId: id, mark: null }] } });
    expect(measure(t, 'sessions', 'ended').now).toEqual({ value: 1, count: 1, enough: false });
    expect(measure(t, 'sessions', 'tokens').now).toMatchObject({ value: 50, count: 1 });
    expect(measure(t, 'tools', 'erza-share').now).toMatchObject({ value: 1, count: 2, enough: true });
    expect(t.sections.find((s) => s.id === 'search')!.gaps.length).toBeGreaterThan(0);

    const put = (body: unknown) => app.request(`/api/trial/marks/${id}`, { method: 'PUT', body });
    expect((await put({ mark: 'great' })).status).toBe(400);
    expect((await put({ mark: 'useful', note: 'x'.repeat(21) })).status).toBe(400);
    expect((await app.request('/api/trial/marks/nope', { method: 'PUT', body: { mark: 'useful' } })).status).toBe(404);
    const saved = (await app.json<TrialMarkResponse>(`/api/trial/marks/${id}`, { method: 'PUT', body: { mark: 'useful', note: '  saved an hour ' } })).body;
    expect(saved.mark).toMatchObject({ mark: 'useful', note: 'saved an hour' });
    const after = (await app.json<TrialResponse>('/api/trial?period=7d')).body;
    expect(after.marks).toMatchObject({ counts: { useful: 1, partly: 0, wasted: 0 }, waiting: [], notes: [{ sessionId: id }] });
    expect(app.store.readJson<Record<string, unknown>>('trial-marks.json', {})[id]).toMatchObject({ mark: 'useful' });
    expect((await app.json<TrialMarkResponse>(`/api/trial/marks/${id}`, { method: 'PUT', body: { mark: null } })).body.mark).toBeNull();

    const e = (await app.json<TrialExport>('/api/trial/export?period=30d')).body;
    expect(e.scopes.map((s) => s.projectName)).toEqual(['All projects', 'Alpha']);
    expect((await app.request('/api/trial?period=year')).status).toBe(400);
    expect((await app.request('/api/trial?projectId=nope')).status).toBe(404);
  });

  it('is gone, page and routes, when the trial is turned off', async () => {
    const app = makeApp({ ACC_TRIAL: '0' }, [provider]);
    expect((await app.request('/api/trial')).status).toBe(404);
    expect((await app.request('/api/trial/marks/x', { method: 'PUT', body: { mark: 'useful' } })).status).toBe(404);
    expect((await app.json<HealthResponse>('/api/health')).body.trial).toBe(false);
  });

  it("reads seeded sessions as their known outcomes, checks the reading against the marks, and exports it", async () => {
    const dir = tempDir('data');
    const seeded = seedDashboardHistory(dir, { days: 14, perDay: 3, readings: true });
    const app = makeApp(seeded.env, [provider], dir);
    const checkout = seeded.projects[0].id;
    const t = (await app.json<TrialResponse>(`/api/trial?period=30d&projectId=${checkout}`)).body;
    const e = (await app.json<TrialExport>('/api/trial/export?period=30d')).body;
    const row = (id: string) => e.readings.find((r) => r.sessionId === id)!;
    for (const s of seeded.readings) expect([s.title, row(s.id).reading?.reading]).toEqual([s.title, s.truth]);

    const undone = row(seeded.readings.find((s) => s.pattern === 'undone')!.id).reading!;
    expect(undone).toMatchObject({ decidedBy: 'undone', facts: [{ id: 'finished' }, { id: 'undone', text: 'you went back to a restore point from before it, 9 minutes after it ended' }] });
    expect(row(seeded.readings.find((s) => s.pattern === 'follow-up')!.id).reading!.facts.find((f) => f.id === 'follow-up')!.text).toBe('you wrote again 40 seconds after a reply');
    expect(row(seeded.readings.find((s) => s.pattern === 'redone')!.id).reading!.facts.at(-1)!.text).toBe('you asked for the same thing again in a new conversation 25 minutes later');

    const marked = seeded.readings.filter((s) => s.mark);
    const agreed = marked.filter((s) => ({ useful: 'useful', mixed: 'partly', wasted: 'wasted' })[s.truth] === s.mark);
    expect(t.readings.agreement).toMatchObject({ marked: marked.length, agreed: agreed.length, enough: true, poor: false });
    expect(t.readings.checked.slice(0, marked.length - agreed.length).map((r) => r.title).sort()).toEqual(marked.filter((s) => !agreed.includes(s)).map((s) => s.title).sort());
    expect(t.marks.waiting[0].reading?.reading).toBe('mixed');
    const counts = t.sections.find((s) => s.id === 'reading')!.measures;
    expect(counts.map((m) => m.id)).toEqual(['reading-useful', 'reading-mixed', 'reading-wasted']);
    expect(counts.reduce((n, m) => n + (m.now.value ?? 0), 0)).toBe(counts[0].now.count);

    const few = makeApp({ ...seeded.env, ACC_TRIAL_READING_MIN_MARKS: '100' }, [provider], dir);
    expect((await few.json<TrialResponse>('/api/trial?period=30d')).body.readings.agreement).toMatchObject({ enough: false, poor: false });
  });
});
