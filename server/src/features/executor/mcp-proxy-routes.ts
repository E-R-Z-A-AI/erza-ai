import { Hono } from 'hono';
import type { Config } from '../../shared/config.ts';
import { HttpError, readBody } from '../../shared/http.ts';
import type { Audit } from '../../shared/audit.ts';
import type { WrittenPaths } from '../sessions/index.ts';
import { checkMcpCall, visibleTools, type McpCheckDeps } from './mcp-proxy-check.ts';

export interface ProxyFacts { projectId: string; root: string; guard: McpCheckDeps['guard']; rules: Record<string, Record<string, 'allow' | 'deny'>>; written: WrittenPaths }

export interface McpProxyRouteDeps {
  config: Config;
  audit: Audit;
  facts: (sessionId: string) => ProxyFacts | undefined;
  danger: (root: string, text: string, gate?: WrittenPaths) => { reason: string; refuse: boolean } | null;
  isProtected: (root: string, target: string) => boolean;
}

const text = (v: unknown, what: string): string => {
  if (typeof v !== 'string' || !v) throw new HttpError(`${what} must be a non-empty string.`);
  return v;
};

// Asked by an MCP proxy running inside an unattended session: which tools it may list, and whether one call may go on.
export function mcpProxyRoutes(deps: McpProxyRouteDeps): Hono {
  const app = new Hono();

  app.post('/api/executor/mcp-check', async (c) => {
    const body = await readBody(c);
    const sessionId = text(body.sessionId, 'sessionId');
    const server = text(body.server, 'server');
    const facts = deps.facts(sessionId);
    if (!facts) throw new HttpError('No session with an MCP proxy has this id.', 404);
    const rules = facts.rules[server] ?? {};
    const note = { actor: 'agent' as const, area: 'mcp' as const, projectId: facts.projectId, sessionId };
    if (Array.isArray(body.tools)) {
      const tools = body.tools.filter((t): t is string => typeof t === 'string');
      const visible = visibleTools(tools, rules);
      deps.audit({ ...note, action: 'mcp tools listed', detail: `${server}: ${visible.length} of ${tools.length} tools offered`, outcome: visible.length === tools.length ? 'all offered' : 'some hidden' });
      return c.json({ tools: visible });
    }
    const tool = text(body.tool, 'tool');
    const verdict = checkMcpCall({ server, tool, arguments: body.arguments }, {
      config: deps.config, rules, guard: facts.guard,
      danger: (t, command) => deps.danger(facts.root, t, command ? facts.written : undefined),
      isProtected: (t) => deps.isProtected(facts.root, t),
    });
    deps.audit({ ...note, action: 'mcp call checked', detail: `${server}/${tool}: ${verdict.reason}`.slice(0, deps.config.auditDetailChars), outcome: verdict.allow ? 'allowed' : 'refused' });
    return c.json(verdict);
  });

  return app;
}
