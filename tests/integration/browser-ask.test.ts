import { describe, expect, it } from 'vitest';
import type { Project, SessionResponse } from '../../contracts/api.ts';
import type { TurnContext } from '../../server/src/features/sessions/providers/types.ts';
import { makeApp, waitFor } from '../support/app.ts';
import { scriptedProvider } from '../support/providers.ts';

let release: () => void = () => {};
const idle = scriptedProvider('idle', async (ctx: TurnContext) => {
  ctx.emit({ kind: 'init', providerSessionId: 'idle-1' });
  await new Promise<void>((r) => { release = r; });
  ctx.emit({ kind: 'result', ok: true, subtype: 'success' });
});

describe("the agent browser's server-side question (G3)", () => {
  it('returns the approval id the conversation shows, shows the typed text to the person, keeps it out of the audit, and only the person answers', async () => {
    const t = makeApp({}, [idle]);
    const project = (await t.json<{ project: Project }>('/api/projects', { method: 'POST', body: { name: 'Shop' } })).body.project;
    const id = (await t.json<SessionResponse>('/api/sessions', { method: 'POST', body: { projectId: project.id, provider: 'idle', prompt: 'go' } })).body.session.id;
    await waitFor(async () => t.sessions.get(id)?.status === 'running', 20_000);
    const asked = t.sessions.askForSession(id, 'ERZA browser', 'Type into the textbox on shop.example', new AbortController().signal, undefined, 'my private note');
    const pending = t.sessions.get(id)!.events.findLast((e) => e.kind === 'approval' && e.state === 'pending');
    expect(pending).toMatchObject({ approvalId: asked.approvalId, preview: 'my private note' });
    t.sessions.decide(id, asked.approvalId!, 'allow');
    expect((await asked.decision).allow).toBe(true);
    const audit = JSON.stringify((await t.json<{ rows: unknown[] }>('/api/audit?area=approvals')).body);
    expect(audit).toContain('Type into the textbox on shop.example');
    expect(audit).not.toContain('my private note');
    release();
  });

  it('refuses when no turn of the session is open', async () => {
    const t = makeApp({}, [idle]);
    const asked = t.sessions.askForSession('no-such-session', 'ERZA browser', 'x', new AbortController().signal);
    expect(asked.approvalId).toBeNull();
    expect((await asked.decision).allow).toBe(false);
  });
});
