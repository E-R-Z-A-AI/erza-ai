import { describe, expect, it } from 'vitest';
import type { Project, SessionResponse } from '../../contracts/api.ts';
import { makeApp, waitFor } from '../support/app.ts';
import { scriptedProvider } from '../support/providers.ts';

const start = (app: ReturnType<typeof makeApp>) => async (name: string) => {
  const { project } = (await app.json<{ project: Project }>('/api/projects', { method: 'POST', body: { name } })).body;
  const { session } = (await app.json<SessionResponse>('/api/sessions', { method: 'POST', body: { projectId: project.id, provider: 'open', prompt: 'go' } })).body;
  return waitFor(async () => { const r = app.sessions.get(session.id)!; return !['starting', 'running'].includes(r.status) && r; }, 20_000);
};

describe('a session that ends with a tool call still open', () => {
  it('closes the step without a result, on completion and on failure', async () => {
    let ok = true;
    const open = scriptedProvider('open', async (ctx) => {
      ctx.emit({ kind: 'tool', phase: 'call', toolId: 'a', name: 'run_command', summary: 'Get-ChildItem' });
      ctx.emit({ kind: 'tool', phase: 'call', toolId: 'b', name: 'read', summary: 'x' });
      ctx.emit({ kind: 'tool', phase: 'result', toolId: 'b', name: 'read', summary: '', output: 'fine' });
      ctx.emit({ kind: 'result', ok, subtype: ok ? 'success' : 'error' });
    });
    const app = makeApp({}, [open]);
    const begin = start(app);
    for (const [name, expected] of [['Done', 'completed'], ['Broke', 'failed']] as const) {
      ok = expected === 'completed';
      const r = await begin(name);
      expect(r.status).toBe(expected);
      const results = r.events.filter((e) => e.kind === 'tool' && e.phase === 'result');
      expect(results.map((e) => e.kind === 'tool' && e.toolId)).toEqual(['b', 'a']);
      expect(results[1]).toMatchObject({ toolId: 'a', name: 'run_command', isError: expected === 'failed', output: expect.stringContaining(expected === 'failed' ? 'ended before' : 'No result') });
      expect(r.events.findLast((e) => e.kind === 'tool')!.seq).toBeLessThan(r.events.findLast((e) => e.kind === 'status')!.seq);
    }
  });
});
