import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Project, SessionResponse } from '../../contracts/api.ts';
import type { TurnContext } from '../../server/src/features/sessions/providers/types.ts';
import { makeApp, waitFor } from '../support/app.ts';
import { tempDir } from '../support/fixture.ts';
import { scriptedProvider } from '../support/providers.ts';

let release: () => void = () => {};
const slow = scriptedProvider('slow', async (ctx: TurnContext) => {
  ctx.emit({ kind: 'init', providerSessionId: 'slow-1' });
  ctx.emit({ kind: 'text', text: 'halfway through a long turn' });
  await new Promise<void>((resolve) => { release = resolve; });
  ctx.emit({ kind: 'result', ok: true, subtype: 'success' });
});

describe('a long turn', () => {
  it('saves its events while it runs, so a crash mid-turn keeps them', async () => {
    const dataDir = tempDir('save-during');
    const app = makeApp({ ACC_SESSION_SAVE_DELAY_MS: '50' }, [slow], dataDir);
    const project = (await app.json<{ project: Project }>('/api/projects', { method: 'POST', body: { name: 'Long' } })).body.project;
    const started = (await app.json<SessionResponse>('/api/sessions', { method: 'POST', body: { projectId: project.id, provider: 'slow', prompt: 'go' } })).body.session;
    const file = path.join(dataDir, 'sessions', `${started.id}.json`);
    const saved = await waitFor(async () => {
      const text = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
      return text.includes('halfway through a long turn') && text;
    }, 5_000);
    expect(JSON.parse(saved).status).toBe('running');
    release();
    await waitFor(async () => app.sessions.get(started.id)?.status === 'completed');
  });
});
