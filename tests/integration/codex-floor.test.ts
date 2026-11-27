import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Project, SessionEvent, SessionResponse } from '../../contracts/api.ts';
import { createCodexProvider } from '../../server/src/features/sessions/providers/codex.ts';
import { passEnv } from '../support/pass-env.ts';
import { makeApp, waitFor } from '../support/app.ts';
import { testCodexPolicy } from '../support/fixture.ts';

const FAKE = path.join(import.meta.dirname, '..', 'support', 'fake-app-server.mjs');

describe('Codex through the app-server asks ERZA about a command, and the floor answers first', () => {
  it('declines every floor command without a person, even with the shell tier allowed, and leaves a harmless one to the policy', async () => {
    const provider = createCodexProvider({ agentEnv: passEnv, policy: testCodexPolicy(), executable: () => null, model: null, limits: { outputChars: 4_000, summaryChars: 400 }, transport: 'app-server', startupTimeoutMs: 10_000, stopGraceMs: 400, clientName: 'test', launch: { command: process.execPath, args: [FAKE] } });
    const app = makeApp({ ACC_GUARD_BREAKER_REFUSALS: '0' }, [provider]);
    const p = (await app.json<{ project: Project }>('/api/projects', { method: 'POST', body: { name: 'CodexFloor' } })).body.project;
    await app.json(`/api/projects/${p.id}`, { method: 'PATCH', body: { confirmDangerous: true, approvalPolicy: { shell: 'allow-logged', write: 'allow-logged', read: 'allow-logged' } } });
    const id = (await app.json<SessionResponse>('/api/sessions', { method: 'POST', body: { projectId: p.id, provider: 'codex', prompt: 'floor commands', mode: 'read-only' } })).body.session.id;
    const done = await waitFor(async () => { const s = app.sessions.get(id)!; return !['starting', 'running', 'awaiting-approval', 'cancelling'].includes(s.status) && s; }, 30_000);
    const text = done.events.filter((e): e is Extract<SessionEvent, { kind: 'text' }> => e.kind === 'text').at(-1)?.text;
    expect(text).toBe('decline,decline,decline,decline,decline,accept');
    const refused = done.events.filter((e): e is Extract<SessionEvent, { kind: 'approval' }> => e.kind === 'approval' && e.state === 'denied');
    expect(refused.map((e) => e.decidedBy)).toEqual(['floor', 'floor', 'floor', 'floor', 'floor']);
  });
});
