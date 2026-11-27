import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { SessionEvent } from '../../contracts/api.ts';
import { sessionStep } from '../../server/src/features/workflows/engine/session-step.ts';
import type { TurnContext } from '../../server/src/features/sessions/providers/types.ts';
import { makeApp, waitFor, type TestApp } from '../support/app.ts';
import { scriptedProvider } from '../support/providers.ts';

let files: string[] = [];
const verdicts: string[] = [];
const probe = scriptedProvider('claude', async (ctx: TurnContext) => {
  ctx.emit({ kind: 'init', providerSessionId: 'scope-1' });
  for (const file of files) {
    const d = await ctx.requestApproval('Write', `write ${file}`, ctx.signal, undefined, { paths: [path.join(ctx.root, file)] });
    verdicts.push(`${file}:${d.allow ? 'allowed' : 'refused'}`);
  }
  ctx.emit({ kind: 'result', ok: true, subtype: 'success' });
});

async function project(app: TestApp, write: string): Promise<string> {
  const p = (await app.json<{ project: { id: string } }>('/api/projects', { method: 'POST', body: { name: `P${Math.random().toString(36).slice(2, 8)}` } })).body.project;
  expect((await app.json(`/api/projects/${p.id}`, { method: 'PATCH', body: { confirmDangerous: true, approvalPolicy: { read: 'allow-logged', write, shell: 'ask', network: 'ask', external: 'ask' } } })).status).toBe(200);
  return p.id;
}

const pending = (app: TestApp, id: string) => waitFor(async () => app.sessions.get(id)!.events.findLast((e): e is Extract<SessionEvent, { kind: 'approval' }> => e.kind === 'approval' && e.state === 'pending'), 20_000);
const ended = (app: TestApp, id: string) => waitFor(async () => { const r = app.sessions.get(id)!; return ['completed', 'failed', 'cancelled'].includes(r.status) && r; }, 20_000);

// Each listed write is either answered by policy or asks; the person denies every one that asks.
async function decisions(app: TestApp, projectId: string, scope: string[], asked: string[]): Promise<{ asked: string[]; verdicts: string[] }> {
  verdicts.length = 0;
  const record = app.sessions.create(app.registry.get(projectId)!, 'claude', 'go', 'default', { origin: 'workflow', actor: 'app', teamWrites: scope });
  expect(app.sessions.get(record.id)!.teamWrites).toEqual(scope);
  const seen: string[] = [];
  // shortcut: events only append, so this reads one ask per call; enough for these cases.
  for (let i = 0; i < asked.length; i++) {
    const ask = await pending(app, record.id);
    seen.push(ask.summary.replace('write ', ''));
    app.sessions.decide(record.id, ask.approvalId, 'deny');
  }
  await ended(app, record.id);
  return { asked: seen, verdicts: [...verdicts] };
}

describe('an item\'s write scope', () => {
  it('AC-23: a write outside the item\'s writes asks the person; a runtime that cannot hold a scope does not start', async () => {
    const app = makeApp({}, [probe]);
    const id = await project(app, 'allow-logged');
    files = ['src/a.ts', 'docs/b.md'];
    expect(await decisions(app, id, ['src/**'], ['docs/b.md'])).toEqual({ asked: ['docs/b.md'], verdicts: ['src/a.ts:allowed', 'docs/b.md:refused'] });

    const started: unknown[] = [];
    const step = sessionStep({
      labelChars: 120, pollMs: 1, scopeHolds: () => false,
      spend: { budget: async () => ({ limitUsd: 10, spentUsd: 0 }), attended: { minutes: null, turns: null, budgetUsd: null }, unattended: { minutes: 30, turns: 50, budgetUsd: 5 } },
      sessions: { create: ((...a: unknown[]) => { started.push(a); throw new Error('no'); }) as never, get: () => undefined as never, cancel: () => true as never },
      projects: { get: () => ({ id: 'proj', name: 'proj', path: '.' }) as never },
      personas: { open: async (pid) => ({ session: { id: pid, name: pid, denies: [] }, text: 't', profileId: 'claude' }) },
    });
    const req = { runId: 'r1', nodeId: 'n', attempt: 1, scope: { kind: 'personal', id: 'me' }, runAs: 'me', projectId: 'proj', personaId: 'builder', prompt: 'go', attended: true, item: { index: 0, label: null, parallel: false, writes: ['src/**'] }, signal: new AbortController().signal, emit: () => {}, onHandle: () => {} };
    await expect(step(req as never)).rejects.toThrow(/scope cannot be held/);
    expect(started).toEqual([]);
  });

  it('AC-S23: a scope wider than the task\'s changes no policy answer; a protected path inside the scope still asks', async () => {
    const app = makeApp({}, [probe]);
    const asking = await project(app, 'ask');
    files = ['src/a.ts'];
    expect((await decisions(app, asking, ['**'], ['src/a.ts'])).asked).toEqual(['src/a.ts']);

    const open = await project(app, 'allow-logged');
    files = ['src/a.ts', '.env'];
    expect(await decisions(app, open, ['**'], ['.env'])).toEqual({ asked: ['.env'], verdicts: ['src/a.ts:allowed', '.env:refused'] });
  });
});
