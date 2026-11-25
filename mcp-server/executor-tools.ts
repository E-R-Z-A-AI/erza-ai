import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { EXECUTOR_SESSION_ENV, type ExecutorResponse } from '../server/src/features/executor/contract.ts';
import { loadConfig } from '../server/src/shared/config.ts';
import { TOKEN_HEADER } from '../server/src/shared/security.ts';
import { bridgeToken } from './bridge-token.ts';

const config = loadConfig();
const sessionId = process.env[EXECUTOR_SESSION_ENV] ?? '';

async function bridge(action: string, body: unknown): Promise<string> {
  if (!sessionId) throw new Error(`ERZA did not say which session this is (${EXECUTOR_SESSION_ENV} is not set). These tools work in sessions started from ERZA.`);
  let token: string;
  try { token = bridgeToken(config.dataDir); } catch {
    throw new Error('ERZA is not running, so its tools are unavailable right now.');
  }
  const base = `http://${config.host}:${config.port}`;
  let res: Response;
  try {
    res = await fetch(`${base}/api/executor/${encodeURIComponent(sessionId)}/${action}`, { method: 'POST', headers: { [TOKEN_HEADER]: token, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  } catch {
    throw new Error(`ERZA is not reachable at ${base}.`);
  }
  const data: unknown = await res.json().catch(() => null);
  if (!res.ok) throw new Error((data as { error?: string } | null)?.error ?? `ERZA answered ${res.status}.`);
  return (data as ExecutorResponse).summary;
}

async function answer(action: string, body: unknown): Promise<CallToolResult> {
  try { return { content: [{ type: 'text', text: await bridge(action, body) }] }; } catch (error) {
    return { content: [{ type: 'text', text: (error as Error).message }], isError: true };
  }
}

const cwd = z.string().optional().describe('A folder inside the working copy to run in or resolve the path from; the session\'s own folder when left out.');
const file = z.string().min(1).describe('The file\'s path, relative to the working folder.');
const writes = { readOnlyHint: false, destructiveHint: true, openWorldHint: false };

const server = new McpServer({ name: 'erza-executor', version: '1.0.0' });

server.registerTool('run_command', {
  title: 'Run a command',
  description: 'Run a shell command in this session\'s separate git worktree. ERZA checks every command first and refuses dangerous ones, anything that could send secrets off this computer, and anything outside the worktree; nobody is there to approve, so a refused command is final. Returns the exit code, the files the command changed and its output. Use this instead of a shell tool.',
  inputSchema: { command: z.string().min(1).describe('The command line.'), cwd },
  annotations: writes,
}, (args) => answer('run', args));

server.registerTool('write_file', {
  title: 'Write a file',
  description: 'Create a file, or replace one, inside this session\'s separate git worktree. Credential files and paths outside the worktree are refused. Use this instead of a write tool.',
  inputSchema: { path: file, content: z.string().describe('The whole new content.'), cwd },
  annotations: writes,
}, (args) => answer('write', args));

server.registerTool('edit_file', {
  title: 'Edit a file',
  description: 'Replace one piece of text in a file inside this session\'s separate git worktree. The text to replace must occur exactly once; include enough around it. Use this instead of an edit tool.',
  inputSchema: { path: file, search: z.string().min(1).describe('The exact text to replace.'), replace: z.string().describe('What to put in its place.'), cwd },
  annotations: writes,
}, (args) => answer('edit', args));

await server.connect(new StdioServerTransport());
