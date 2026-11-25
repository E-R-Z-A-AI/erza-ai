import { Hono, type Context } from 'hono';
import type { SettingChangeResponse, SettingConfirmNeeded, SettingsResponse } from '../../../../contracts/api.ts';
import type { Config } from '../../shared/config.ts';
import { HttpError, readBody } from '../../shared/http.ts';
import { byPersonHere } from '../../shared/security.ts';
import type { SettingsService } from './service.ts';

export function settingsRoutes({ settings, config }: { settings: SettingsService; config: Config }): Hono {
  const app = new Hono();
  // A confirm widens what agents may do, so ACC_REMOTE_FULL and ACC_CLI_FULL do not reach it.
  const confirmed = (c: Context, body: Record<string, unknown>): boolean => {
    if (body.confirmDangerous !== true) return false;
    if (!byPersonHere(c, config)) throw new HttpError('A risky setting changes only on this computer, from the ERZA page.', 403);
    return true;
  };
  const answer = (c: Context, body: Record<string, unknown>, change: () => SettingChangeResponse) => {
    try { return c.json(change()); } catch (e) {
      if (body.askFirst === true && e instanceof HttpError && e.status === 409) return c.json({ needsConfirm: e.message } satisfies SettingConfirmNeeded);
      throw e;
    }
  };
  app.get('/api/settings', (c) => c.json({ settings: settings.list(), machine: settings.machine() } satisfies SettingsResponse));
  app.put('/api/settings/:key', async (c) => {
    const body = await readBody(c);
    return answer(c, body, () => settings.set(c.req.param('key'), body.value, confirmed(c, body)));
  });
  app.delete('/api/settings/:key', async (c) => {
    const body = await readBody(c);
    return answer(c, body, () => settings.reset(c.req.param('key'), confirmed(c, body)));
  });
  return app;
}
