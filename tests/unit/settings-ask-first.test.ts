import { describe, expect, it } from 'vitest';
import { settingsRoutes } from '../../server/src/features/settings/routes.ts';
import { HttpError } from '../../server/src/shared/http.ts';
import type { Config } from '../../server/src/shared/config.ts';
import type { SettingsService } from '../../server/src/features/settings/service.ts';

describe('a setting that needs a confirm', () => {
  const calls: boolean[] = [];
  const settings = { set: (_k: string, _v: unknown, confirm: boolean) => { calls.push(confirm); throw new HttpError('Risky. Confirm to change it.', 409); } } as unknown as SettingsService;
  const app = settingsRoutes({ settings, config: {} as Config });
  const put = (body: object) => app.request('/api/settings/ACC_X', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

  it('answers as data when the page asked first, and changes nothing', async () => {
    const r = await put({ value: '1', confirmDangerous: false, askFirst: true });
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ needsConfirm: 'Risky. Confirm to change it.' });
    expect(calls).toEqual([false]);
  });

  it('still refuses with the error for a caller that did not ask first', async () => {
    const r = await put({ value: '1', confirmDangerous: false });
    expect(r.status).not.toBe(200);
  });
});
