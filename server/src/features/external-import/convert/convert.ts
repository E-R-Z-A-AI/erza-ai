import type { NodeReport } from '../../../../../contracts/external-import.ts';
import { WorkflowNodeSchema, type CanvasLayout, type CanvasNote, type JsonSchema, type WorkflowDefinition, type WorkflowNode } from '../../../../../contracts/workflows.ts';
import { reviewPlaceholder } from '../../workflows/index.ts';
import type { Compile } from '../expression/translate.ts';
import { credentialLine, credentialOf } from '../mapping/credentials.ts';
import { isStickyNote, isSubStepType, mappingOf, sourceTypeOf } from '../mapping/table.ts';
import { NotMapped, type NodeMapping, type Translation } from '../mapping/types.ts';
import { graphOf, type AiConnection } from '../source/graph.ts';
import type { Dropped } from '../source/scan.ts';
import { ImportRefusal, type ExternalNode, type ExternalWorkflow } from '../source/schema.ts';
import { contextFor } from './context.ts';
import { DataMap } from './data.ts';
import { stateKeyOf, stepIds } from './keys.ts';
import { reportOf, type Report } from './report.ts';
import { assemble, type Built } from './structure.ts';

export interface ConvertDeps {
  compile: Compile;
  has(type: string): boolean;
  // Why a converted config does not fit its ERZA type, or null when it does.
  check(type: string, config: unknown): string | null;
  ports(type: string, config: unknown): { in: string[]; out: string[] };
  writes(type: string, config: unknown): string[];
  isTrigger(type: string): boolean;
  actions(service: string): readonly string[] | null;
  // True once the time for one conversion is up.
  late(): boolean;
  limits: { exprChars: number; exprDepth: number; codeLevel: number; reportNotes: number; notes: number; noteChars: number };
}

export interface Converted { definition: WorkflowDefinition; layout: CanvasLayout; report: Report }

const NOTE_SIZE = { w: 240, h: 160 };
// The other tool's retry settings when a step turns retry on without saying more.
const SOURCE_RETRY = { tries: 3, waitMs: 1_000 };
const STEP_GAP = 220;
const placeholderNode = (id: string, key: string, index: number): WorkflowNode => ({ id, type: 'data.set', config: { sets: [{ key, value: { lang: 'cel', src: reviewPlaceholder(index) } }] } });

function common(n: ExternalNode, node: WorkflowNode, out: string[], trigger: boolean, change: (note: string) => void): WorkflowNode {
  const extra: Partial<WorkflowNode> = {};
  if (n.disabled && !trigger) extra.disabled = true;
  if (n.retryOnFail) {
    const retry = WorkflowNodeSchema.shape.retry.safeParse({ max: Math.round(n.maxTries ?? SOURCE_RETRY.tries), backoffMs: Math.round(n.waitBetweenTries ?? SOURCE_RETRY.waitMs), onlyIdempotent: true });
    if (retry.success && retry.data) extra.retry = retry.data;
    else change('its retry settings are outside what ERZA allows, so it does not retry');
  }
  if (n.onError === 'continueRegularOutput' && out.includes('next')) extra.onError = 'continue';
  else if (n.onError === 'continueErrorOutput') change('its error branch has no counterpart; on an error the run stops here');
  return { ...node, ...extra };
}

