import type { WorkflowNode } from '../../../../../contracts/workflows.ts';

const PINNED = new Set(['personaId', 'asks', 'profileId', 'fallbackProfileIds', 'connection', 'connectionId']);
// A bare name such as {{profile}} is a placeholder that renders to itself; anything else is a template.
const TEMPLATED = /\{\{(?!\s*[A-Za-z_]\w*\s*\}\})/;

function walk(v: unknown, at: string, pinned: boolean, out: [string, string][]): void {
  if (typeof v === 'string') { if (pinned) out.push([at, v]); }
  else if (Array.isArray(v)) v.forEach((x, i) => walk(x, `${at}/${i}`, pinned, out));
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) walk(x, `${at}/${k}`, pinned || PINNED.has(k), out);
}

function pinsOf(node: WorkflowNode): [string, string][] {
  const out: [string, string][] = [];
  walk(node.config, '', false, out);
  return out;
}

export const templatedPins = (node: WorkflowNode): string[] => pinsOf(node).filter(([, v]) => TEMPLATED.test(v)).map(([at]) => at);

// The id fields the permission manifest lists are read as written; a run that resolved one to something else was never approved.
export function movedPin(written: WorkflowNode, rendered: WorkflowNode): string | null {
  const now = new Map(pinsOf(rendered));
  const hit = pinsOf(written).find(([at, v]) => now.get(at) !== v);
  return hit ? hit[0] : null;
}
