import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { SSEClientTransport } from '@modelcontextprotocol/sdk/client/sse.js';
import { getDefaultEnvironment, StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import type { McpHealth } from '../../../../contracts/api.ts';
import { isLocal } from '../../shared/place.ts';
import type { McpSpec } from './connections.ts';
import { toolPrint, type ToolPrint } from './policy.ts';

export interface ProbeLimits { timeoutMs: number; toolLimit: number; textChars: number; clientName: string; fetchFn: typeof fetch }

// A loopback server the owner configured is reached directly; any other remote address goes through the guarded fetch.
export const guardedFor = (spec: McpSpec, guarded: typeof fetch): typeof fetch | undefined => (spec.transport === 'stdio' || isLocal(spec.url) ? undefined : guarded);

export function transportFor(spec: McpSpec, onStderr?: (chunk: string) => void, fetchFn?: typeof fetch): Transport {
  if (spec.transport === 'stdio') {
    const transport = new StdioClientTransport({ command: spec.command, args: spec.args, env: { ...getDefaultEnvironment(), ...spec.env }, stderr: 'pipe' });
    if (onStderr) transport.stderr?.on('data', (chunk: Buffer) => onStderr(chunk.toString('utf8')));
    return transport;
  }
  const init = { requestInit: { headers: spec.headers }, ...(fetchFn ? { fetch: fetchFn, eventSourceInit: { fetch: fetchFn as never } } : {}) };
  return spec.transport === 'sse' ? new SSEClientTransport(new URL(spec.url), init) : new StreamableHTTPClientTransport(new URL(spec.url), init);
}

// Connects the way a runtime would, asks for the server's identity and tool list, and disconnects. Calls no tool.
export async function probe(spec: McpSpec, limits: ProbeLimits): Promise<McpHealth & { fingerprint?: ToolPrint }> {
  const started = Date.now();
  const clip = (s: string) => s.replace(/\s+/g, ' ').trim().slice(0, limits.textChars);
  const client = new Client({ name: limits.clientName, version: '1' });
  let stderr = '';
  let timer: NodeJS.Timeout | undefined;
  try {
    const run = (async () => {
      await client.connect(transportFor(spec, (chunk) => { stderr = (stderr + chunk).slice(-limits.textChars); }, guardedFor(spec, limits.fetchFn)));
      const info = client.getServerVersion();
      const listed = client.getServerCapabilities()?.tools ? (await client.listTools()).tools : [];
      return {
        state: 'connected' as const, error: null, server: info ? clip(`${info.name} ${info.version}`) : null,
        tools: listed.slice(0, limits.toolLimit).map((t) => ({ name: t.name, description: clip(t.description ?? '') })),
        // Over every tool, unclipped: a tool past the display limit can change too.
        fingerprint: toolPrint(listed),
      };
    })();
    const timeout = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(`No answer within ${Math.round(limits.timeoutMs / 1000)} s.`)), limits.timeoutMs); });
    const result = await Promise.race([run, timeout]);
    return { ...result, checkedAt: new Date().toISOString(), durationMs: Date.now() - started };
  } catch (error) {
    const message = clip(`${(error as Error).message ?? String(error)}${stderr.trim() ? ` · ${stderr}` : ''}`);
    const auth = /\b401\b|unauthori[sz]ed|\b403\b|forbidden|invalid_token|authentication/i.test(message);
    return { state: auth ? 'needs-auth' : 'failed', error: message, server: null, tools: [], checkedAt: new Date().toISOString(), durationMs: Date.now() - started };
  } finally {
    clearTimeout(timer);
    await client.close().catch(() => {});
  }
}
