import type { DecidedBy, PermissionLayer } from '../../../../contracts/api.ts';

export const LAYER_TITLE: Record<PermissionLayer, string> = { floor: 'Never allowed', dataGuard: 'Data guard', persona: 'Persona limits', teamScope: 'Task files', policy: 'Approvals', rule: 'Rules' };
export const LAYER_ORDER: readonly PermissionLayer[] = ['floor', 'dataGuard', 'persona', 'teamScope', 'policy', 'rule'];

export const DECIDER_TITLE: Record<DecidedBy, string> = { ...LAYER_TITLE, mcp: 'MCP tool policy', unattended: 'Nobody is there', timeout: 'Approval time limit', error: 'A check failed' };

// The layer card a deciding layer opens, or null when it has none.
export const CARD_OF: Record<DecidedBy, PermissionLayer | null> = { floor: 'floor', dataGuard: 'dataGuard', persona: 'persona', teamScope: 'teamScope', mcp: 'policy', policy: 'policy', rule: 'rule', unattended: null, timeout: null, error: null };

export const FLOOR_FIX = 'ERZA never runs this. Run it yourself in a terminal.';
export const OLDER_ENTRY = 'Details unavailable for this older entry';

export const TOOLS: { value: string; label: string; field: 'command' | 'path' | 'none' }[] = [
  { value: 'Bash', label: 'Run a command (Bash)', field: 'command' },
  { value: 'PowerShell', label: 'Run a command (PowerShell)', field: 'command' },
  { value: 'Write', label: 'Write a file', field: 'path' },
  { value: 'Edit', label: 'Edit a file', field: 'path' },
  { value: 'Read', label: 'Read a file', field: 'none' },
  { value: 'WebFetch', label: 'Fetch a web page', field: 'none' },
  { value: 'WebSearch', label: 'Search the web', field: 'none' },
  { value: 'mcp__server__tool', label: 'An MCP or other tool', field: 'none' },
];
