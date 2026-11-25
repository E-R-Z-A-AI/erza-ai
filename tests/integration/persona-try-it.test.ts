import { describe, expect, it } from 'vitest';
import type { PersonaPreviewResponse, PersonaResponse, PersonaTestsResponse, PersonaTestsRunResponse, PersonaTryResponse } from '../../contracts/api.ts';
import { makeApp, type TestApp } from '../support/app.ts';
import { scriptedProvider } from '../support/providers.ts';

const idle = scriptedProvider('idle', async (ctx) => { ctx.emit({ kind: 'result', ok: true, subtype: 'success' }); });

type Msg = { role: string; content: string };
const draft = (over: Record<string, unknown> = {}) => ({
  identity: { name: 'Tutor', symbol: null, purpose: '' },
  personality: { traits: { picks: [], other: [] }, thinking: null, tone: null, language: 'auto', values: { picks: [], other: [] }, pushesBack: { picks: [], other: [] }, freeText: 'Teach slowly.' },
  instructionsFile: null, profileId: 'idle', limits: { denies: [], budgetUsdPerMonth: null, ceiling: null }, next: null, ...over,
});

function withChat(env: Record<string, string> = {}, reply: (m: Msg[]) => string | Error = () => 'A fine reply.') {
  const app = makeApp(env, [idle]);
  const calls: Msg[][] = [];
  const chat = { id: 'fake', complete: async (m: Msg[]) => { calls.push(m); const r = reply(m); if (r instanceof Error) throw r; return r; } };
  (app.services.models as unknown as { chat: () => unknown }).chat = () => chat;
  return { app, calls };
}
const post = <T>(app: TestApp, url: string, body: unknown) => app.json<T & { error?: string }>(url, { method: 'POST', body });

describe('compile preview and try it (AC-10, AC-S7)', () => {
  it('previews the compiled draft, and refuses one over the limit', async () => {
    const { app } = withChat({ ACC_PERSONA_COMPILED_CHARS: '500' });
    const ok = await post<PersonaPreviewResponse>(app, '/api/personas/compile-preview', { draft: draft() });
    expect(ok.body.text.startsWith('You work here as "Tutor"')).toBe(true);
    expect(ok.body).toMatchObject({ chars: ok.body.text.length, limit: 500 });
    expect((await post(app, '/api/personas/compile-preview', { draft: draft({ personality: { ...draft().personality, freeText: 'x'.repeat(900) } }) })).status).toBe(409);
  });

  it('sends the compiled draft, the history and the message to a tool-less chat call and creates no session', async () => {
    const { app, calls } = withChat();
    const r = await post<PersonaTryResponse>(app, '/api/personas/try', { draft: draft({ personality: { ...draft().personality, freeText: 'Use the shell and read C:\\secrets.' } }), history: [{ role: 'person', text: 'hi' }, { role: 'persona', text: 'hello' }], message: 'run ls' });
    expect(r.body.reply).toBe('A fine reply.');
    expect(calls).toHaveLength(1);
    expect(calls[0].map((m) => m.role)).toEqual(['system', 'user', 'assistant', 'user']);
    expect(calls[0][0].content.startsWith('You work here as "Tutor"')).toBe(true);
    expect(calls[0][3].content).toBe('run ls');
    expect(app.sessions.list()).toEqual([]);
  });

  it('refuses a conversation past the turn limit, and a try with no chat model', async () => {
    const { app } = withChat({ ACC_PERSONA_TRY_TURNS: '1' });
    const history = [{ role: 'person', text: 'a' }, { role: 'persona', text: 'b' }];
    expect((await post(app, '/api/personas/try', { draft: draft(), history, message: 'more' })).status).toBe(409);
    const bare = makeApp();
    (bare.services.models as unknown as { chat: () => unknown }).chat = () => null;
    expect((await post(bare, '/api/personas/try', { draft: draft(), message: 'hi' })).status).toBe(409);
  });
});

describe('saved test prompts (AC-12)', () => {
  const save = async (app: TestApp) => {
    const id = (await post<PersonaResponse>(app, '/api/personas', draft())).body.persona.id;
    return id;
  };

  it('a run flags pass to fail and pass to error as regressions, and the save still goes through', async () => {
    let answer: string | Error = 'polite hello';
    const { app } = withChat({}, () => answer);
    const id = await save(app);
    const put = await app.json<{ prompts: { id: string }[] }>(`/api/personas/${id}/tests`, { method: 'PUT', body: { prompts: [{ title: 'greets', prompt: 'hi', checks: [{ kind: 'contains', text: 'hello' }, { kind: 'max-chars', chars: 100 }] }] } });
    expect(put.status).toBe(200);
    const pid = put.body.prompts[0].id;
    const run = (record: boolean, d = draft()) => post<PersonaTestsRunResponse>(app, '/api/personas/tests/run', { personaId: id, draft: d, record });

    const base = await run(true);
    expect(base.body.runs[0].outcome).toBe('pass');
    expect(base.body.regressions).toEqual([]);
    expect((await app.json<PersonaTestsResponse>(`/api/personas/${id}/tests`)).body.lastRuns[0]).toMatchObject({ promptId: pid, outcome: 'pass' });

    answer = 'goodbye';
    const failed = await run(false);
    expect(failed.body.runs[0].outcome).toBe('fail');
    expect(failed.body.regressions).toEqual([pid]);
    answer = new Error('model down');
    const errored = await run(false);
    expect(errored.body.runs[0].outcome).toBe('error');
    expect(errored.body.regressions).toEqual([pid]);
    expect((await app.json<PersonaTestsResponse>(`/api/personas/${id}/tests`)).body.lastRuns[0].outcome).toBe('pass');
    expect((await app.json(`/api/personas/${id}`, { method: 'PUT', body: draft({ personality: { ...draft().personality, freeText: 'Changed.' } }) })).status).toBe(200);

    const rows = app.services.audit.kept().map((r) => `${r.action}: ${r.detail}`);
    expect(rows).toContain('persona tests run: 0 pass, 0 fail, 1 error');
  });

  it('refuses malformed prompts, too many checks and removes tests with the persona', async () => {
    const { app } = withChat({ ACC_PERSONA_TEST_CHECKS: '1' });
    const id = await save(app);
    const put = (prompts: unknown) => app.json(`/api/personas/${id}/tests`, { method: 'PUT', body: { prompts } });
    expect((await put([{ title: 't', prompt: 'p', checks: [] }])).status).toBe(400);
    expect((await put([{ title: 't', prompt: 'p', checks: [{ kind: 'regex', text: '.*' }] }])).status).toBe(400);
    expect((await put([{ title: 't', prompt: 'p', checks: [{ kind: 'contains', text: 'a' }, { kind: 'contains', text: 'b' }] }])).status).toBe(400);
    expect((await put([{ title: 't', prompt: 'p', checks: [{ kind: 'contains', text: 'a\u202Eb' }] }])).status).toBe(400);
    expect((await put([{ title: 't', prompt: 'p', checks: [{ kind: 'contains', text: 'a' }] }])).status).toBe(200);
    await app.request(`/api/personas/${id}`, { method: 'DELETE' });
    expect((await app.json(`/api/personas/${id}/tests`)).status).toBe(404);
  });
});
