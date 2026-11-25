import type { WorkflowDefinition } from '../../../../../../../contracts/workflows.ts';
import type { Handoff } from '../../../engine/port.ts';
import type { NodeContext } from '../../../engine/steps.ts';

const cache = new WeakMap<WorkflowDefinition, Map<string, string[]>>();

// The registry imports every node module, this one included, so it is read at run time.
async function writersOf(def: WorkflowDefinition): Promise<Map<string, string[]>> {
  const held = cache.get(def);
  if (held) return held;
  const { nodeSpec } = await import('../../../registry.ts');
  const out = new Map<string, string[]>();
  for (const n of def.nodes) {
    const spec = nodeSpec(n.type);
    const parsed = spec?.config.safeParse(spec.migrate ? spec.migrate(n.config ?? {}) : (n.config ?? {}));
    if (!spec || !parsed?.success) continue;
    for (const key of spec.writes(parsed.data)) out.set(key, [...(out.get(key) ?? []), n.id]);
  }
  cache.set(def, out);
  return out;
}

// receives absent: every key that holds a value.
export async function handoffOf(ctx: NodeContext, receives: string[] | undefined): Promise<Handoff[]> {
  const values = ctx.vars.values;
  const keys = (receives ?? Object.keys(values)).filter((k) => values[k] !== null && values[k] !== undefined);
  if (!keys.length) return [];
  const writers = await writersOf(ctx.graph.def);
  const limit = ctx.bindings.handoffChars ?? Infinity;
  return keys.map((key) => {
    const v = values[key];
    const full = typeof v === 'string' ? v : JSON.stringify(v);
    return { key, from: writers.get(key) ?? [], text: full.slice(0, limit), truncated: full.length > limit };
  });
}
