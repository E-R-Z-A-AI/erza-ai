import { passEnv } from '../support/pass-env.ts';
import { describe, expect, it } from 'vitest';
import type { Project, SessionResponse } from '../../contracts/api.ts';
import { createClaudeProvider, mapClaudeMessage, retellAfterCompact } from '../../server/src/features/sessions/providers/claude.ts';
import type { TurnContext } from '../../server/src/features/sessions/providers/types.ts';
import { makeApp, waitFor } from '../support/app.ts';
import { scriptedProvider } from '../support/providers.ts';

const WINDOW = 100_000;
const prompts: string[] = [];
let midTurn: ((ctx: TurnContext) => Promise<void>) | null = null;
let nextShare = 0.5;
const turn = async (ctx: TurnContext) => {
  prompts.push(ctx.prompt);
  ctx.emit({ kind: 'init', providerSessionId: 'c-1' });
  await midTurn?.(ctx);
  ctx.emit({ kind: 'result', ok: true, subtype: 'success', context: { used: nextShare * WINDOW, window: WINDOW } });
};
const compacting = scriptedProvider('compacting', turn, { capabilities: { approvals: true, resume: true, cancel: true, hookEvents: false, compact: true } });
const plain = scriptedProvider('plain', turn);

async function start(app: ReturnType<typeof makeApp>, provider: string) {
  const project = (await app.json<{ project: Project }>('/api/projects', { method: 'POST', body: { name: `Compaction ${provider}` } })).body.project;
  const session = (await app.json<SessionResponse>('/api/sessions', { method: 'POST', body: { projectId: project.id, provider, prompt: 'first' } })).body.session;
  await waitFor(async () => app.sessions.get(session.id)?.status === 'completed');
  return { project, id: session.id };
}

describe('the measured share on the session record', () => {
  it('keeps the latest reading, flags context full only at the threshold, and replaces it on every measurement', async () => {
    const app = makeApp({ ACC_HANDOFF_AT: '0.7' }, [plain]);
    nextShare = 0.5;
    const { id } = await start(app, 'plain');
    const half = app.sessions.get(id)!;
    expect(half.context).toMatchObject({ used: 50_000, window: WINDOW, source: 'result' });
    expect(half.contextFull).toBeUndefined();
    nextShare = 0.75;
    await app.json(`/api/sessions/${id}/continue`, { method: 'POST', body: { prompt: 'second' } });
    await waitFor(async () => app.sessions.get(id)?.turn === 2 && app.sessions.get(id)?.status === 'completed');
    expect(app.sessions.get(id)).toMatchObject({ context: { used: 75_000, window: WINDOW, source: 'result' }, contextFull: 0.75 });
  });
});

describe('Compact', () => {
  it('is refused where the runtime cannot compact, while blocked, and while the session runs; otherwise it runs /compact', async () => {
    nextShare = 0.5;
    const without = makeApp({}, [plain]);
    const a = await start(without, 'plain');
    expect((await without.json(`/api/sessions/${a.id}/compact`, { method: 'POST' })).status).toBe(422);

    const blocked = makeApp({ ACC_HANDOFF_BLOCK_COMPACT: '1' }, [compacting]);
    const b = await start(blocked, 'compacting');
    const refused = await blocked.json<{ error: string }>(`/api/sessions/${b.id}/compact`, { method: 'POST' });
    expect(refused.status).toBe(422);
    expect(refused.body.error).toContain('ACC_HANDOFF_BLOCK_COMPACT');

    const app = makeApp({}, [compacting]);
    const c = await start(app, 'compacting');
    let release = () => {};
    midTurn = () => new Promise<void>((resolve) => { release = resolve; });
    prompts.length = 0;
    expect((await app.json(`/api/sessions/${c.id}/compact`, { method: 'POST' })).status).toBe(202);
    await waitFor(async () => app.sessions.get(c.id)?.status === 'running');
    expect((await app.json(`/api/sessions/${c.id}/compact`, { method: 'POST' })).status).toBe(409);
    midTurn = null;
    release();
    await waitFor(async () => app.sessions.get(c.id)?.status === 'completed' && app.sessions.get(c.id)?.turn === 2);
    expect(prompts).toEqual(['/compact']);
  });
});

describe('a compaction in the middle of a turn', () => {
  it('puts back every decision kept so far, in order and word for word, including one kept during that turn', async () => {
    const app = makeApp({}, [compacting]);
    nextShare = 0.5;
    const { id } = await start(app, 'compacting');
    const keep = (text: string) => app.json(`/api/sessions/${id}/decisions`, { method: 'POST', body: { text, why: 'agreed' } });
    expect((await keep('Never change the public API')).status).toBe(200);

    const told: string[] = [];
    midTurn = async (ctx) => {
      expect((await keep('Use soft delete, not a hard delete')).status).toBe(200);
      const hook = retellAfterCompact(ctx);
      const out = await hook({ hook_event_name: 'SessionStart', source: 'compact' } as never, undefined, { signal: ctx.signal });
      told.push(String((out as { hookSpecificOutput?: { additionalContext?: string } }).hookSpecificOutput?.additionalContext));
      expect(await hook({ hook_event_name: 'SessionStart', source: 'startup' } as never, undefined, { signal: ctx.signal })).toEqual({});
      await keep('Ship behind a flag');
    };
    await app.json(`/api/sessions/${id}/continue`, { method: 'POST', body: { prompt: 'go on' } });
    await waitFor(async () => app.sessions.get(id)?.turn === 2 && app.sessions.get(id)?.status === 'completed');
    midTurn = null;

    expect(told).toHaveLength(1);
    expect(told[0].indexOf('Never change the public API')).toBeGreaterThan(-1);
    expect(told[0].indexOf('Never change the public API')).toBeLessThan(told[0].indexOf('Use soft delete, not a hard delete'));
    expect(told[0]).not.toContain('Ship behind a flag');
    const record = app.services.handoffRecords.get(id)!;
    expect(record.decisions.map((d) => d.text)).toEqual(['Never change the public API', 'Use soft delete, not a hard delete', 'Ship behind a flag']);
    expect(record.decisions.map((d) => d.turn)).toEqual([1, 2, 2]);
  });
});

describe('Claude Code compaction events', () => {
  it('reads the SDK compact_boundary message as one log line and offers compact', () => {
    const limits = { outputChars: 500, summaryChars: 100 };
    const boundary = { type: 'system', subtype: 'compact_boundary', compact_metadata: { trigger: 'manual', pre_tokens: 142_000 }, uuid: 'u', session_id: 's' };
    expect(mapClaudeMessage(boundary, limits)).toEqual([{ kind: 'log', text: 'The runtime compacted the conversation (manual); it held 142000 tokens before.' }]);
    expect(createClaudeProvider({ agentEnv: passEnv, executable: () => null, model: null, limits, listTimeoutMs: 1, stopGraceMs: 1 }).descriptor.capabilities.compact).toBe(true);
  });
});
