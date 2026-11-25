import type { WorkflowPreset, WorkflowToolsResponse } from '../../../../contracts/workflows.ts';

export function presetConfig(p: WorkflowPreset, connections: WorkflowToolsResponse['connections']): Record<string, unknown> {
  const config = structuredClone(p.config);
  if (p.type !== 'tool.mcp') return config;
  const hint = p.connectionHint?.toLowerCase();
  const match = hint ? connections.find((c) => `${c.id} ${c.name}`.toLowerCase().includes(hint)) : undefined;
  return { connection: match?.id ?? '', ...config };
}
