import { describe, expect, it } from 'vitest';
import type { Project } from '../../contracts/api.ts';
import type { TurnContext } from '../../server/src/features/sessions/index.ts';
import { makeApp, waitFor, type TestApp } from '../support/app.ts';
import { scriptedProvider } from '../support/providers.ts';

const seen: TurnContext[] = [];
const run = async (ctx: TurnContext) => { seen.push(ctx); ctx.emit({ kind: 'result', ok: true, subtype: 'success' }); };
let app: TestApp | null = null;

describe("Claude Code's background commands and wake-ups in a session nobody types to", () => {
  it('are switched off for a workflow step and an unattended run, and left alone in a chat', async () => {
    app = makeApp({}, [scriptedProvider('claude', run)]);
    const { project } = (await app.json<{ project: Project }>('/api/projects', { method: 'POST', body: { name: `Env${Math.random().toString(36).slice(2, 8)}` } })).body;
    const start = async (extras: Record<string, unknown>) => {
      const before = seen.length;
      app!.sessions.create(app!.registry.get(project.id)!, 'claude', 'go', 'default', extras as never);
      await waitFor(async () => seen.length > before);
      return seen.at(-1)!.env ?? {};
    };
    const off = { CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: '1', CLAUDE_CODE_DISABLE_CRON: '1' };
    expect(await start({ origin: 'workflow' })).toMatchObject(off);
    expect(await start({ unattended: true })).toMatchObject(off);
    const chat = await start({});
    expect(chat.CLAUDE_CODE_DISABLE_BACKGROUND_TASKS).toBeUndefined();
    expect(chat.CLAUDE_CODE_DISABLE_CRON).toBeUndefined();
  }, 60_000);
});
