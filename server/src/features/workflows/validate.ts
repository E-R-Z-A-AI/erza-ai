import type { z } from 'zod';
import { WorkflowDefinitionSchema, type ValidationIssue, type WorkflowDefinition } from '../../../../contracts/workflows.ts';
import type { ExpressionLanguage } from './expression/port.ts';
import { agentRefIssues, type Refs } from './agent/refs.ts';
import { nodeSpec, type NodeSpec } from './registry.ts';
import { NO_JSONATA, templateSources, transformTemplateSources } from './engine/templates.ts';
import { lacksProject, projectNeed } from './project-need.ts';
import { mainExit } from './engine/disabled.ts';
import { connectionNeed, neededConnection } from './connection-need.ts';
import { badFilePattern } from './engine/expects.ts';
import { chatNeed } from './chat-need.ts';
import { errorKey, writesError } from './engine/error-payload.ts';
import { triggerNeed } from './triggers/trigger-need.ts';
import { RUNTIME_TYPES } from './engine/run-budget.ts';
import { plainIssue } from './issue-words.ts';
import { templatedPins } from './engine/pinned-ids.ts';
import { dispatchIssues, type DispatchConfig } from './team-checks.ts';
import { personaStepIssues } from './persona-step-checks.ts';
import { continueFromIssue } from './continue-checks.ts';

const PROJECT_TYPES = new Set(['project.files', 'kit.tasks', 'board.cards', 'board.card.create', 'board.card', 'board.ready', 'git.integrate', 'project.accept']);
const PLACEHOLDER = /^\{\{\s*profile\s*\}\}$/;
const MODEL_STEPS = new Set(['model.call', 'flow.ai_router', 'knowledge.answer']);
const pointer = (path: readonly PropertyKey[]) => `/${path.map(String).join('/')}`;
const zodIssues = (error: z.ZodError, base: readonly PropertyKey[], nodeId?: string): ValidationIssue[] => error.issues.map((i) => {
  const at = [...base, ...i.path];
  const unknown = i.code === 'unrecognized_keys' ? ` ${(i as { keys?: string[] }).keys?.map((k) => `"${k}"`).join(', ')}` : '';
  const field = [...i.path].reverse().find((k) => typeof k === 'string');
  const required = i.code === 'invalid_type' && /received undefined/.test(i.message);
  // A refine's message is already written for people, so it is kept as is.
  const custom = i.code === 'custom' ? `${field ? `"${String(field)}": ` : ''}${i.message.replace(/([^.?!])$/, '$1.')}` : null;
  const message = required && field ? `"${String(field)}" is required.` : custom ?? (i.code === 'unrecognized_keys' ? `${i.message}${unknown}` : `${field ? `"${String(field)}" ` : 'This '}${plainIssue(i)}`);
  return { level: 'error' as const, ...(nodeId ? { nodeId } : {}), pointer: pointer(i.code === 'unrecognized_keys' && (i as { keys?: string[] }).keys?.length === 1 ? [...at, (i as { keys: string[] }).keys[0]] : at), message };
});

const expressionsIn = (v: unknown, lang = 'cel'): { lang: string; src: string }[] => {
  if (!v || typeof v !== 'object') return [];
  const o = v as Record<string, unknown>;
  if (o.lang === lang && typeof o.src === 'string') return [o as { lang: string; src: string }];
  return Object.values(o).flatMap((x) => expressionsIn(x, lang));
};

export interface ValidationResult { issues: ValidationIssue[]; definition: WorkflowDefinition | null }

