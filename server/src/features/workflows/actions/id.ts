export type ParsedAction =
  | { kind: 'service'; connectionId: string; action: string }
  | { kind: 'mcp'; connectionId: string; tool: string }
  | { kind: 'workflow'; workflowId: string }
  | { kind: 'preset'; presetId: string };

// Null for anything malformed: a two-part id without its slash, or a part left empty.
export function parseActionId(id: string): ParsedAction | null {
  const at = id.indexOf(':');
  const kind = id.slice(0, at);
  const rest = id.slice(at + 1);
  if (at < 0 || !rest) return null;
  if (kind === 'workflow') return { kind, workflowId: rest };
  if (kind === 'preset') return { kind, presetId: rest };
  const slash = rest.indexOf('/');
  const [a, b] = [rest.slice(0, slash), rest.slice(slash + 1)];
  if (slash <= 0 || !b) return null;
  if (kind === 'service') return { kind, connectionId: a, action: b };
  if (kind === 'mcp') return { kind, connectionId: a, tool: b };
  return null;
}
