import { describe, expect, it } from 'vitest';
import type { Project, SessionResponse } from '../../contracts/api.ts';
import { progressReading } from '../../server/src/features/sessions/context-share.ts';
import type { TurnContext } from '../../server/src/features/sessions/providers/types.ts';
import { makeApp, waitFor } from '../support/app.ts';
import { scriptedProvider } from '../support/providers.ts';

const WINDOW = 100_000;
const turns: number[][] = [];
// Each turn reports its readings while it runs, then a result that measures the window.
const reporter = scriptedProvider('reporter', async (ctx: TurnContext) => {
  ctx.emit({ kind: 'init', providerSessionId: 'r-1' });
  const readings = turns.shift() ?? [];
  for (const used of readings) ctx.emit({ kind: 'context', used, window: 0 });
  ctx.emit({ kind: 'result', ok: true, subtype: 'success', context: { used: readings.at(-1) ?? 0, window: WINDOW } });
});

describe('context share during a turn', () => {
  it('keeps no reading before any window is known, and one per whole point after', () => {
    expect(progressReading([], 50_000)).toBeNull();
    const result = { kind: 'result', ok: true, subtype: 'success', context: { used: 50_000, window: WINDOW }, seq: 1, at: '', turn: 1 } as const;
    expect(progressReading([result], 50_400)).toBeNull();
    expect(progressReading([result], 51_000)).toEqual({ used: 51_000, window: WINDOW });
  });

  it('marks the context full mid-turn once it crosses the threshold, and records each reading once', async () => {
    const app = makeApp({ ACC_HANDOFF_AT: '0.7' }, [reporter]);
    const project = (await app.json<{ project: Project }>('/api/projects', { method: 'POST', body: { name: 'Context' } })).body.project;
    turns.push([40_000, 50_000], [60_000, 60_200, 72_000, 75_000]);
    const started = (await app.json<SessionResponse>('/api/sessions', { method: 'POST', body: { projectId: project.id, provider: 'reporter', prompt: 'first' } })).body.session;
    await waitFor(async () => app.sessions.get(started.id)?.status === 'completed');
    expect(app.sessions.get(started.id)?.contextFull).toBeUndefined();
    expect(app.sessions.get(started.id)?.events.filter((e) => e.kind === 'context')).toHaveLength(0);

    await app.json(`/api/sessions/${started.id}/continue`, { method: 'POST', body: { prompt: 'second' } });
    await waitFor(async () => app.sessions.get(started.id)?.status === 'completed' && (app.sessions.get(started.id)?.turn ?? 0) >= 2);
    const record = app.sessions.get(started.id)!;
    const readings = record.events.filter((e) => e.kind === 'context');
    expect(readings.map((e) => (e.kind === 'context' ? e.used : 0))).toEqual([60_000, 72_000, 75_000]);
    expect(record.contextFull).toBe(0.75);
  });
});
