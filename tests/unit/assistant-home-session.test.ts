import { describe, expect, it } from 'vitest';
import type { AssistantRouteResponse } from '../../contracts/api.ts';
import { Catalog } from '../../server/src/features/assistant/catalog.ts';
import { decide } from '../../server/src/features/assistant/decide.ts';
import { interpret, buildQuestions } from '../../server/src/features/assistant/typed.ts';
import { makeApp } from '../support/app.ts';
import { choice, noul } from '../support/decision-fakes.ts';
import { ScriptedChat } from '../support/model-fakes.ts';

const catalog = new Catalog({ projects: [{ id: 'p1', name: 'Store' }], skills: [], schedules: [] }, 40);
const options = { threshold: 0.7, timeoutMs: 1_000, maxTokens: 200 };
const sessionNone = JSON.stringify({ reason: 'needs a browser', route: 'session', target: 'none', confidence: 0.9 });
const personal = { kind: 'project' as const, id: 'personal-id', name: 'Personal' };

describe('work asked for with no project named and none open', () => {
  it('runs in the home target instead of falling back to a question', async () => {
    let asked = 0;
    const decided = await decide(new ScriptedChat(sessionNone), 'open browser', catalog, null, options, () => { asked++; return personal; });
    expect(decided).toMatchObject({ fallback: null, target: personal, decision: { route: 'session', target: 'personal-id' } });
    expect(asked).toBe(1);
  });

  it('still falls back when there is no home, and never asks for one for an answer', async () => {
    expect((await decide(new ScriptedChat(sessionNone), 'open browser', catalog, null, options)).fallback).toBe('invalid');
    let asked = 0;
    const answer = JSON.stringify({ reason: 'greeting', route: 'answer', target: 'none', confidence: 0.9 });
    await decide(new ScriptedChat(answer), 'hi', catalog, null, options, () => { asked++; return personal; });
    expect(asked).toBe(0);
  });

  it('the typed path lands in the same place', () => {
    const asked = buildQuestions('open browser', catalog, null, 40);
    expect(interpret({ route: choice('session', 0.9, ['answer']), project_named: noul(0.1) }, asked, catalog, null, 0.7, () => personal)).toMatchObject({ target: personal });
  });

  it('on Home the route proposes a chat in the personal space', async () => {
    const app = makeApp();
    app.services.models.chat = () => new ScriptedChat(sessionNone);
    const r = await app.json<AssistantRouteResponse>('/api/assistant/route', { method: 'POST', body: { text: 'open browser', projectId: null } });
    const space = app.services.registry.personalId();
    expect(space).toBeTruthy();
    expect(r.body.proposal).toMatchObject({ route: 'session', target: space });
  });
});
