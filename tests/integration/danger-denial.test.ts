import { describe, expect, it } from 'vitest';
import type { Project, SessionEvent, SessionRecord } from '../../contracts/api.ts';
import type { TurnContext } from '../../server/src/features/sessions/providers/types.ts';
import { UNATTENDED_DENIAL } from '../../server/src/features/sessions/approval-coordinator.ts';
import { makeApp, waitFor, type TestApp } from '../support/app.ts';
import { scriptedProvider } from '../support/providers.ts';

const reasons: string[] = [];
let summary = '';
const asker = scriptedProvider('asker', async (ctx: TurnContext) => {
  ctx.emit({ kind: 'init', providerSessionId: 'asker-1' });
  reasons.push((await ctx.requestApproval('Bash', summary, ctx.signal)).reason);
  ctx.emit({ kind: 'result', ok: true, subtype: 'success' });
});

const approvals = (r: SessionRecord) => r.events.filter((e): e is Extract<SessionEvent, { kind: 'approval' }> => e.kind === 'approval');
const deny = async (app: TestApp, command: string) => {
  summary = command;
  const before = reasons.length;
  const p = (await app.json<{ project: Project }>('/api/projects', { method: 'POST', body: { name: `P${Math.random().toString(36).slice(2, 8)}` } })).body.project;
  await app.json(`/api/projects/${p.id}`, { method: 'PATCH', body: { confirmDangerous: true, approvalPolicy: { read: 'allow-logged', write: 'allow-logged' } } });
  const s = app.sessions.create(app.registry.require(p.id), 'asker', 'go', undefined, { origin: 'workflow' });
  const ask = await waitFor(async () => approvals(app.sessions.get(s.id)!).find((e) => e.state === 'pending'), 20_000);
  app.sessions.decide(s.id, ask.approvalId, 'deny');
  await waitFor(async () => reasons.length > before, 20_000);
  return { ask, reason: reasons.at(-1)! };
};

describe('a refusal in a session nobody answers', () => {
  it('names a flagged request and says not to run it again in another form', async () => {
    const app = makeApp({}, [asker]);
    const { ask, reason } = await deny(app, 'dotnet ef migrations add X -- "--ConnectionString=Host=localhost;Username=u;Password=secretvalue"');
    expect(ask.danger).toBeTruthy();
    expect(reason).toContain(ask.danger!);
    expect(reason).toMatch(/^Refused in ERZA\. /);
    expect(reason).toContain('Do not run it again in any other form');
  });

  it('keeps the general refusal for a request that was not flagged', async () => {
    const app = makeApp({}, [asker]);
    const { ask, reason } = await deny(app, 'npm test');
    expect(ask.danger).toBeFalsy();
    expect(reason).toBe(UNATTENDED_DENIAL);
  });
});
