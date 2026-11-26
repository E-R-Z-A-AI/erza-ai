import type { WorkflowNeed } from '../../../../../contracts/workflows.ts';
import { neededConnection } from '../connection-need.ts';

export const PROFILE_PLACEHOLDER = '{{profile}}';
const SECRET = /\{\{\s*secret\.([A-Za-z_][A-Za-z0-9_]{0,63})\s*\}\}/g;
export const reviewPlaceholder = (n: number) => `todo.n${n}`;
const REVIEW = /\btodo\.n(\d{1,6})\b/g;

// What the person must still choose: placeholders in the definition, read from the saved definition rather than from what the model said.
export function needsOf(definition: unknown): WorkflowNeed[] {
  const needs: WorkflowNeed[] = [];
  const seen = new Set<string>();
  const add = (n: WorkflowNeed) => { const key = `${n.kind}|${n.pointer}|${n.service ?? ''}`; if (!seen.has(key)) { seen.add(key); needs.push(n); } };
  const def = definition as { nodes?: { id?: string; config?: unknown }[]; edges?: { from?: string; when?: unknown }[] } | null;
  const nodes = def?.nodes ?? [];
  const walk = (v: unknown, at: string, nodeId: string | undefined) => {
    if (typeof v === 'string') {
      if (v.trim() === PROFILE_PLACEHOLDER) add({ kind: 'profile', label: 'Choose a model profile', pointer: at, ...(nodeId ? { nodeId } : {}) });
      const service = neededConnection(v);
      if (service !== null) add({ kind: 'connection', label: `needs: connection ${service || 'an MCP connection'}`, service, pointer: at, ...(nodeId ? { nodeId } : {}) });
      for (const m of v.matchAll(SECRET)) add({ kind: 'secret', label: `Set the secret ${m[1]} in the vault`, service: m[1], pointer: at, ...(nodeId ? { nodeId } : {}) });
      for (const m of v.matchAll(REVIEW)) add({ kind: 'review', label: `Replace the imported part marked todo.n${m[1]}; the import report says why it was not converted`, service: `todo.n${m[1]}`, pointer: at, ...(nodeId ? { nodeId } : {}) });
    } else if (Array.isArray(v)) v.forEach((x, i) => walk(x, `${at}/${i}`, nodeId));
    else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) walk(x, `${at}/${k}`, nodeId);
  };
  nodes.forEach((n, i) => walk(n.config, `/nodes/${i}/config`, n.id));
  (def?.edges ?? []).forEach((e, i) => { if (e.when) walk(e.when, `/edges/${i}/when`, e.from); });
  return needs;
}

const personaIdsOf = (config: unknown): string[] => {
  const c = config as { personaId?: unknown; asks?: unknown; members?: unknown } | null;
  const text = (v: unknown): string[] => (typeof v === 'string' && v ? [v] : []);
  const members = Array.isArray(c?.members) ? c.members.flatMap((m) => text((m as { personaId?: unknown } | null)?.personaId)) : [];
  return [...text(c?.personaId), ...(Array.isArray(c?.asks) ? c.asks.flatMap(text) : []), ...members];
};

// The personas a definition's steps name that this computer does not have, so an import says what to create or choose instead.
export function personaNeedsOf(definition: unknown, exists: (id: string) => boolean): WorkflowNeed[] {
  const nodes = (definition as { nodes?: { id?: string; config?: unknown }[] } | null)?.nodes ?? [];
  return nodes.flatMap((n, i) => [...new Set(personaIdsOf(n.config))].filter((id) => !exists(id)).map((id): WorkflowNeed => ({
    kind: 'persona', label: `needs: the persona "${id}", which this computer does not have; create a persona with this id, or open the step and choose one of yours`, service: id, pointer: `/nodes/${i}/config`, ...(n.id ? { nodeId: n.id } : {}),
  })));
}