// Shape first, then each node's own config, then the structure; a later layer runs only on what the earlier accepted.
export function validateWorkflow(raw: unknown, lang: ExpressionLanguage, refs: Refs = {}): ValidationResult {
  const shape = WorkflowDefinitionSchema.safeParse(raw);
  if (!shape.success) return { issues: zodIssues(shape.error, []), definition: null };
  const def = shape.data;
  const issues: ValidationIssue[] = [];
  const err = (message: string, at: { nodeId?: string; edgeIndex?: number; pointer: string }, level: ValidationIssue['level'] = 'error') => issues.push({ level, ...at, message });

  const specs = new Map<string, { spec: NodeSpec<unknown>; config: unknown; ports: { in: string[]; out: string[] } }>();
  def.nodes.forEach((n, i) => {
    if (specs.has(n.id)) return err(`Two nodes are called "${n.id}".`, { nodeId: n.id, pointer: `/nodes/${i}/id` });
    const spec = nodeSpec(n.type);
    if (!spec) return err(`There is no node type "${n.type}".`, { nodeId: n.id, pointer: `/nodes/${i}/type` });
    const config = spec.config.safeParse(spec.migrate ? spec.migrate(n.config ?? {}) : (n.config ?? {}));
    if (!config.success) { issues.push(...zodIssues(config.error, ['nodes', i, 'config'], n.id)); return; }
    const ports = spec.ports(config.data);
    const off = triggerNeed(spec.type, config.data, { step: n.id, ...(refs.triggers ? { refused: (k) => refs.triggers!(k, spec.type === 'trigger.file' ? String((config.data as { projectId?: unknown }).projectId ?? '') || null : def.settings?.projectId ?? null) } : {}), formMaxFields: refs.formMaxFields, inputs: def.inputs, entryType: def.nodes.find((x) => x.id === def.entry)?.type });
    if (off) err(off, { nodeId: n.id, pointer: `/nodes/${i}/config` });
    if (spec.type === 'tool.mcp') { const service = neededConnection((config.data as { connection: string }).connection); if (service !== null) err(connectionNeed(service), { nodeId: n.id, pointer: `/nodes/${i}/config/connection` }); }
    if (spec.type === 'service.action' || spec.type === 'trigger.service') {
      const c = config.data as { connection: string; service: string; action?: string; trigger?: string };
      const need = neededConnection(c.connection);
      const at = { nodeId: n.id, pointer: `/nodes/${i}/config/connection` };
      if (need !== null || !c.connection) err(connectionNeed(need || c.service), at);
      else { const why = refs.service?.(c); if (why) err(why, at); }
    }
    if (spec.type === 'code.run') { const paths = (config.data as { readPaths?: string[] }).readPaths ?? []; const why = paths.length ? refs.readPaths?.(paths, def.settings?.projectId ?? null) : null; if (why) err(why, { nodeId: n.id, pointer: `/nodes/${i}/config/readPaths` }); }
    if (spec.type === 'model.ask_typed' && refs.decisions && !refs.decisions()) err('needs: a decisions model; none is ready, so a run of this step would fail. Set one up under Models.', { nodeId: n.id, pointer: `/nodes/${i}` }, 'warning');
    if (spec.type === 'agent.loop') for (const r of agentRefIssues(config.data as Parameters<typeof agentRefIssues>[0], refs)) err(r.message, { nodeId: n.id, pointer: `/nodes/${i}/config/${r.at}` }, r.level);
    specs.set(n.id, { spec, config: config.data, ports: { in: ports.in, out: [...ports.out, ...(typeof n.onError === 'object' ? [n.onError.route] : [])] } });
  });
  if (issues.some((i) => i.level === 'error')) return { issues, definition: null };

  const index = new Map(def.nodes.map((n, i) => [n.id, i]));
  if (!specs.has(def.entry)) err(`The entry "${def.entry}" is not a node.`, { pointer: '/entry' });
  else if (specs.get(def.entry)!.spec.category !== 'trigger') err('The entry must be a trigger node.', { nodeId: def.entry, pointer: '/entry' });

  const written = new Map<string, string>();
  for (const n of def.nodes) for (const key of specs.get(n.id)!.spec.writes(specs.get(n.id)!.config)) {
    written.set(key, n.id);
    if (!def.state[key]) err(`Writes state "${key}", which the workflow does not declare.`, { nodeId: n.id, pointer: `/nodes/${index.get(n.id)}/config` });
  }
  const errorOwners = new Map<string, string>();
  for (const n of def.nodes.filter(writesError)) {
    const key = errorKey(n.id);
    const at = { nodeId: n.id, pointer: `/nodes/${index.get(n.id)}/onError` };
    const other = errorOwners.get(key);
    if (other) err(`"${other}" and "${n.id}" would both keep their error in state "${key}"; rename one of them.`, at);
    errorOwners.set(key, n.id);
    if (def.state[key]) written.set(key, n.id);
    else err(`Declare state "${key}" to read why this step failed.`, at, 'warning');
  }

  const out = new Map<string, { to: string; port: string; edge: number }[]>();
  def.edges.forEach((e, i) => {
    const from = specs.get(e.from);
    const to = specs.get(e.to);
    if (!from) return err(`The edge starts at "${e.from}", which is not a node.`, { edgeIndex: i, pointer: `/edges/${i}/from` });
    if (!to) return err(`The edge goes to "${e.to}", which is not a node.`, { edgeIndex: i, pointer: `/edges/${i}/to` });
    if (!from.ports.out.includes(e.fromPort)) return err(`"${e.from}" has no out port "${e.fromPort}"; it has ${from.ports.out.join(', ') || 'none'}.`, { nodeId: e.from, edgeIndex: i, pointer: `/edges/${i}/fromPort` });
    if (!to.ports.in.includes(e.toPort)) return err(`"${e.to}" has no in port "${e.toPort}"; it has ${to.ports.in.join(', ') || 'none'}.`, { nodeId: e.to, edgeIndex: i, pointer: `/edges/${i}/toPort` });
    const router = from.spec.type === 'flow.router';
    if (e.when && !(router && e.fromPort !== 'default')) err('Only a router case carries a condition; routing lives on the router\'s edges.', { nodeId: e.from, edgeIndex: i, pointer: `/edges/${i}/when` });
    if (router && e.fromPort !== 'default' && !e.when) err(`The case "${e.fromPort}" needs a condition.`, { nodeId: e.from, edgeIndex: i, pointer: `/edges/${i}` });
    if (e.when) {
      const compiled = lang.compile(e.when.src);
      if (!compiled.ok) err(`The condition does not read: ${compiled.error} (at character ${compiled.at + 1}).`, { nodeId: e.from, edgeIndex: i, pointer: `/edges/${i}/when/src` });
      else for (const read of compiled.compiled.reads) {
        const [root, key] = read.split('.');
        if (root === 'state' && key && !written.has(key)) err(`The condition reads state "${key}", which no node writes.`, { nodeId: e.from, edgeIndex: i, pointer: `/edges/${i}/when/src` });
        else if (root !== 'state' && root !== 'inputs') err(`The condition reads "${root}"; a condition reads only state and inputs.`, { nodeId: e.from, edgeIndex: i, pointer: `/edges/${i}/when/src` });
      }
    }
    out.set(e.from, [...(out.get(e.from) ?? []), { to: e.to, port: e.fromPort, edge: i }]);
  });

  const sessions = def.nodes.some((n) => RUNTIME_TYPES.has(n.type));
  for (const n of def.nodes) {
    const s = specs.get(n.id)!;
    const ptr = `/nodes/${index.get(n.id)}`;
    const rounds = s.spec.type === 'flow.loop' || s.spec.type === 'flow.until' ? (s.config as { max: number }).max : 0;
    if (sessions && refs.roundsMax && rounds > refs.roundsMax) err(`A loop in a workflow with a persona step repeats at most ${refs.roundsMax} times (ACC_WORKFLOW_TEAM_ROUNDS_MAX); this one says ${rounds}.`, { nodeId: n.id, pointer: `${ptr}/config/max` });
    const own = s.spec.roots ?? [];
    for (const x of [...expressionsIn(s.config), ...templateSources(n).map((src) => ({ lang: 'cel', src }))]) {
      const compiled = lang.compile(x.src);
      if (!compiled.ok) { err(`The expression "${x.src.slice(0, 60)}" does not read: ${compiled.error} (at character ${compiled.at + 1}).`, { nodeId: n.id, pointer: `${ptr}/config` }); continue; }
      for (const read of compiled.compiled.reads) {
        const [root, key] = read.split('.');
        if (root === 'state' && key && !written.has(key)) err(`The expression reads state "${key}", which no node writes.`, { nodeId: n.id, pointer: `${ptr}/config` });
        else if (root !== 'state' && root !== 'inputs' && !own.includes(root)) err(`The expression reads "${root}"; an expression reads only state and inputs.`, { nodeId: n.id, pointer: `${ptr}/config` });
      }
    }
    const transforms = [...expressionsIn(s.config, 'jsonata').map((x) => ({ src: x.src, template: false })), ...transformTemplateSources(n).map((src) => ({ src, template: true }))];
    for (const x of transforms) {
      if (!lang.transform) { err(NO_JSONATA, { nodeId: n.id, pointer: `${ptr}/config` }); break; }
      const compiled = lang.transform.compile(x.src);
      if (!compiled.ok) { err(`The transform "${x.src.slice(0, 60)}" does not read: ${compiled.error} (at character ${compiled.at + 1}).`, { nodeId: n.id, pointer: `${ptr}/config` }); continue; }
      if (x.template) for (const read of compiled.compiled.reads) { const key = read.split('.')[1]; if (read.startsWith('state.') && !written.has(key)) err(`The template reads state "${key}", which no node writes.`, { nodeId: n.id, pointer: `${ptr}/config` }); }
    }
    const modelId = MODEL_STEPS.has(s.spec.type) ? (s.config as { profileId?: string }).profileId : undefined;
    const unusable = modelId && !PLACEHOLDER.test(modelId.trim()) ? refs.model?.(modelId) : null;
    if (unusable) err(unusable.message, { nodeId: n.id, pointer: `${ptr}/config/profileId` }, unusable.level);
    ((s.config as { fallbackProfileIds?: string[] }).fallbackProfileIds ?? []).forEach((id, j) => { const why = refs.model?.(id); if (why) err(why.message, { nodeId: n.id, pointer: `${ptr}/config/fallbackProfileIds/${j}` }, why.level); });
    if (PLACEHOLDER.test(String((s.config as { profileId?: unknown }).profileId ?? '').trim())) err('needs: a model for this step; it still holds the template placeholder {{profile}}, so a run would fail.', { nodeId: n.id, pointer: `${ptr}/config/profileId` });
    for (const at of templatedPins(n)) err('This id is written as a template, so the persona, model or connection it names could change after you approved the workflow. Write the id itself.', { nodeId: n.id, pointer: `${ptr}/config${at}` });
    const need = lacksProject(def) ? projectNeed(s.spec.type, s.config) : null;
    if (need) err(`${need} Its runs start with no project: set "Runs in project" in the workflow settings.`, { nodeId: n.id, pointer: ptr }, 'warning');
    const talk = chatNeed(s.spec.type, s.config, specs.get(def.entry)?.spec.type);
    if (talk) err(talk, { nodeId: n.id, pointer: ptr });
    if ((s.spec.type === 'flow.router' || s.spec.type === 'flow.ai_router') && !(out.get(n.id) ?? []).some((e) => e.port === 'default')) err('A router needs a default edge, taken when no case holds.', { nodeId: n.id, pointer: ptr });
    if (RUNTIME_TYPES.has(s.spec.type) && (s.config as { cases?: unknown[] }).cases && !(out.get(n.id) ?? []).some((e) => e.port === 'default')) err('A persona step with exits needs a default edge, taken when the persona names none of them.', { nodeId: n.id, pointer: ptr });
    if (s.spec.type === 'flow.router') for (const c of (s.config as { cases: string[] }).cases) if (!(out.get(n.id) ?? []).some((e) => e.port === c)) err(`The case "${c}" has no edge leaving it.`, { nodeId: n.id, pointer: ptr });
    if (typeof n.onError === 'object' && !(out.get(n.id) ?? []).some((e) => e.port === (n.onError as { route: string }).route)) err(`On error it goes to "${n.onError.route}", but no edge leaves that port.`, { nodeId: n.id, pointer: `${ptr}/onError` });
    for (const f of n.expects?.files ?? []) { const bad = badFilePattern(f); if (bad) err(`Expects file "${f}", which ${bad}`, { nodeId: n.id, pointer: `${ptr}/expects/files` }); }
    for (const key of n.expects?.state ?? []) if (!def.state[key]) err(`Expects state "${key}", which the workflow does not declare.`, { nodeId: n.id, pointer: `${ptr}/expects/state` });
    const asks = RUNTIME_TYPES.has(s.spec.type) ? (s.config as { asks?: string[] }).asks ?? [] : [];
    if (asks.length && def.nodes.find((x) => x.id === def.entry)?.type !== 'trigger.manual') err('This step asks other personas, which happens only in a run you start by hand; a run from this trigger stops here.', { nodeId: n.id, pointer: `${ptr}/config/asks` }, 'warning');
    if (s.spec.type === 'agent.persona' || s.spec.type === 'agent.dispatch') for (const r of personaStepIssues(s.config as { personaId: string; asks?: string[]; members?: unknown[] }, refs)) err(r.message, { nodeId: n.id, pointer: `${ptr}/config/${r.at}` }, r.level);
    const unfit = s.spec.type === 'agent.persona' ? continueFromIssue(def, n.id) : null;
    if (unfit) err(unfit, { nodeId: n.id, pointer: `${ptr}/config/continueFrom` });
    asks.forEach((id, j) => { const why = refs.advisor?.(id); if (why) err(why, { nodeId: n.id, pointer: `${ptr}/config/asks/${j}` }); });
    if (s.spec.type === 'agent.dispatch') for (const r of dispatchIssues(s.config as DispatchConfig, refs, def.nodes.find((x) => x.id === def.entry)?.type === 'trigger.manual')) err(r.message, { nodeId: n.id, pointer: `${ptr}/config/${r.at}` }, r.level);
    for (const key of (s.config as { receives?: string[] }).receives ?? []) if (!def.state[key]) err(`Receives state "${key}", which the workflow does not declare.`, { nodeId: n.id, pointer: `${ptr}/config/receives` });
    if (n.doneWhen && !n.type.startsWith('agent.')) err('A "done when" line is for agent steps only.', { nodeId: n.id, pointer: `${ptr}/doneWhen` });
    if (n.onError === 'continue' &&!s.ports.out.includes('next')) err('On error "continue" needs a next port to go on through; route the error instead.', { nodeId: n.id, pointer: `${ptr}/onError` });
    if (n.disabled) {
      if (s.spec.category === 'trigger' || n.id === def.entry) err('The start step cannot be switched off; the workflow would have nothing to begin with.', { nodeId: n.id, pointer: `${ptr}/disabled` });
      else if (s.ports.out.length > 1) err(`This step is off and has ${s.ports.out.length} exits; only the first, "${mainExit(n)}", is followed.`, { nodeId: n.id, pointer: `${ptr}/disabled` }, 'warning');
    }
    if (s.spec.type === 'flow.join' && def.edges.filter((e) => e.to === n.id).length < 2) err('A join with one incoming branch waits for nothing.', { nodeId: n.id, pointer: ptr }, 'warning');
  }

  const reached = new Set<string>();
  const walk = (from: string) => { for (const todo = [from]; todo.length;) { const id = todo.pop()!; if (reached.has(id)) continue; reached.add(id); for (const e of out.get(id) ?? []) todo.push(e.to); } };
  if (specs.has(def.entry)) walk(def.entry);
  for (const n of def.nodes) if (!reached.has(n.id)) err('No path from the entry reaches this node.', { nodeId: n.id, pointer: `/nodes/${index.get(n.id)}` });

  const ends = new Set(def.nodes.filter((n) => specs.get(n.id)!.spec.type === 'flow.end').map((n) => n.id));
  const finishes = new Set(ends);
  for (let grew = true; grew;) {
    grew = false;
    for (const n of def.nodes) if (!finishes.has(n.id) && (out.get(n.id) ?? []).some((e) => finishes.has(e.to))) { finishes.add(n.id); grew = true; }
  }
  if (!ends.size) err('Add an End step; nothing in this flow finishes it.', { pointer: '/nodes' });
  else for (const n of def.nodes) if (reached.has(n.id) && !finishes.has(n.id)) err('No path from this node reaches an end.', { nodeId: n.id, pointer: `/nodes/${index.get(n.id)}` });

  // A cycle is allowed only through a loop node: with loop nodes taken out, what is left must have no cycle.
  const state = new Map<string, 'open' | 'done'>();
  const inCycle = new Set<string>();
  const cycleFrom = (root: string) => {
    const trail: string[] = [];
    const cursor: number[] = [];
    const enter = (id: string) => {
      if (specs.get(id)!.spec.loop || state.get(id) === 'done') return;
      if (state.get(id) === 'open') { for (const x of trail.slice(trail.indexOf(id))) inCycle.add(x); return; }
      state.set(id, 'open');
      trail.push(id);
      cursor.push(0);
    };
    enter(root);
    while (trail.length) {
      const id = trail[trail.length - 1];
      const edges = out.get(id) ?? [];
      const i = cursor[cursor.length - 1]++;
      if (i >= edges.length) { state.set(id, 'done'); trail.pop(); cursor.pop(); continue; }
      if (specs.has(edges[i].to)) enter(edges[i].to);
    }
  };
  for (const n of def.nodes) cycleFrom(n.id);
  for (const id of inCycle) err('This node is on a cycle that does not pass through a loop node.', { nodeId: id, pointer: `/nodes/${index.get(id)}` });

  const entryType = def.nodes.find((x) => x.id === def.entry)?.type;
  if (def.settings?.chatStart && (!def.settings.projectId || entryType !== 'trigger.manual')) err('A workflow started from the project chat needs "Runs in project" set and a manual start as its first step.', { pointer: '/settings/chatStart' });
  if (!def.settings?.singleRun && def.nodes.some((n) => n.type === 'flow.map') && def.nodes.some((n) => PROJECT_TYPES.has(n.type))) err('This loop works over a project; set "One run at a time" so two runs never work on the same items.', { pointer: '/settings/singleRun' }, 'warning');
  if (!def.settings?.singleRun && def.nodes.some((n) => n.type === 'trigger.file')) err('A file change starts this workflow by itself; set "One run at a time" so its own run never starts it again.', { pointer: '/settings/singleRun' });
  const merges = def.nodes.some((n) => n.type === 'git.integrate' && (n.config as { mode?: string } | null)?.mode === 'merge');
  for (const [i, n] of def.nodes.entries()) if (n.type === 'board.ready' && (n.config as { dependsOn?: string } | null)?.dependsOn === 'integrated' && !merges) err('Waiting cards join when their blocker is merged into the run\'s branch, so this workflow needs a git.integrate step in merge mode.', { nodeId: n.id, pointer: `/nodes/${i}/config/dependsOn` });
  for (const [i, n] of def.nodes.entries()) {
    const refill = n.type === 'flow.map' ? (n.config as { refill?: { config?: { dependsOn?: string } } } | null)?.refill : undefined;
    if (!refill) continue;
    if (refs.mapRolling !== true) err('Refill is switched off on this computer (ACC_WORKFLOW_MAP_ROLLING), so this loop runs only the items it starts with.', { nodeId: n.id, pointer: `/nodes/${i}/config/refill` }, 'warning');
    if (refill.config?.dependsOn === 'integrated' && !merges) err("Waiting cards join when their blocker is merged into the run's branch, so this workflow needs a git.integrate step in merge mode.", { nodeId: n.id, pointer: `/nodes/${i}/config/refill/config/dependsOn` });
  }
  const waitMax = refs.approvalWaitMaxMs === undefined ? null : Math.floor(refs.approvalWaitMaxMs / 60_000);
  if (waitMax !== null && (def.settings?.approvalWaitMinutes ?? 0) > waitMax) err(`A request waits at most ${waitMax} minutes (ACC_WORKFLOW_APPROVAL_WAIT_MAX_MS).`, { pointer: '/settings/approvalWaitMinutes' });
  for (const key of Object.keys(def.state)) if (!written.has(key)) err(`State "${key}" is declared but no node writes it.`, { pointer: `/state/${key}` }, 'warning');
  return { issues, definition: def };
}
