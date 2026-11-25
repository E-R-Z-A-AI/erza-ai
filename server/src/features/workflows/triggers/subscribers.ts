import { localOwner, PERSONAL_SCOPE, type Scope } from '../../access/index.ts';
import type { RunService } from '../engine/service.ts';
import type { WorkflowStore } from '../store.ts';

// projectId: the project the live version names, or null for any.
// chatStart: a manual-start workflow the project chat may start; takesMessage: it declares a message input.
export interface Subscriber { workflowId: string; config: Record<string, unknown>; projectId: string | null; chatStart?: true; takesMessage?: true }
export const inScope = (s: Subscriber, projectId?: string | null): boolean => !projectId || !s.projectId || s.projectId === projectId;
export interface SubscriberDeps { workflows: Pick<WorkflowStore, 'list' | 'version'> & { revision?: number }; service: Pick<RunService, 'start'>; warn: (line: string) => void }

// Published workflows whose entry is a given trigger step, and the one place a trigger event starts them: one event, one run, by idempotency key.
export class Subscribers {
  private readonly d: SubscriberDeps;
  private readonly entries = new Map<string, { type: string; config: Record<string, unknown>; projectId: string | null; chatStart?: true; takesMessage?: true } | null>();

  private readonly held = new Map<string, { revision: number; found: Subscriber[] }>();

  constructor(deps: SubscriberDeps) { this.d = deps; }

  // Kept until the workflow store says a publish, a switch or a removal happened, so a timer asking every few seconds costs no query.
  async of(type: string): Promise<Subscriber[]> {
    const revision = this.d.workflows.revision;
    const hit = revision === undefined ? undefined : this.held.get(type);
    if (hit && hit.revision === revision) return hit.found;
    const found: Subscriber[] = [];
    for (const w of await this.d.workflows.list()) {
      if (!w.publishedVersionId || w.active === false) continue;
      let entry = this.entries.get(w.publishedVersionId);
      if (entry === undefined) {
        const def = (await this.d.workflows.version(w.id, w.publishedVersionId)).definition;
        const node = def.nodes.find((n) => n.id === def.entry);
        const takesMessage = Boolean((def.inputs as { properties?: Record<string, unknown> }).properties?.message);
        entry = node ? { type: node.type, config: (node.config ?? {}) as Record<string, unknown>, projectId: def.settings?.projectId ?? null, ...(def.settings?.chatStart ? { chatStart: true as const } : {}), ...(takesMessage ? { takesMessage: true as const } : {}) } : null;
        this.entries.set(w.publishedVersionId, entry);
      }
      if (entry?.type === type) found.push({ workflowId: w.id, config: entry.config, projectId: entry.projectId, ...(entry.chatStart ? { chatStart: true as const } : {}), ...(entry.takesMessage ? { takesMessage: true as const } : {}) });
    }
    if (revision !== undefined) this.held.set(type, { revision, found });
    return found;
  }

  async start(workflowId: string, input: Record<string, unknown>, trigger: string, key: string, scope: Scope = PERSONAL_SCOPE, runAs?: string, projectId?: string | null): Promise<string | null> {
    try {
      const actor = runAs ? { id: runAs, kind: 'person' as const, instance: 'local' as const } : localOwner();
      return await this.d.service.start({ workflowId, input, scope, actor, trigger: { kind: 'event', id: trigger }, idempotencyKey: key, ...(projectId ? { projectId } : {}) });
    } catch (e) {
      this.d.warn(`The trigger ${trigger} could not start workflow ${workflowId}: ${e instanceof Error ? e.message : String(e)}`);
      return null;
    }
  }
}
