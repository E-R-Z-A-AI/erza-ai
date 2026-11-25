import { ERZA_BROWSER_ASK } from '../../../../contracts/agent-tools.ts';
import { RISK_TIERS, type RiskTier } from '../../../../contracts/api.ts';

// Claude tool names, and the labels the Codex app-server adapter gives its command and file-change requests.
const TIERS: Record<string, RiskTier> = {
  Read: 'read', AskUserQuestion: 'read', Grep: 'read', Glob: 'read', LS: 'read', TodoWrite: 'read', Skill: 'read',
  Write: 'write', Edit: 'write', MultiEdit: 'write', NotebookEdit: 'write', apply_patch: 'write', 'file change': 'write',
  Bash: 'shell', PowerShell: 'shell', command: 'shell', KillShell: 'shell',
  // A subagent can run anything; leaving plan mode starts the work.
  Task: 'shell', Agent: 'shell', ExitPlanMode: 'shell',
  // Runs a shell command and reports each line it prints.
  Monitor: 'shell',
  WebFetch: 'network', WebSearch: 'network',
  [ERZA_BROWSER_ASK]: 'network',
};

// Always put to the person: no tier policy or session grant answers these.
export const ALWAYS_ASK = new Set(['ExitPlanMode', 'AskUserQuestion']);

// From the tool name alone: the input is the model's to write, so nothing in it can move the tier.
export function riskTier(tool: string): RiskTier {
  // Claude names MCP tools mcp__server__tool; the Codex adapter names them server/tool.
  if (tool.startsWith('mcp__') || tool.includes('/')) return 'external';
  return Object.hasOwn(TIERS, tool) ? TIERS[tool] : RISK_TIERS[RISK_TIERS.length - 1];
}
