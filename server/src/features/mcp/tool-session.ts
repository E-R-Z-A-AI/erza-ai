import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import type { McpSpec } from './connections.ts';
import { guardedFor, transportFor } from './probe.ts';

export interface McpToolRef { connectionId: string; tool: string }
export type McpRule = 'allow' | 'deny' | 'ask';
export interface McpToolHandle {
  key: string;
  connectionId: string;
  connection: string;
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  rule: McpRule;
  call(args: unknown, signal: AbortSignal): Promise<string>;
}
export interface McpToolSession { tools: McpToolHandle[]; close(): Promise<void> }
export interface ToolSessionLimits { clientName: string; callTimeoutMs: number; connectTimeoutMs: number; resultChars: number; fetchFn: typeof fetch }
export interface ToolSource { id: string; spec: McpSpec; rules: Record<string, 'allow' | 'deny'> }

const KEY_CHARS = 64;

function textOf(content: unknown, limit: number): string {
  const parts = Array.isArray(content) ? content : [];
  const text = parts.map((p) => (p && (p as { type?: string }).type === 'text' ? String((p as { text?: unknown }).text ?? '') : '[non-text result]')).join('\n');
  return text.length > limit ? `${text.slice(0, limit)}\n[cut at ${limit} characters]` : text;
}

// One connection per server for the life of the session; only the allow-listed tools are offered, each with the person's rule for it ('ask' when none).
export async function openToolSession(sources: ToolSource[], refs: McpToolRef[], limits: ToolSessionLimits): Promise<McpToolSession> {
  const clients: Client[] = [];
  const close = async () => { await Promise.all(clients.splice(0).map((c) => c.close().catch(() => {}))); };
  try {
    const tools: McpToolHandle[] = [];
    for (const source of sources) {
      const client = new Client({ name: limits.clientName, version: '1' });
      clients.push(client);
      let timer: NodeJS.Timeout | undefined;
      const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(`${source.spec.name} did not answer within ${Math.round(limits.connectTimeoutMs / 1000)} s.`)), limits.connectTimeoutMs); });
      try { await Promise.race([client.connect(transportFor(source.spec, undefined, guardedFor(source.spec, limits.fetchFn))), late]); } finally { clearTimeout(timer); }
      const listed = client.getServerCapabilities()?.tools ? (await client.listTools()).tools : [];
      for (const ref of refs.filter((r) => r.connectionId === source.id)) {
        const found = listed.find((t) => t.name === ref.tool);
        if (!found) throw new Error(`${source.spec.name} has no tool "${ref.tool}".`);
        const key = `${source.spec.name}__${found.name}`.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, KEY_CHARS);
        if (tools.some((t) => t.key === key)) throw new Error(`Two allowed tools share the name "${key}"; allow only one of them.`);
        tools.push({
          key, connectionId: source.id, connection: source.spec.name, name: found.name, description: found.description ?? '', inputSchema: found.inputSchema as Record<string, unknown>,
          rule: source.rules[found.name] ?? 'ask',
          call: async (args, signal) => {
            const result = await client.callTool({ name: found.name, arguments: (args ?? {}) as Record<string, unknown> }, undefined, { signal, timeout: limits.callTimeoutMs });
            const text = textOf(result.content, limits.resultChars);
            if (result.isError) throw new Error(text || `${found.name} failed.`);
            return text;
          },
        });
      }
    }
    return { tools, close };
  } catch (e) { await close(); throw e; }
}
