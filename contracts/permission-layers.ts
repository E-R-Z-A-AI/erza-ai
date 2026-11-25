import type { RiskTier } from './evidence.ts';

export const DECIDED_BY = ['floor', 'dataGuard', 'persona', 'teamScope', 'mcp', 'policy', 'rule', 'unattended', 'timeout', 'error'] as const;
export type DecidedBy = (typeof DECIDED_BY)[number];
export interface DecisionRef { layer: DecidedBy; ruleId?: string; tier?: RiskTier; fact: string }

// The layers a person can open on the Permissions screen, in the order a request meets them.
export const PERMISSION_LAYERS = ['floor', 'dataGuard', 'persona', 'teamScope', 'policy', 'rule'] as const;
export type PermissionLayer = (typeof PERMISSION_LAYERS)[number];

export interface LayerView { layer: PermissionLayer; order: number; editable: boolean; summary: string; items: { text: string; link?: string; key?: string; loose?: boolean }[]; risk?: 'loosens' }
export interface ProjectPermissions { projectId: string; layers: LayerView[]; closing: { summary: string; items: { text: string; link?: string }[] } }
export interface SmallestChange { layer: DecidedBy; action: string; link: string; risk: 'none' | 'loosens' | 'loosensRisky'; warning?: string }
export interface WhyRefused { ref: DecisionRef; layer: LayerView | null; rule: string; smallestChange: SmallestChange | null; known: boolean }
export interface TrailStep { layer: DecidedBy; said: 'pass' | 'refuse' | 'allow' | 'n/a'; fact: string }
export interface TestResult { decision: 'allow' | 'refuse' | 'ask'; ref: DecisionRef | null; trail: TrailStep[]; smallestChange: SmallestChange | null }
export interface TestRequest { tool: string; command?: string; paths?: string[]; persona?: string; unattended?: boolean }

export const TIER_WARNING: Record<RiskTier, string | null> = {
  read: null,
  write: 'Agents will change files in this project without asking you first.',
  shell: 'Agents will run any command without asking you first. A command can delete files, install software or send data away.',
  network: 'Agents will fetch pages and search the web without asking. What they read there can steer what they do next.',
  external: 'Agents will call MCP and unrecognised tools without asking. These reach systems outside this machine.',
};
export const DATA_GUARD_WARN_WARNING = 'The data guard will only warn when a session that saw a secret or a protected file sends data off this computer.';
export const VIA_HEADER = 'x-erza-via';
export const VIA_PERMISSIONS_SCREEN = 'permissions-screen';

export const TIER_PLAIN: Record<RiskTier, string> = { read: 'Reading files', write: 'Changing files', shell: 'Running commands', network: 'Web and network', external: 'MCP and other tools' };
export const PERSONA_MAY_NOT: Record<'write' | 'shell' | 'network' | 'external', string> = { write: 'Change files', shell: 'Run commands', network: 'Use the network', external: 'Use outside tools (MCP and the like)' };
