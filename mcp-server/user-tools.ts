import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { loadConfig } from '../server/src/shared/config.ts';
import { TOKEN_HEADER } from '../server/src/shared/security.ts';
import { bridgeToken } from './bridge-token.ts';
import { fenceUntrusted, withUntrustedNotice } from '../server/src/shared/untrusted.ts';
import { registerPersonalTools } from './personal-tools.ts';

// Registered for Claude Code at user level: runs in any folder, with no project, and offers read-only tools only.
const config = loadConfig();
const NOT_RUNNING = 'ERZA is not running; start it with npm start.';

async function bridge<T>(tool: string, body: unknown): Promise<T> {
  let token: string;
  try { token = bridgeToken(config.dataDir); } catch { throw new Error(NOT_RUNNING); }
  let res: Response;
  try {
    res = await fetch(`http://${config.host}:${config.port}/api/user-tools/${tool.replace(/^personal\//, '')}`, { method: 'POST', headers: { [TOKEN_HEADER]: token, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  } catch { throw new Error(NOT_RUNNING); }
  const data: unknown = await res.json().catch(() => null);
  if (!res.ok) throw new Error((data as { error?: string } | null)?.error ?? `ERZA answered ${res.status}.`);
  return data as T;
}

async function answer(work: () => Promise<string>): Promise<CallToolResult> {
  try { return { content: [{ type: 'text', text: withUntrustedNotice(await work()) }] }; } catch (error) {
    return { content: [{ type: 'text', text: (error as Error).message }], isError: true };
  }
}

const server = new McpServer({ name: 'erza-user-tools', version: '1.0.0' });
const readOnlyServer = { registerTool: (name: string, spec: { annotations?: { readOnlyHint?: boolean } }, ...rest: unknown[]) => {
  if (spec.annotations?.readOnlyHint === true) (server.registerTool as (...a: unknown[]) => unknown)(name, spec, ...rest);
} } as unknown as McpServer;

registerPersonalTools(readOnlyServer, bridge, answer, (text, source) => fenceUntrusted(text, source, config.untrustedLabelChars));

await server.connect(new StdioServerTransport());
