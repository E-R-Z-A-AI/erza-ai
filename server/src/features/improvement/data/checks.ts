import type { PermissionManifest } from '../../../../../contracts/permissions.ts';
import type { ValidationIssue, WorkflowDefinition, WorkflowNode } from '../../../../../contracts/workflows.ts';
import { ALL_MODULES, canonical, diffManifests, touchesProtected, validateWorkflow, type ExpressionLanguage } from '../../workflows/index.ts';

const BY_TYPE = new Map(ALL_MODULES.map((m) => [m.spec.type, m]));

export interface ChangeRules {
  // The one step a change to a draft may touch; null for a new workflow.
  nodeId: string | null;
  // A placeholder may become another type of step; a fix keeps the step's type.
  typeMay: 'stay' | 'change';
  // New action scopes on a connection the workflow already uses; publishing still asks the person to approve them.
  scopesOnKnownConnection: boolean;
  // Which new profiles may appear: for a new workflow, its personas; for a change to a draft, none.
  profile: (profile: string) => boolean;
}

export interface CheckDeps {
  lang: ExpressionLanguage;
  check: (definition: unknown) => ValidationIssue[];
  manifest: (definition: WorkflowDefinition) => Promise<PermissionManifest>;
}

const same = (a: unknown, b: unknown) => canonical(a ?? null) === canonical(b ?? null);
const strings = (v: unknown): string[] => (typeof v === 'string' ? [v] : Array.isArray(v) ? v.flatMap(strings) : v && typeof v === 'object' ? Object.values(v).flatMap(strings) : []);
const needs = (d: WorkflowDefinition) => new Set(d.nodes.flatMap((n) => BY_TYPE.get(n.type)?.traits.needs ?? []));
const errorKey = (i: ValidationIssue) => `${i.nodeId ?? ''}|${i.message}`;

function shapeRefusal(before: WorkflowDefinition, after: WorkflowDefinition, rules: ChangeRules): string | null {
  if (!same(before.settings, after.settings) || !same(before.inputs, after.inputs) || !same(before.outputs, after.outputs) || before.entry !== after.entry || !same(before.state, after.state) || !same(before.edges, after.edges)) return 'it changes more than one step';
  if (!same(before.nodes.map((n) => n.id), after.nodes.map((n) => n.id))) return 'it adds, removes or reorders steps';
  for (const [i, b] of before.nodes.entries()) {
    const a = after.nodes[i]!;
    if (b.id !== rules.nodeId) { if (!same(a, b)) return `it changes the step "${b.id}" as well`; continue; }
    if (b.type.startsWith('agent.') || a.type.startsWith('agent.')) return 'it changes an agent step, which could change whose limits apply';
    if (rules.typeMay === 'stay' && a.type !== b.type) return 'it changes the type of the step';
    const { config: _ac, type: _at, ...restA } = a;
    const { config: _bc, type: _bt, ...restB } = b;
    if (!same(restA, restB)) return 'it changes more of the step than its settings';
  }
  return null;
}

const protectedIn = (paths: string[]) => { const touched = touchesProtected(paths); return touched.length ? `it names a protected path (${touched[0]})` : null; };

function reachRefusal(before: PermissionManifest | null, after: PermissionManifest, rules: ChangeRules): string | null {
  const touched = protectedIn(after.paths);
  if (touched) return touched;
  const { widened, added } = diffManifests(before, after);
  const left = widened.filter((k) => {
    if (k === 'profiles') return !(added.profiles ?? []).every(rules.profile);
    if (k === 'connections') return !(rules.scopesOnKnownConnection && before && (added.connections ?? []).every((c) => before.connections.some((x) => x.connectionId === c.connectionId)));
    if (k === 'privateData') return before !== null;
    return true;
  });
  return left.length ? `it would reach more than before (${left.join(', ')})` : null;
}

// The step's own conformance sample, with this config in place of the sample's, must still validate.
export function conformanceRefusal(node: WorkflowNode, lang: ExpressionLanguage): string | null {
  const mod = BY_TYPE.get(node.type);
  if (!mod) return `ERZA has no step of type ${node.type}`;
  const sample = mod.sample.definition;
  const at = sample.nodes.find((n) => n.type === node.type);
  if (!at) return `the step type ${node.type} has no conformance sample`;
  let writes: string[] = [];
  try { writes = mod.spec.writes((mod.spec.migrate ? mod.spec.migrate(node.config) : node.config) as never); } catch { return 'its settings do not fit its step type'; }
  const state = { ...sample.state, ...Object.fromEntries(writes.filter((k) => !sample.state[k]).map((k) => [k, { schema: {}, reducer: 'last' as const }])) };
  const def = { ...sample, state, nodes: sample.nodes.map((n) => (n === at ? { ...n, config: node.config } : n)) };
  // The sample has no steps before this one, so a read of their state is not this config's fault.
  const wrong = validateWorkflow(def, lang).issues.find((i) => i.level === 'error' && i.nodeId === at.id && !i.message.includes('which no node writes'));
  return wrong ? `it does not fit its step's conformance sample: ${wrong.message}` : null;
}

// Mechanical: a data proposal is refused before it reaches the Inbox when it widens what a workflow reaches, touches a
// protected path, changes more than the one step, adds a trait, or brings an error the definition did not have.
export async function changeRefusal(d: CheckDeps, before: WorkflowDefinition | null, after: WorkflowDefinition, rules: ChangeRules): Promise<string | null> {
  const touched = protectedIn(strings(after.nodes).flatMap((s) => s.split(/[\s"'`]+/)));
  if (touched) return touched;
  const issues = d.check(after);
  const had = new Set((before ? d.check(before) : []).filter((i) => i.level === 'error').map(errorKey));
  const fresh = issues.find((i) => i.level === 'error' && !had.has(errorKey(i)));
  if (fresh) return `it does not validate: ${fresh.message}`;
  if (before) {
    const shape = shapeRefusal(before, after, rules);
    if (shape) return shape;
    const more = [...needs(after)].filter((n) => !needs(before).has(n));
    if (more.length) return `it adds a trait the workflow did not have (${more.join(', ')})`;
  } else if (after.settings && Object.keys(after.settings).length) return 'a new workflow drafted by ERZA carries no settings';
  let reach: string | null;
  try { reach = reachRefusal(before ? await d.manifest(before) : null, await d.manifest(after), rules); } catch { return 'what it would reach could not be listed'; }
  if (reach) return reach;
  const changed = after.nodes.filter((n) => rules.nodeId === null || n.id === rules.nodeId);
  for (const n of changed) { const why = conformanceRefusal(n, d.lang); if (why) return why; }
  return null;
}
