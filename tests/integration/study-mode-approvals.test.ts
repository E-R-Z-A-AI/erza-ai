import { describe, expect, it } from 'vitest';
import type { TurnContext } from '../../server/src/features/sessions/providers/types.ts';
import { makeApp, waitFor } from '../support/app.ts';
import { scriptedProvider } from '../support/providers.ts';

const answers: string[] = [];
const asker = scriptedProvider('claude', async (ctx: TurnContext) => {
  ctx.emit({ kind: 'init', providerSessionId: 'study-1' });
  const out: string[] = [`study=${String(ctx.study)}`, `hook Write: ${ctx.floor?.('Write', 'a.txt', { paths: ['a.txt'] }) ? 'refused' : 'passed'}`, `hook Read: ${ctx.floor?.('Read', 'a.txt', { reads: ['a.txt'] }) ? 'refused' : 'passed'}`];
  for (const [tool, detail] of [['Read', { reads: ['a.txt'] }], ['Write', { paths: ['a.txt'] }], ['file change', { paths: ['a.txt'] }], ['Bash', { command: 'git commit -am x' }]] as const) {
    const d = await ctx.requestApproval(tool, tool, ctx.signal, undefined, { ...detail } as never);
    out.push(`${tool}: ${d.allow ? 'allowed' : 'refused'}`);
  }
  answers.splice(0, answers.length, ...out);
  ctx.emit({ kind: 'result', ok: true, subtype: 'success' });
}, { modes: [{ value: 'default', label: 'Default', note: '', asks: true }, { value: 'plan', label: 'Plan', note: '' }], study: { mode: 'plan', enforced: true, limit: '' } as never });

const ALL = { read: 'allow-logged', write: 'allow-logged', shell: 'allow-logged', network: 'allow-logged', external: 'allow-logged' };

describe('study mode with every tier allowed and logged', () => {
  async function run(study: boolean): Promise<string[]> {
    const app = makeApp({ ACC_GUARD_BREAKER_REFUSALS: '0' }, [asker]);
    const p = (await app.json<{ project: { id: string } }>('/api/projects', { method: 'POST', body: { name: 'Study' } })).body.project;
    await app.json(`/api/projects/${p.id}`, { method: 'PATCH', body: { confirmDangerous: true, approvalPolicy: ALL } });
    const r = app.sessions.create(app.registry.get(p.id)!, 'claude', 'go', undefined, study ? { study: true } : {});
    await waitFor(async () => { const s = app.sessions.get(r.id)!; return !['starting', 'running', 'awaiting-approval'].includes(s.status) && s; }, 20_000);
    return [...answers];
  }

  it('refuses a write, a file change and a command the runtime asks about, and still lets a read through', async () => {
    expect(await run(true)).toEqual(['study=true', 'hook Write: refused', 'hook Read: passed', 'Read: allowed', 'Write: refused', 'file change: refused', 'Bash: refused']);
  });

  it('changes nothing outside study mode', async () => {
    expect(await run(false)).toEqual(['study=undefined', 'hook Write: passed', 'hook Read: passed', 'Read: allowed', 'Write: allowed', 'file change: allowed', 'Bash: allowed']);
  });
});
