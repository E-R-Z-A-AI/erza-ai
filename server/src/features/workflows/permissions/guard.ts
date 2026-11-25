import type { ManifestView, NodeReach } from '../../../../../contracts/permissions.ts';
import type { Audit } from '../../../shared/audit.ts';
import { hostEntry } from '../../../shared/net-guard/index.ts';
import type { Policy } from '../../access/index.ts';
import type { GateRequest } from '../engine/port.ts';
import { ANY_HOST } from './scan.ts';
import type { TaintStore } from './taint.ts';

export type RefusalCode = 'unapproved' | 'not-in-manifest' | 'trait-missing' | 'indeterminate';
export type StepRef = { runId: string; nodeId: string };
export type StepCheck = (req: GateRequest, node: NodeReach, view: ManifestView) => Promise<string | null>;

export interface GuardDeps {
  runOf(runId: string): Promise<{ workflowId: string; versionId: string; parentRunId?: string | null } | null>;
  view(workflowId: string, versionId: string): Promise<ManifestView>;
  audit?: Audit;
  timeoutMs: number;
  extraChecks?: readonly StepCheck[];
  privateHosts?: readonly string[];
  projectHosts?: (projectId: string) => readonly string[];
  taint?: TaintStore;
  depth?: number;
}

const KIND_NEED: Partial<Record<GateRequest['kind'], string>> = { model: 'model', agent: 'model', runtime: 'model', card: 'erza-store', code: 'code', tool: 'network', http: 'network', browser: 'network', service: 'network', notify: 'outbound', workflow: 'erza-store', knowledge: 'erza-store', project: 'erza-store' };
const NEED_WORDS: Record<string, string> = { outbound: 'a notification address', 'erza-store': 'what ERZA stores', network: 'the network', model: 'a model', code: 'code' };
const AGENT_TOOL_KINDS: readonly GateRequest['kind'][] = ['tool', 'http', 'code', 'workflow'];
const AGENT_OUTBOUND: readonly GateRequest['kind'][] = ['tool', 'http', 'service', 'workflow'];
const AGENT_UNTRUSTED: readonly GateRequest['kind'][] = ['tool', 'http', 'service'];
const under = (host: string, rule: string) => host === rule || host.endsWith(`.${rule}`);

class Refusal extends Error {
  readonly code: RefusalCode;
  constructor(code: RefusalCode, message: string) { super(message); this.code = code; }
}

export class ManifestGuard {
  private readonly d: GuardDeps;
  private readonly approved = new Map<string, ManifestView>();
  constructor(deps: GuardDeps) { this.d = deps; }

  private async viewOf(runId: string): Promise<ManifestView> {
    const run = await this.d.runOf(runId);
    if (!run) throw new Refusal('indeterminate', 'The run this step belongs to could not be found, so the step was not started.');
    const kept = this.approved.get(run.versionId);
    if (kept) return kept;
    const view = await this.d.view(run.workflowId, run.versionId);
    if (!view.approval) throw new Refusal('unapproved', 'This version of the workflow was never approved for what it reaches, so none of its steps run. Open the workflow and approve it first.');
    this.approved.set(run.versionId, view);
    return view;
  }

  private async nodeOf(ref: StepRef): Promise<{ node: NodeReach; view: ManifestView }> {
    const view = await this.viewOf(ref.runId);
    const node = view.manifest.nodes[ref.nodeId];
    if (!node) throw new Refusal('not-in-manifest', `The step "${ref.nodeId}" is not part of what was approved for this version.`);
    return { node, view };
  }

  private async check(req: GateRequest): Promise<void> {
    const { node, view } = await this.nodeOf(req);
    const need = KIND_NEED[req.kind];
    if (need && !node.needs.includes(need) && !(need === 'code' && node.code)) throw new Refusal('trait-missing', `The step "${req.nodeId}" was not approved to use ${NEED_WORDS[need] ?? need}.`);
    if ((req.kind === 'model' || req.kind === 'agent') && req.profileId && !node.profiles.includes(req.profileId)) throw new Refusal('not-in-manifest', `The model profile ${req.profileId} is not among those approved for the step "${req.nodeId}".`);
    if (req.toolKey !== undefined && AGENT_TOOL_KINDS.includes(req.kind) && !node.tools.includes(req.toolKey)) throw new Refusal('not-in-manifest', `The tool ${req.toolKey} is not among those approved for the step "${req.nodeId}"; it may have been added to a tool kit after you published.`);
    for (const extra of this.d.extraChecks ?? []) { const why = await extra(req, node, view); if (why) throw new Refusal('not-in-manifest', why); }
  }

  private refuse(code: RefusalCode, ref: StepRef, kind: string): void {
    this.d.audit?.({ actor: 'app', area: 'workflows', action: 'step refused by manifest', detail: `${ref.runId}: ${ref.nodeId} ${code} ${kind}`, outcome: 'refused' });
  }

