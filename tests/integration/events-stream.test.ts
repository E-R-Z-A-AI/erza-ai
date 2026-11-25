import { describe, expect, it } from 'vitest';
import { makeApp, waitFor } from '../support/app.ts';
import { scriptedProvider } from '../support/providers.ts';

describe('GET /api/events', () => {
  const app = makeApp();

  it('refuses a session token and an anonymous caller', async () => {
    const token = app.sessions.tokens.issue({ sessionId: 's1', projectId: 'p1' });
    expect((await app.request('/api/events', { token })).status).toBe(403);
    expect((await app.request('/api/events', { token: null })).status).toBe(401);
  });

  it('streams only the live event names, with ids and nothing else', async () => {
    const response = await app.request('/api/events');
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('text/event-stream');
    const reader = response.body!.getReader();
    const decoder = new TextDecoder();
    let text = decoder.decode((await reader.read()).value);
    const { events } = app.services;
    events.emit({ name: 'git-head-moved', projectId: 'p1', from: null, to: 'abc' });
    events.emit({ name: 'policy-changed', level: 'user', levelId: 'secret-level' });
    events.emit({ name: 'session-settled', projectId: 'p1', sessionId: 's1', status: 'completed', unattended: false });
    events.emit({ name: 'workflow-run-finished', runId: 'r1', workflowId: 'w1', outcome: 'finished' });
    while (!text.includes('r1')) text += decoder.decode((await reader.read()).value);
    await reader.cancel();
    const data = text.split('\n').filter((l) => l.startsWith('data:')).map((l) => JSON.parse(l.slice(5)));
    expect(data).toEqual([{ name: 'session-settled', projectId: 'p1', sessionId: 's1' }, { name: 'workflow-run-finished', runId: 'r1' }]);
  });

  it('streams session-started when a turn begins running, before session-settled', async () => {
    const runner = scriptedProvider('runner', async (ctx) => { ctx.emit({ kind: 'init', providerSessionId: 'x' }); ctx.emit({ kind: 'result', ok: true, subtype: 'success', text: 'done' }); });
    const own = makeApp({}, [runner]);
    const p = (await own.json<{ project: { id: string } }>('/api/projects', { method: 'POST', body: { name: `S${Math.random().toString(36).slice(2, 8)}` } })).body.project;
    const seen: string[] = [];
    own.services.events.on((e) => { if ('sessionId' in e) seen.push(`${e.name}:${e.sessionId}`); });
    const record = own.sessions.create(own.registry.get(p.id)!, 'runner', 'go', 'default');
    await waitFor(async () => seen.some((s) => s.startsWith('session-settled')), 10_000);
    expect(seen).toEqual([`session-started:${record.id}`, `session-settled:${record.id}`]);
  });
});
