import { describe, expect, it } from 'vitest';
import { ERZA_TOOL_KEYS, UsageCounter } from '../../server/src/features/usage-counter/index.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { Store } from '../../server/src/shared/store.ts';
import { isolatedEnv, makeApp } from '../support/app.ts';
import { tempDir } from '../support/fixture.ts';

const day = (iso: string) => new Date(`${iso}T12:00:00Z`);

describe('the usage counter', () => {
  it('lists screens and tools with no use in the window, and says whether it has counted for the whole window', () => {
    const dir = tempDir('usage');
    const config = loadConfig({ ...isolatedEnv(dir), ACC_USAGE_COUNTER_KEEP_DAYS: '30' });
    const counter = new UsageCounter(config, new Store(config.dataDir));
    expect(counter.unused(14, day('2026-11-14'))).toMatchObject({ since: null, complete: false });
    counter.view('inbox', day('2026-10-01'));
    counter.view('home', day('2026-11-13'));
    counter.tool('knowledge-search', day('2026-11-13'));
    counter.tool('not-a-tool', day('2026-11-13'));
    expect(counter.view('../etc', day('2026-11-13'))).toBe(false);
    const u = counter.unused(14, day('2026-11-14'));
    expect(u.complete).toBe(false);
    expect(u.views).toContain('inbox');
    expect(u.views).not.toContain('home');
    expect(u.tools).toEqual(ERZA_TOOL_KEYS.filter((t) => t !== 'knowledge-search'));
    counter.view('home', day('2026-11-30'));
    expect(counter.unused(14, day('2026-11-30')).since).toBe('2026-11-13');
    expect(counter.unused(14, day('2026-12-14')).complete).toBe(true);
  });

  it('records a screen through the bridge and refuses one it does not know', async () => {
    const app = makeApp();
    const view = await app.json('/api/usage/view', { method: 'POST', body: { view: 'dashboard' } });
    expect(view.status).toBe(200);
    expect((await app.json('/api/usage/view', { method: 'POST', body: { view: 'nope' } })).status).toBe(400);
    expect((await app.json<{ views: string[] }>('/api/usage/unused')).body.views).not.toContain('dashboard');
  });
});
