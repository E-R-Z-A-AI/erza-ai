import { describe, expect, it } from 'vitest';
import { RISK_TIERS, type RiskTier, type SessionEvent } from '../../contracts/api.ts';
import type { TurnContext } from '../../server/src/features/sessions/providers/types.ts';
import { makeApp, waitFor } from '../support/app.ts';
import { scriptedProvider } from '../support/providers.ts';

const TOOL_OF: Record<RiskTier, string> = { read: 'Read', write: 'Write', shell: 'Bash', network: 'WebFetch', external: 'mcp__any__tool' };
const answers: string[] = [];
const asker = scriptedProvider('claude', async (ctx: TurnContext) => {
  ctx.emit({ kind: 'init', providerSessionId: 'tiers-1' });
  const out: string[] = [];
  for (const tool of [...Object.values(TOOL_OF), 'SomethingNew']) out.push(`${tool}:${(await ctx.requestApproval(tool, tool, ctx.signal, undefined, undefined)).allow ? 'allow' : 'deny'}`);
  answers.splice(0, answers.length, ...out);
  ctx.emit({ kind: 'result', ok: true, subtype: 'success' });
});

async function run(policy: Partial<Record<RiskTier, string>>): Promise<string[]> {
  const app = makeApp({ ACC_GUARD_BREAKER_REFUSALS: '0' }, [asker]);
  const p = (await app.json<{ project: { id: string } }>('/api/projects', { method: 'POST', body: { name: 'Tiers' } })).body.project;
  expect((await app.json(`/api/projects/${p.id}`, { method: 'PATCH', body: { confirmDangerous: true, approvalPolicy: policy } })).status).toBe(200);
  const r = app.sessions.create(app.registry.get(p.id)!, 'claude', 'go', 'default');
  const approvals = () => app.sessions.get(r.id)!.events.filter((e): e is Extract<SessionEvent, { kind: 'approval' }> => e.kind === 'approval');
  await waitFor(async () => {
    const s = app.sessions.get(r.id)!;
    for (const e of approvals()) if (e.state === 'pending' && !approvals().some((x) => x.approvalId === e.approvalId && x.state !== 'pending')) app.sessions.decide(r.id, e.approvalId, 'deny');
    return !['starting', 'running', 'awaiting-approval'].includes(s.status) && s;
  }, 30_000);
  return [...answers];
}

describe('each approval tier is allowed on its own', () => {
  it.each(RISK_TIERS)('allowing only %s allows only that tier, and an unknown tool stays external', async (tier) => {
    const got = await run({ [tier]: 'allow-logged' });
    const tools = Object.values(TOOL_OF);
    expect(got).toEqual([...tools.map((t) => `${t}:${t === TOOL_OF[tier] ? 'allow' : 'deny'}`), `SomethingNew:${tier === 'external' ? 'allow' : 'deny'}`]);
  });
});
