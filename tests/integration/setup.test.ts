import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { SetupScreenResponse, SetupState } from '../../contracts/api.ts';
import { makeApp } from '../support/app.ts';
import { tempDir } from '../support/fixture.ts';

describe('setup through the bridge', () => {
  it('opens by itself on an empty data folder, and not once a project is registered', async () => {
    const a = makeApp({ ACC_SETUP_WINGET: '0' });
    const first = await a.json<SetupScreenResponse>('/api/setup');
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({ autoOpen: true, winget: false, state: { step: 'welcome', finishedAt: null } });
    for (const r of [...first.body.computer, ...first.body.agents]) expect(r.install?.command ?? null, r.id).toBeNull();
    a.registry.add(tempDir('setup-project'));
    expect((await a.json<SetupScreenResponse>('/api/setup')).body.autoOpen).toBe(false);
  });

  it('refuses installs, sign-ins and a reset from the token file, starting nothing', async () => {
    const a = makeApp();
    for (const route of ['/api/setup/install/git', '/api/setup/sign-in/claude', '/api/setup/reset']) {
      expect((await a.request(route, { method: 'POST', token: a.token })).status, route).toBe(403);
    }
    expect((await a.request('/api/setup', { method: 'GET', token: null })).status).toBe(401);
  });

  it('resumes on the saved screen, and Run setup again keeps projects', async () => {
    const a = makeApp();
    const project = a.registry.add(tempDir('setup-project'));
    await a.json('/api/setup', { method: 'PUT', body: { language: 'ar', step: 'keys' } });
    const resumed = (await a.json<SetupScreenResponse>('/api/setup')).body;
    expect(resumed.state).toMatchObject({ language: 'ar', step: 'keys' });
    expect(resumed.autoOpen).toBe(true);
    const reset = await a.json<SetupState>('/api/setup/reset', { method: 'POST' });
    expect(reset.body).toMatchObject({ step: 'welcome', language: 'ar', finishedAt: null });
    expect(a.registry.get(project.id)).toBeTruthy();
    expect(JSON.parse(fs.readFileSync(path.join(a.config.dataDir, 'setup.json'), 'utf8'))).toEqual(reset.body);
  });
});
