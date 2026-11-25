import type { Config } from '../../shared/config.ts';
import { mcpName } from '../data-guard/index.ts';

export interface McpVerdict { allow: boolean; reason: string }
export interface McpCheckDeps {
  config: Pick<Config, 'mcpProxyArgLimit' | 'dangerCheckMaxChars'>;
  rules: Record<string, 'allow' | 'deny'>;
  danger: (text: string, command: boolean) => { reason: string; refuse: boolean } | null;
  isProtected: (target: string) => boolean;
  guard: { screen: (tool: string, call: { command?: string; paths?: string[] }) => { block: boolean; reason: string } | null };
}

const COMMAND_KEY = /command|cmd|script|shell|exec|code/i;
const PATH_KEY = /path|file|dir|folder|cwd/i;
const URL_SHAPE = /^[a-z][a-z0-9+.-]*:\/\//i;
const PATH_SHAPE = /^(~|[a-z]:[\/]|\.{1,2}[\/]|[\/])|[\/]/i;
const MAX_DEPTH = 8;

interface Text { key: string; value: string }

// null: deeper or more text than the limits, which the caller refuses rather than check in part.
function texts(value: unknown, limit: number): Text[] | null {
  const out: Text[] = [];
  const walk = (v: unknown, key: string, depth: number): boolean => {
    if (typeof v === 'string') { out.push({ key, value: v }); return out.length <= limit; }
    if (v === null || typeof v !== 'object') return true;
    if (depth >= MAX_DEPTH) return false;
    return (Array.isArray(v) ? v.map((x) => [key, x] as const) : Object.entries(v).map(([k, x]) => [`${key}.${k}`, x] as const)).every(([k, x]) => walk(x, k, depth + 1));
  };
  return walk(value, '', 0) ? out : null;
}

// Hidden is what a call would be refused for: only an explicit allow reaches an agent nobody watches.
export const visibleTools = (tools: string[], rules: Record<string, 'allow' | 'deny'>): string[] => tools.filter((t) => rules[t] === 'allow');

export function checkMcpCall(call: { server: string; tool: string; arguments: unknown }, d: McpCheckDeps): McpVerdict {
  const refuse = (reason: string): McpVerdict => ({ allow: false, reason });
  const rule = d.rules[call.tool];
  if (rule === 'deny') return refuse('Denied by your MCP tool policy.');
  if (rule !== 'allow') return refuse('unattended run: nobody to ask, and the project has not allowed this tool');
  const found = texts(call.arguments, d.config.mcpProxyArgLimit);
  if (!found) return refuse(`too many values to check completely (limit ${d.config.mcpProxyArgLimit})`);
  const paths: string[] = [];
  for (const { key, value } of found) {
    if (value.length > d.config.dangerCheckMaxChars && COMMAND_KEY.test(key)) return refuse('too long to check completely');
    const danger = d.danger(value.slice(0, d.config.dangerCheckMaxChars), COMMAND_KEY.test(key));
    if (danger) return refuse(`${danger.refuse ? 'ERZA never runs this' : 'dangerous'}: ${danger.reason}`);
    if (URL_SHAPE.test(value) || value.length > d.config.dangerCheckMaxChars) continue;
    if (PATH_KEY.test(key) || PATH_SHAPE.test(value)) {
      if (d.isProtected(value)) return refuse('writes to a protected place');
      paths.push(value);
    }
  }
  const data = d.guard.screen(`mcp__${mcpName(call.server)}__${call.tool}`, { command: found.map((t) => t.value).join('\n').slice(0, d.config.dangerCheckMaxChars), paths });
  if (data?.block) return refuse(`ERZA's data guard stopped this: ${data.reason}`);
  return { allow: true, reason: 'Allowed by your MCP tool policy.' };
}
