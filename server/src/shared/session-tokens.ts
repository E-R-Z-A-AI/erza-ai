import { randomBytes } from 'node:crypto';

export const SESSION_TOKEN_ENV = 'ACC_SESSION_TOKEN';

export interface SessionScope { sessionId: string; projectId: string; mcp?: readonly string[] }

export class SessionTokens {
  private readonly live = new Map<string, SessionScope>();
  private readonly refused = new Map<string, number>();

  issue(scope: SessionScope): string {
    const token = randomBytes(32).toString('base64url');
    this.live.set(token, scope);
    return token;
  }

  revoke(token: string): void { this.live.delete(token); this.refused.delete(token); }

  refuse(token: string): number {
    const count = (this.refused.get(token) ?? 0) + 1;
    this.refused.set(token, count);
    return count;
  }

  scope(token: string | undefined): SessionScope | undefined { return token ? this.live.get(token) : undefined; }
}

const param = (raw: string): string => { try { return decodeURIComponent(raw); } catch { return raw; } };

// A session token reaches only what that session's own MCP servers call; everything else needs the person's token.
export async function sessionMayCall(scope: SessionScope, method: string, path: string, body: () => Promise<string>): Promise<boolean> {
  if (method !== 'POST') return false;
  const tools = /^\/api\/projects\/([^/]+)\/tools\/(.+)$/.exec(path);
  if (tools) {
    if (param(tools[1]) !== scope.projectId) return false;
    // A team call acts as its lead, so only the lead's own session may make it: the leadId in the body is not trusted.
    if (!tools[2].startsWith('team/')) return true;
    try {
      const parsed: unknown = JSON.parse(await body());
      return Boolean(parsed && typeof parsed === 'object' && (parsed as Record<string, unknown>).leadId === scope.sessionId);
    } catch { return false; }
  }
  const bridge = /^\/api\/mcp-bridge\/([^/]+)$/.exec(path);
  if (bridge) return scope.mcp?.includes(param(bridge[1])) === true;
  const executor = /^\/api\/executor\/([^/]+)\/[^/]+$/.exec(path);
  if (executor) return executor[1] !== 'mcp-check' && param(executor[1]) === scope.sessionId;
  if (path !== '/api/executor/mcp-check') return false;
  try {
    const parsed: unknown = JSON.parse(await body());
    const b = parsed && typeof parsed === 'object' ? parsed as Record<string, unknown> : {};
    return b.sessionId === scope.sessionId && b.projectId === scope.projectId;
  } catch { return false; }
}
