import { z } from 'zod';
import { HttpError } from '../../../shared/http.ts';

export type RefusalReason = 'too-large' | 'too-many-nodes' | 'too-deep' | 'invalid' | 'too-slow' | 'manifest-changed' | 'no-manifest';

export class ImportRefusal extends HttpError {
  readonly reason: RefusalReason;
  constructor(reason: RefusalReason, message: string, status = 422) { super(message, status, `import-${reason}`); this.reason = reason; }
}

export const ExternalNodeSchema = z.looseObject({
  name: z.string().min(1).max(200),
  type: z.string().min(1).max(200),
  typeVersion: z.number().optional(),
  parameters: z.record(z.string(), z.unknown()).default({}),
  position: z.tuple([z.number(), z.number()]).optional(),
  credentials: z.record(z.string(), z.looseObject({ id: z.string().nullish(), name: z.string().nullish() })).optional(),
  disabled: z.boolean().optional(),
  onError: z.string().optional(),
  retryOnFail: z.boolean().optional(),
  maxTries: z.number().optional(),
  waitBetweenTries: z.number().optional(),
});
const Link = z.object({ node: z.string(), type: z.string(), index: z.number().int().min(0) });
const WorkflowSchema = z.object({
  name: z.string().max(500).optional(),
  nodes: z.array(ExternalNodeSchema),
  connections: z.record(z.string(), z.record(z.string(), z.array(z.array(Link).nullable()))).default({}),
});
export type ExternalNode = z.infer<typeof ExternalNodeSchema>;
export type ExternalWorkflow = z.infer<typeof WorkflowSchema>;

export interface SourceLimits { nodes: number; depth: number }

const UNSAFE = new Set(['__proto__', 'prototype']);

// Copies plain JSON, leaving out keys that could reach a prototype, and refuses nesting past the cap.
function plain(v: unknown, depth: number, cap: number): unknown {
  if (depth > cap) throw new ImportRefusal('too-deep', `The file is nested more than ${cap} levels deep (ACC_EXTERNAL_IMPORT_EXPR_DEPTH).`);
  if (Array.isArray(v)) return v.map((x) => plain(x, depth + 1, cap));
  if (v && typeof v === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) if (!UNSAFE.has(k)) Object.defineProperty(out, k, { value: plain(x, depth + 1, cap), enumerable: true, writable: true, configurable: true });
    return out;
  }
  return v;
}

// Only the name, the steps and their links are read; sample data, saved state, tags and settings never are.
export function readSource(raw: unknown, limits: SourceLimits): ExternalWorkflow {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new ImportRefusal('invalid', 'workflow: the exported workflow, a JSON object with nodes and connections.');
  const r = raw as Record<string, unknown>;
  if (!Array.isArray(r.nodes)) throw new ImportRefusal('invalid', 'This file has no list of nodes, so it is not a workflow export this import reads.');
  if (r.nodes.length > limits.nodes) throw new ImportRefusal('too-many-nodes', `The file has ${r.nodes.length} steps; at most ${limits.nodes} are imported (ACC_EXTERNAL_IMPORT_NODES).`, 413);
  const kept = plain({ name: r.name, nodes: r.nodes, connections: r.connections ?? {} }, 0, limits.depth);
  const parsed = WorkflowSchema.safeParse(kept);
  if (!parsed.success) {
    const where = parsed.error.issues.slice(0, 3).map((i) => i.path.map(String).join('.') || 'the file').join(', ');
    throw new ImportRefusal('invalid', `The file does not read as a workflow export (at ${where}).`);
  }
  const names = new Set<string>();
  for (const n of parsed.data.nodes) {
    if (names.has(n.name)) throw new ImportRefusal('invalid', 'Two steps in the file share one name, so their links cannot be told apart.');
    names.add(n.name);
  }
  return parsed.data;
}
