import type { MiddlewareHandler } from 'hono';
import type { Audit } from '../../shared/audit.ts';
import { CREDENTIAL_KEY, TOKEN_HEADER, type Credential } from '../../shared/security.ts';
import type { SessionTokens } from '../../shared/session-tokens.ts';
import { toolOfRoute } from './tool-names.ts';

const param = (raw: string): string => { try { return decodeURIComponent(raw); } catch { return raw; } };

// A project can set one of ERZA's tools to deny. The runtime hides it; this refuses the route too, for a session calling it directly.
export function denyToolRules(denied: (projectId: string, tool: string) => boolean, tokens: SessionTokens, audit: Audit): MiddlewareHandler {
  return async (c, next) => {
    const credential = c.get(CREDENTIAL_KEY) as Credential | undefined;
    const match = credential?.kind === 'session' ? /^\/api\/projects\/([^/]+)\/tools\/(.+)$/.exec(c.req.path) : null;
    const tool = match ? toolOfRoute(match[2]) : undefined;
    if (match && tool && denied(param(match[1]), tool)) {
      const given = c.req.header(TOKEN_HEADER);
      if (given && tokens.refuse(given) === 1) audit({ actor: 'agent', area: 'access', action: 'tool denied by project rule', sessionId: (credential as { sessionId: string }).sessionId, projectId: param(match[1]), detail: tool, outcome: 'denied' });
      return c.json({ error: `${tool} is set to deny for this project.` }, 403);
    }
    await next();
  };
}