// One external workflow to one ERZA draft and its report: pure, so the same file always gives the same draft.
export function convertExternal(source: ExternalWorkflow, dropped: readonly Dropped[], name: string, d: ConvertDeps): Converted {
  const g = graphOf(source);
  const all = source.nodes.map((n, i) => ({ n, i, type: sourceTypeOf(n.type) }));
  const stickies = all.filter((x) => isStickyNote(x.type));
  const isSub = (x: { n: ExternalNode; type: string }) => g.subSteps.has(x.n.name) || isSubStepType(x.type);
  const subs = all.filter((x) => !isStickyNote(x.type) && isSub(x));
  const steps = all.filter((x) => !isStickyNote(x.type) && !isSub(x));
  const ids = stepIds(steps.map((x) => x.n.name));
  const mappings = new Map<string, NodeMapping | undefined>(steps.map((x) => [x.n.name, mappingOf(x.type)]));
  const data = new DataMap({ main: g.main, mapping: (s) => mappings.get(s), key: (s) => (ids.has(s) ? stateKeyOf(ids.get(s)!) : undefined) });
  const answering = steps.filter((x) => mappings.get(x.n.name)?.erza === 'agent.loop' || mappings.get(x.n.name)?.erza === 'model.call').at(-1);
  const paths = new Map(steps.flatMap((x) => { const p = DataMap.codePath(data.of(x.n.name)); return p ? [[x.n.name, p] as const] : []; }));
  const byName = new Map(source.nodes.map((n) => [n.name, n]));
  const sub = (parent: string, kind: AiConnection) => (g.sub.get(parent)?.get(kind) ?? []).map((s) => byName.get(s)!).filter(Boolean);
  const ctxDeps = { data, steps: new Set(steps.map((x) => x.n.name)), sub, compile: d.compile, has: d.has, actions: d.actions, limits: d.limits, paths, answerKey: answering ? stateKeyOf(ids.get(answering.n.name)!) : null };

  const reports: NodeReport[] = [];
  const built: Built[] = [];
  const stepLines: string[] = [];
  const slots = new Map<string, string>();
  let inputs: JsonSchema | undefined;
  for (const { n, i, type } of steps) {
    if (d.late()) throw new ImportRefusal('too-slow', 'Converting this file took too long (ACC_EXTERNAL_IMPORT_MS).');
    const id = ids.get(n.name)!;
    const key = stateKeyOf(id);
    const m = mappings.get(n.name);
    const { cx, notes, marked } = contextFor(n.name, i, id, key, ctxDeps);
    const report: NodeReport = { sourceName: n.name, sourceType: type, nodeId: id, erzaType: null, outcome: 'converted', notes };
    let changed = false;
    const change = (note: string) => { notes.push(note); changed = true; };
    for (const at of dropped.filter((x) => x.node === n.name)) change(`a value that looked like a secret was dropped from ${at.at}`);
    for (const t of Object.keys(n.credentials ?? {})) { stepLines.push(credentialLine(credentialOf(t, id), n.name)); notes.push(`its ${t} login is not imported`); }
    for (const t of g.unknown.get(n.name) ?? []) change(`its ${t} links were dropped: this import does not know them`);
    let tr: Translation | null = null;
    const missing = m?.requires.find((r) => !d.has(r));
    let why: string | null = !m ? `ERZA has no step for ${type}` : m.erza === null ? m.limits[0] ?? 'it is not converted' : missing ? `it needs the ${missing} step, which this ERZA does not have yet` : null;
    if (!why && m?.translate) {
      try { tr = m.translate(n, cx); } catch (e) {
        if (e instanceof ImportRefusal) throw e;
        why = e instanceof NotMapped ? e.message : 'its settings could not be read';
      }
      const problem = tr?.node ? d.check(tr.node.type, tr.node.config) : null;
      if (problem) { why = `its converted settings do not fit ${tr!.node!.type}: ${problem}`; tr = null; }
    }
    let node: WorkflowNode | null;
    let ports = {};
    if (why || !tr) {
      node = placeholderNode(id, key, i);
      report.outcome = 'placeholder';
      notes.unshift(why ?? 'it is not converted');
      stepLines.push(`Replace "${n.name}" (marked todo.n${i}): ${why ?? 'it is not converted'}.`);
    } else {
      const trigger = tr.node ? d.isTrigger(tr.node.type) : false;
      node = tr.node ? common(n, { id, ...tr.node }, d.ports(tr.node.type, tr.node.config).out, trigger, change) : null;
      report.erzaType = tr.node?.type ?? null;
      ports = tr.ports ?? {};
      notes.push(...(tr.notes ?? []));
      if (!tr.node) notes.push('it only passed items on, so it became no step and its links were joined');
      if (node && !trigger && !m!.lists && data.afterList(n.name)) change('the step before it leaves a list; the other tool ran this step once per item, ERZA runs it once on the whole list');
      if (tr.changed || marked() || changed) report.outcome = 'changed';
      stepLines.push(...(tr.checklist ?? []));
      for (const s of tr.uses ?? []) slots.set(s, n.name);
      if (tr.inputs) inputs = tr.inputs;
    }
    reports.push(report);
    built.push({ id, name: n.name, node, ports, position: n.position ?? null });
  }

  const s = assemble(built, g.main, { ports: d.ports, isTrigger: d.isTrigger });
  for (const r of reports) if (r.nodeId) r.notes.push(...(s.notes.get(r.nodeId) ?? []));
  for (const r of reports) if (r.notes.some((x) => x.startsWith('ERZA starts a workflow from one trigger'))) stepLines.push(`"${r.sourceName}" is a second trigger; nothing starts the run from it.`);
  let dropCount = 0;
  for (const { n, type } of subs) {
    const parent = slots.get(n.name);
    if (!parent) dropCount++;
    else for (const t of Object.keys(n.credentials ?? {})) stepLines.push(credentialLine(credentialOf(t, ids.get(parent)!), parent));
    reports.push({ sourceName: n.name, sourceType: type, nodeId: parent ? ids.get(parent)! : null, erzaType: parent ? built.find((b) => b.name === parent)?.node?.type ?? null : null, outcome: parent ? 'converted' : 'changed', notes: [parent ? `taken into "${parent}"` : 'dropped: it fed a step that has no place for it'] });
  }
  const notes: CanvasNote[] = stickies.slice(0, d.limits.notes).map(({ n }, k) => ({
    id: `n${k + 1}`, x: n.position?.[0] ?? 0, y: n.position?.[1] ?? 0,
    w: Number(n.parameters.width) > 0 ? Number(n.parameters.width) : NOTE_SIZE.w, h: Number(n.parameters.height) > 0 ? Number(n.parameters.height) : NOTE_SIZE.h,
    text: String(n.parameters.content ?? '').slice(0, d.limits.noteChars), color: 'yellow',
  }));
  for (const { n, type } of stickies) reports.push({ sourceName: n.name, sourceType: type, nodeId: null, erzaType: 'canvas note', outcome: 'converted', notes: [] });

  const state: WorkflowDefinition['state'] = {};
  for (const node of s.nodes) for (const k of d.writes(node.type, node.config)) state[k] = { schema: {}, reducer: 'last' };
  const definition: WorkflowDefinition = { schemaVersion: 1, inputs: inputs ?? { type: 'object', properties: {} }, outputs: { type: 'object', properties: {} }, state, entry: s.entry, nodes: s.nodes, edges: s.edges };
  const placed = built.filter((b) => b.node && b.position);
  const xs = placed.map((b) => b.position![0]);
  const layoutNodes: CanvasLayout['nodes'] = Object.fromEntries(placed.map((b) => [b.id, { x: b.position![0], y: b.position![1] }]));
  if (s.added.start) layoutNodes[s.added.start] = { x: (xs.length ? Math.min(...xs) : 0) - STEP_GAP, y: 0 };
  if (s.added.end) layoutNodes[s.added.end] = { x: (xs.length ? Math.max(...xs) : 0) + STEP_GAP, y: 0 };
  if (s.added.start) stepLines.unshift('The file had no trigger this import converts, so the draft starts by hand; add the trigger you need.');
  const report = reportOf(name, reports, dropCount, { notes: stickies.map((x) => String(x.n.parameters.content ?? '')), secrets: [...dropped], steps: stepLines }, d.limits.reportNotes);
  return { definition, layout: { nodes: layoutNodes, ...(notes.length ? { notes } : {}) }, report };
}