  async step(req: GateRequest): Promise<string | null> {
    if (!req.runId) return null;
    let timer: NodeJS.Timeout | undefined;
    try {
      const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Refusal('indeterminate', 'Checking this step against what was approved took too long, so it was not started.')), this.d.timeoutMs); });
      await Promise.race([this.check(req), late]);
      return null;
    } catch (e) {
      const refusal = e instanceof Refusal ? e : new Refusal('indeterminate', 'Whether this step is within what was approved could not be established, so it was not started.');
      this.refuse(refusal.code, req, req.kind);
      return refusal.message;
    } finally { clearTimeout(timer); }
  }

  private async tainted(runId: string): Promise<boolean> {
    let id: string | null = runId;
    for (let level = 0; id && level <= (this.d.depth ?? 0); level++) {
      if (await this.d.taint?.has(id)) return true;
      id = (await this.d.runOf(id))?.parentRunId ?? null;
    }
    return false;
  }

  // The three-way rule: a run that has read text from outside, with private data in reach, asks a person before anything that can send data out. Anything it cannot establish asks too.
  async threeWay(req: GateRequest): Promise<string | null> {
    const what = req.toolKey !== undefined ? `the agent's tool ${req.toolKey}` : `the step "${req.nodeId}"`;
    try {
      const { node, view } = await this.nodeOf(req);
      if (view.approval?.threeWayOff || !view.manifest.privateData) return null;
      const outbound = req.toolKey !== undefined ? AGENT_OUTBOUND.includes(req.kind) : node.outbound;
      if (!outbound || !(await this.tainted(req.runId))) return null;
      this.d.audit?.({ actor: 'app', area: 'workflows', action: 'three-way approval requested', detail: `${req.runId}: ${req.nodeId}`, outcome: 'ran' });
      return `Run ${what}? It can send data out, and this run has read text from outside (a webhook body, a web page or a connector result) that could be trying to steer it. Approve only if you expect this to happen.`;
    } catch {
      return `Run ${what}? Whether it may send data out after reading text from outside could not be checked. Approve only if you expect this to happen.`;
    }
  }

  // A step that waits for a person must have been approved to involve one.
  async parkRefusal(ref: StepRef): Promise<string | null> {
    try {
      if ((await this.nodeOf(ref)).node.needs.includes('person')) return null;
      this.refuse('trait-missing', ref, 'person');
      return `The step "${ref.nodeId}" was not approved to ask a person, so it cannot wait for one.`;
    } catch (e) {
      this.refuse(e instanceof Refusal ? e.code : 'indeterminate', ref, 'person');
      return e instanceof Refusal ? e.message : 'Whether this step may ask a person could not be established, so it was stopped.';
    }
  }

  // After a step with untrusted output finished, or before an agent calls a tool that reads from outside. A failed write fails the step.
  async taint(ref: StepRef, tool?: GateRequest['kind']): Promise<void> {
    if (!this.d.taint) return;
    if (tool !== undefined) { if (!AGENT_UNTRUSTED.includes(tool)) return; } else if (!(await this.nodeOf(ref)).node.untrusted) return;
    if (await this.d.taint.mark(ref.runId, ref.nodeId, tool ?? 'step')) this.d.audit?.({ actor: 'app', area: 'workflows', action: 'taint marked', detail: `${ref.runId}: ${ref.nodeId} ${tool ?? 'step'}`, outcome: 'ran' });
  }

  // The policy a call runs under: its own egress rules narrowed to the hosts this step was approved for.
  async policy(ref: StepRef & { projectId?: string | null }, base: Policy): Promise<Policy> {
    let hosts: string[] = [];
    try {
      const { node } = await this.nodeOf(ref);
      if (node.needs.includes('network') || node.code) hosts = node.hosts;
    } catch { hosts = []; }
    // The project's list alone opens a private host, and only to a step whose manifest names it; any other known private host stays denied.
    const own = (this.d.projectHosts?.(ref.projectId ?? '') ?? []).map((e) => hostEntry(e).host);
    const deny = [...base.egressHosts.deny, ...[...new Set([...(this.d.privateHosts ?? []), ...own])].filter((h) => !hosts.includes(h) || !own.includes(h))];
    if (hosts.includes(ANY_HOST)) return { ...base, egressHosts: { allow: base.egressHosts.allow, deny } };
    const allow = base.egressHosts.allow;
    const kept = allow === null ? hosts : [...hosts.filter((h) => allow.some((r) => under(h, r.toLowerCase()))), ...allow.filter((r) => hosts.some((h) => under(r.toLowerCase(), h)))];
    return { ...base, egressHosts: { allow: [...new Set(kept)], deny } };
  }

  async secret(name: string, ref: StepRef): Promise<void> {
    let allowed = false;
    try { allowed = (await this.nodeOf(ref)).node.secrets.includes(name); } catch { allowed = false; }
    if (allowed) return;
    this.refuse('not-in-manifest', ref, 'secret');
    throw new Error(`The secret ${name} is not among those approved for the step "${ref.nodeId}".`);
  }

  async codeRefusal(ref: StepRef, grants: { egressHosts?: string[]; readPaths?: string[]; secrets?: string[] }): Promise<string | null> {
    try {
      const { node } = await this.nodeOf(ref);
      const outside = (asked: string[] | undefined, have: string[]) => (asked ?? []).find((x) => !have.includes(x));
      const hit = outside(grants.egressHosts, node.hosts) ?? outside(grants.readPaths, node.paths) ?? outside(grants.secrets, node.secrets);
      if (hit === undefined) return null;
      this.refuse('not-in-manifest', ref, 'code');
      return `The code step asks for ${hit}, which was not approved when this version was published.`;
    } catch (e) {
      this.refuse(e instanceof Refusal ? e.code : 'indeterminate', ref, 'code');
      return e instanceof Refusal ? e.message : 'Whether this code step is within what was approved could not be established, so it was not started.';
    }
  }
}
