import type { SkillSummary } from './skills.ts';

export type McpTransport = 'stdio' | 'http' | 'sse';
export interface McpCatalogEntry {
  id: string; name: string; title: string; description: string; version: string | null; source: 'registry' | 'local' | 'curated';
  transports: McpTransport[]; remoteUrl: string | null; packages: string[]; requires: string[]; homepage: string | null;
  curation?: McpCuration;
}
export const MCP_CAPABILITY_CLASSES = ['read', 'write', 'send', 'spend'] as const;
export type McpCapabilityClass = (typeof MCP_CAPABILITY_CLASSES)[number];
// official: the publisher is the service itself. tested: runtimes ERZA ran it with; empty means not tested. source: the docs page checked.
export interface McpCuration { service: string; publisher: string; official: boolean; capabilities: McpCapabilityClass[]; requirements: string[]; tested: string[]; status: 'available' | 'beta' | 'experimental'; source: string }
export interface McpCatalogResponse { entries: McpCatalogEntry[]; total: number | null; next: string | null; error: string | null }
export type McpHealthState = 'connected' | 'failed' | 'needs-auth' | 'untested';
export interface McpTool { name: string; description: string }
export interface McpHealth { state: McpHealthState; checkedAt: string | null; durationMs: number | null; error: string | null; server: string | null; tools: McpTool[] }
// target and secretKeys are for display: values of environment variables and headers never leave the bridge.
// origins: where the connection is configured, by name. removable: it was added here, so it can be removed here.
export interface McpConnection {
  id: string; name: string; origins: string[]; transport: McpTransport; target: string; secretKeys: string[];
  projectId: string | null; needsTrust: boolean; removable: boolean; health: McpHealth;
  // Its secret headers sit in a file only the owner can read, not encrypted: there was no vault and the person chose plain.
  secretsInClear?: boolean;
  // A remote connection only: whether ERZA holds its own OAuth sign-in for it.
  signIn?: 'signed-in' | 'signed-out';
  // Ships with ERZA: not one of the person's connections, so summaries leave it out.
  builtin?: boolean;
}
// signInRedirect: the address a service sends the browser back to after a sign-in, for a client the person registers.
export interface McpConnectionsResponse { connections: McpConnection[]; errors: string[]; signInRedirect?: string }
export interface McpConnectionResponse { connection: McpConnection }

// missing: ids still enabled on the project whose skill or connection can no longer be found.
export interface ProjectSkillsResponse { skills: SkillSummary[]; missing: string[] }
export interface ProjectMcpResponse { connections: McpConnection[]; missing: string[]; tools?: Record<string, McpProjectTools> }
export const MCP_TOOL_RULES = ['allow', 'ask', 'deny'] as const;
export type McpToolRule = (typeof MCP_TOOL_RULES)[number];
// approved: the discovered tools match what was approved. changed: they differ, and sessions do not get the connection until
// re-approved. unpinned: discovered but never approved here. not-checked: no discovery since the bridge started.
export type McpPinState = 'approved' | 'changed' | 'unpinned' | 'not-checked';
export interface McpToolChange { tool: string; change: 'added' | 'removed' | 'description changed' | 'input changed' }
// rules: tools set to allow or deny; a tool left out is asked about.
export interface McpProjectTools { rules: Record<string, Exclude<McpToolRule, 'ask'>>; pin: { state: McpPinState; approvedAt: string | null; changes: McpToolChange[] } }
