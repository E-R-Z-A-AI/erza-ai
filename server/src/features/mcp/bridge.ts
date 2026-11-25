import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import type { Tool } from '@modelcontextprotocol/sdk/types.js';
import { Hono } from 'hono';
import type { Config } from '../../shared/config.ts';
import { HttpError } from '../../shared/http.ts';
import { TOKEN_HEADER } from '../../shared/security.ts';
import type { SessionScope, SessionTokens } from '../../shared/session-tokens.ts';
import type { McpConnections, McpSpec } from './connections.ts';
import { MCP_BRIDGE_ROUTE } from './bridge-route.ts';
import { guardedFor, transportFor } from './probe.ts';


interface RpcRequest { jsonrpc?: string; id?: string | number | null; method?: string; params?: Record<string, unknown> }
type Remote = Exclude<McpSpec, { transport: 'stdio' }>;

const unauthorized = (error: unknown) => /\b401\b|unauthori[sz]ed|invalid_token/i.test((error as Error)?.message ?? String(error));
const fail = (id: RpcRequest['id'], code: number, message: string) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message } });
const ok = (id: RpcRequest['id'], result: unknown) => ({ jsonrpc: '2.0', id: id ?? null, result });

// A session reaches a remote MCP server only through here: the bridge holds the sign-in and the stored headers and adds them itself.
export class McpBridge {
  private readonly config: Config;
  private readonly connections: McpConnections;
  private readonly fetchFn: typeof fetch;
  private readonly upstreams = new Map<string, { key: string; ready: Promise<Client> }>();

  constructor(config: Config, connections: McpConnections, fetchFn: typeof fetch) {
    this.config = config; this.connections = connections; this.fetchFn = fetchFn;
  }

  private async remote(id: string, projectId: string): Promise<Remote> {
    const spec = (await this.connections.specs([id], projectId)).specs[0]?.spec;
    if (!spec || spec.transport === 'stdio') throw new HttpError('This MCP connection is not available to this session: it is gone, untrusted, not switched on for the project, or its tools changed since you approved them.', 404);
    return spec;
  }

  private client(id: string, spec: Remote, fresh: boolean): Promise<Client> {
    const key = JSON.stringify([spec.transport, spec.url, spec.headers]);
    const held = this.upstreams.get(id);
    if (held && held.key === key && !fresh) return held.ready;
    void held?.ready.then((c) => c.close()).catch(() => {});
    const ready = (async () => {
      const next = new Client({ name: this.config.mcpClientName, version: '1' });
      await next.connect(transportFor(spec, undefined, guardedFor(spec, this.fetchFn)));
      return next;
    })();
    this.upstreams.set(id, { key, ready });
    ready.catch(() => { if (this.upstreams.get(id)?.ready === ready) this.upstreams.delete(id); });
    return ready;
  }

  private async use<T>(id: string, projectId: string, spec: Remote, run: (c: Client) => Promise<T>): Promise<T> {
    try { return await run(await this.client(id, spec, false)); } catch (error) {
      if (!unauthorized(error)) throw error;
      return run(await this.client(id, await this.remote(id, projectId), true));
    }
  }

  private async listed(id: string, projectId: string, spec: Remote): Promise<Tool[]> {
    const tools: Tool[] = await this.use(id, projectId, spec, async (c) => {
      const all: Tool[] = [];
      for (let cursor: string | undefined; all.length < this.config.mcpToolLimit;) {
        const page = await c.listTools(cursor ? { cursor } : undefined);
        all.push(...page.tools);
        cursor = page.nextCursor;
        if (!cursor) break;
      }
      return all;
    });
    return tools.filter((t) => spec.toolRules?.[t.name] !== 'deny');
  }

  async handle(scope: SessionScope, id: string, message: RpcRequest): Promise<unknown | null> {
    if (message.id === undefined) return null;
    const spec = await this.remote(id, scope.projectId);
    switch (message.method) {
      case 'initialize': return ok(message.id, { protocolVersion: String(message.params?.protocolVersion ?? '2025-03-26'), capabilities: { tools: {} }, serverInfo: { name: spec.name, version: '1' } });
      case 'ping': return ok(message.id, {});
      case 'tools/list': {
        try { return ok(message.id, { tools: await this.listed(id, scope.projectId, spec) }); } catch (error) { return fail(message.id, -32603, this.clip(error)); }
      }
      case 'tools/call': {
        const name = String(message.params?.name ?? '');
        if (spec.toolRules?.[name] === 'deny') return ok(message.id, { content: [{ type: 'text', text: `ERZA refused this call: ${name} is set to deny for this project.` }], isError: true });
        try { return ok(message.id, await this.use(id, scope.projectId, spec, (c) => c.callTool({ name, arguments: (message.params?.arguments ?? {}) as Record<string, unknown> }))); } catch (error) {
          return ok(message.id, { content: [{ type: 'text', text: this.clip(error) }], isError: true });
        }
      }
      default: return fail(message.id, -32601, `Method not found: ${message.method}`);
    }
  }

  private clip(error: unknown): string { return ((error as Error).message ?? String(error)).replace(/\s+/g, ' ').slice(0, this.config.mcpProxyResultChars); }

  forget(id: string): void {
    const held = this.upstreams.get(id);
    this.upstreams.delete(id);
    void held?.ready.then((c) => c.close()).catch(() => {});
  }
}

export function mcpBridgeRoutes({ bridge, tokens }: { bridge: McpBridge; tokens: SessionTokens }): Hono {
  const app = new Hono();
  app.post(`${MCP_BRIDGE_ROUTE}/:connection`, async (c) => {
    const scope = tokens.scope(c.req.header(TOKEN_HEADER));
    if (!scope) throw new HttpError('Only a running session reaches an MCP connection through the bridge.', 403);
    let body: unknown;
    try { body = await c.req.json(); } catch { return c.json(fail(null, -32700, 'Parse error'), 400); }
    const id = c.req.param('connection');
    const answers = (await Promise.all((Array.isArray(body) ? body : [body]).map((m) => bridge.handle(scope, id, (m ?? {}) as RpcRequest)))).filter((a) => a !== null);
    if (!answers.length) return c.body(null, 202);
    return c.json(Array.isArray(body) ? answers : answers[0]);
  });
  return app;
}
