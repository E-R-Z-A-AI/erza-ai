import { Hono } from 'hono';
import type { SandboxStatus } from '../../../../contracts/api.ts';
import type { Audit } from '../../shared/audit.ts';
import type { Config } from '../../shared/config.ts';
import { HttpError, readBody } from '../../shared/http.ts';
import { byPersonHere } from '../../shared/security.ts';
import { convertUserHook } from './hooks.ts';

export function sandboxRoutes({ status, config, audit }: { status: () => Promise<SandboxStatus>; config: Config; audit: Audit }): Hono {
  const app = new Hono();
  app.get('/api/sandbox', async (c) => c.json(await status()));

  app.post('/api/sandbox/hooks/convert', async (c) => {
    if (!byPersonHere(c, config)) throw new HttpError('Your user-level hooks change only on this computer, from the ERZA page.', 403);
    const { ref } = await readBody(c);
    if (typeof ref !== 'string' || !ref) throw new HttpError('ref must name a hook.');
    let done: { before: string; after: string };
    try { done = convertUserHook(config.agentSandboxClaudeDir, ref, config.fileLimitChars); } catch (e) { throw new HttpError((e as Error).message, 409); }
    audit({ actor: 'person', area: 'harness', action: 'user-level hook converted to PowerShell', detail: `${ref}: ${done.before} -> ${done.after}`.slice(0, config.auditDetailChars), outcome: 'changed' });
    return c.json({ ok: true, ...done });
  });
  return app;
}
