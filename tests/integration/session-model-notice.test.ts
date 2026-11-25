import { afterAll, describe, expect, it } from 'vitest';
import type { TurnContext } from '../../server/src/features/sessions/index.ts';
import { makeApp, waitFor } from '../support/app.ts';
import { plainRepo, removeTree } from '../support/fixture.ts';
import { scriptedProvider } from '../support/providers.ts';

const ASKED = 'claude-haiku-4-5-20251001';
const dirs: string[] = [];
afterAll(() => { for (const d of dirs) removeTree(d); });

async function notices(used: string[]): Promise<string[]> {
  const run = async (ctx: TurnContext) => {
    ctx.emit({ kind: 'init', providerSessionId: 'p1', model: ASKED });
    ctx.emit({ kind: 'result', ok: true, subtype: 'success', turns: 1, models: used });
  };
  const app = makeApp({}, [scriptedProvider('claude', run)]);
  const repo = plainRepo('model-notice');
  dirs.push(repo);
  const { project } = (await app.json<{ project: { id: string } }>('/api/projects', { method: 'POST', body: { path: repo } })).body;
  const { session } = (await app.json<{ session: { id: string } }>('/api/sessions', { method: 'POST', body: { projectId: project.id, provider: 'claude', prompt: 'x', model: ASKED } })).body;
  const read = async () => (await app.json<{ session: { status: string; events: { kind: string; message?: string }[] } }>(`/api/sessions/${session.id}`)).body.session;
  await waitFor(async () => (await read()).status === 'completed');
  return (await read()).events.filter((e) => e.kind === 'status' && e.message?.includes('runtime reports')).map((e) => e.message!);
}

describe('model notice', () => {
  it('stays quiet when the runtime also used a helper model next to the asked one', async () => {
    expect(await notices(['claude-haiku-5-5', ASKED])).toEqual([]);
  });

  it('says so when the asked model was not used at all', async () => {
    expect(await notices(['claude-haiku-5-5'])).toHaveLength(1);
  });
});
