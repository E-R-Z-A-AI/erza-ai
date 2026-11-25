import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { SSEClientTransport } from '@modelcontextprotocol/sdk/client/sse.js';
import { getDefaultEnvironment, StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema, type CallToolResult, type Tool } from '@modelcontextprotocol/sdk/types.js';
import { loadConfig, MCP_UPSTREAM_ENV, PROJECT_ID_ENV, SESSION_ID_ENV } from '../server/src/shared/config.ts';
import { SESSION_TOKEN_ENV } from '../server/src/shared/session-tokens.ts';
import { TOKEN_HEADER } from '../server/src/shared/security.ts';
import { bridgeToken } from './bridge-token.ts';
import type { McpSpec } from '../server/src/features/mcp/index.ts';

const config = loadConfig();
const sessionId = process.env[SESSION_ID_ENV] ?? '';
const projectId = process.env[PROJECT_ID_ENV] ?? '';
const upstream = JSON.parse(process.env[MCP_UPSTREAM_ENV] ?? 'null') as McpSpec | null;
if (upstream && upstream.transport !== 'stdio' && upstream.viaBridge) upstream.headers = { ...upstream.headers, [TOKEN_HEADER]: process.env[SESSION_TOKEN_ENV] ?? '' };
if (!upstream || !sessionId) {
  console.error(`ERZA's MCP proxy needs ${MCP_UPSTREAM_ENV} and ${SESSION_ID_ENV}; it is started by ERZA for unattended sessions.`);
  process.exit(1);
}

const clip = (text: string) => text.replace(/\s+/g, ' ').trim().slice(0, config.mcpProxyResultChars);
const refused = (text: string): CallToolResult => ({ content: [{ type: 'text', text }], isError: true });

// Any failure to get an answer from ERZA is a refusal.
async function ask<T>(body: Record<string, unknown>): Promise<T> {
  let token: string;
  try { token = bridgeToken(config.dataDir); } catch { throw new Error('ERZA is not running, so this call was not checked.'); }
  let res: Response;
  try {
    res = await fetch(`http://${config.host}:${config.port}/api/executor/mcp-check`, {
      method: 'POST', headers: { [TOKEN_HEADER]: token, 'content-type': 'application/json' },
      body: JSON.stringify({ sessionId, projectId, server: upstream!.name, ...body }), signal: AbortSignal.timeout(config.mcpProxyTimeoutMs),
    });
  } catch { throw new Error('ERZA did not answer in time, so this call was not checked.'); }
  const data: unknown = await res.json().catch(() => null);
  if (!res.ok) throw new Error((data as { error?: string } | null)?.error ?? `ERZA answered ${res.status}.`);
  return data as T;
}

const client = new Client({ name: config.mcpClientName, version: '1' });
await client.connect(upstream.transport === 'stdio'
  ? new StdioClientTransport({ command: upstream.command, args: upstream.args, env: { ...getDefaultEnvironment(), ...upstream.env }, stderr: 'inherit' })
  : upstream.transport === 'sse'
    ? new SSEClientTransport(new URL(upstream.url), { requestInit: { headers: upstream.headers } })
    : new StreamableHTTPClientTransport(new URL(upstream.url), { requestInit: { headers: upstream.headers } }));

const server = new Server({ name: upstream.name, version: '1' }, { capabilities: { tools: {} } });

server.setRequestHandler(ListToolsRequestSchema, async () => {
  const tools: Tool[] = [];
  for (let cursor: string | undefined; tools.length < config.mcpToolLimit;) {
    const page = await client.listTools(cursor ? { cursor } : undefined);
    tools.push(...page.tools);
    cursor = page.nextCursor;
    if (!cursor) break;
  }
  try {
    const { tools: visible } = await ask<{ tools: string[] }>({ tools: tools.map((t) => t.name) });
    return { tools: tools.filter((t) => visible.includes(t.name)) };
  } catch { return { tools: [] }; }
});

server.setRequestHandler(CallToolRequestSchema, async (request): Promise<CallToolResult> => {
  const { name, arguments: args } = request.params;
  try {
    const verdict = await ask<{ allow: boolean; reason: string }>({ tool: name, arguments: args ?? {} });
    if (!verdict.allow) return refused(`ERZA refused this call: ${verdict.reason}`);
  } catch (error) { return refused(`ERZA refused this call: ${(error as Error).message}`); }
  try { return (await client.callTool({ name, arguments: args })) as CallToolResult; } catch (error) { return refused(clip((error as Error).message)); }
});

await server.connect(new StdioServerTransport());
process.on('exit', () => { void client.close(); });
