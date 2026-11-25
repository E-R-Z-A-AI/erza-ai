import type { AgentChoice, AgentGroup, AgentState, ProviderDescriptor, WorkRequest } from '../../contracts/api.ts';
import { loadCatalog } from '../../server/src/features/models/catalog.ts';
import { createWorkRouter, RoutingPolicyStore, TaskLog, type RouterDeps, type WorkRouter } from '../../server/src/features/routing/index.ts';
import { loadConfig, type Config } from '../../server/src/shared/config.ts';
import { tempDir } from './fixture.ts';

export const READY: AgentState = { kind: 'ready', detail: 'ok', until: null };

export function choice(id: string, runtime: string, model: string | null, over: { group?: AgentGroup; state?: AgentState; local?: boolean } = {}): AgentChoice {
  const group = over.group ?? 'subscription';
  return { profile: { id, label: id, runtime: runtime as never, model, local: over.local ?? group === 'local', service: null, description: '', modes: [], available: true, problem: null, builtin: group === 'subscription' }, group, state: over.state ?? READY };
}

export const FULL: AgentChoice[] = [
  choice('claude', 'claude', null),
  choice('claude:haiku', 'claude', 'claude-haiku-5-5'),
  choice('claude:sonnet', 'claude', 'claude-sonnet-5-5'),
  choice('claude:opus', 'claude', 'claude-opus-5-5'),
  choice('claude:fable', 'claude', 'claude-fable-5-2'),
];

export const descriptor = (id: string, strong = true): ProviderDescriptor => ({
  id, name: id, modes: [{ value: 'default', label: 'Default', note: '' }], defaultMode: 'default', notes: [], notice: null,
  capabilities: { approvals: strong, resume: true, cancel: true, hookEvents: strong, floorsTools: strong },
});

export interface Harness { config: Config; router: WorkRouter; deps: RouterDeps; log: TaskLog; policy: RoutingPolicyStore; dir: string }

export function harness(choices: AgentChoice[] = FULL, env: Record<string, string> = {}, over: Partial<RouterDeps> = {}): Harness {
  const dir = tempDir('routing');
  const config = loadConfig({ ACC_DATA_DIR: dir, ...env });
  const policy = new RoutingPolicyStore(config);
  const log = new TaskLog(config);
  const catalog = loadCatalog(config).entries;
  const deps: RouterDeps = {
    config, policy, choices: async () => choices, catalog: () => catalog,
    limits: () => ({ allowedModels: null, monthlyUsdLeft: null, dayUsdLeft: null }),
    personaRefusal: () => null, personaBudgetLeft: () => null, descriptor: (r) => descriptor(r), consent: () => null,
    protects: () => false, domain: () => null, decisions: () => null, history: () => log.read(), audit: () => {}, ...over,
  };
  return { config, router: createWorkRouter(deps, log), deps, log, policy, dir };
}

export const request = (text: string, over: Partial<WorkRequest> = {}): WorkRequest => ({ source: 'chat', projectId: 'p1', attended: true, text, trusted: true, legacy: { profileId: 'claude', model: null }, ...over });
