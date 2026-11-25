import type { PersonaPlacement, ProjectPermissions, ScopedValue } from '../../contracts/api.ts';
import type { AgileSettings } from '../../contracts/iterations.ts';
import { explainPolicy, type PolicyStore, type Scope } from './features/access/index.ts';
import type { MemoryStore } from './features/memory/index.ts';
import type { ProjectRecord, ProjectRegistry, ScopeReader } from './features/projects/index.ts';
import type { Config } from './shared/config.ts';

export interface ScopeRowDeps {
  config: Config;
  registry: ProjectRegistry;
  memory: Pick<MemoryStore, 'withheld'>;
  policies: PolicyStore;
  scope: Scope;
  agile: (projectId: string) => AgileSettings;
  permissions: (project: ProjectRecord) => ProjectPermissions;
  background: { decisionFor(projectId: string): Promise<string | null> };
  personas: { list(): { id: string; name: string }[]; placed(id: string, projectId: string): boolean; placement(id: string): PersonaPlacement };
}

const dollars = (n: number | null) => (n ? `$${n} a month` : 'No limit');
const onOff = (v: boolean) => (v ? 'On' : 'Off');
const STRATEGY_WORDS = { routing: 'Best matches', graph: 'Matches and their neighbours' } as const;

export function scopeRows({ config, registry, memory, policies, scope, agile, permissions, personas, background }: ScopeRowDeps): Record<string, ScopeReader> {
  const link = (id: string, view: string) => `#/${view}/${encodeURIComponent(id)}`;
  const limits = async (id: string) => {
    const layers = await policies.layers({ scope, projectId: id });
    const own = await policies.get('project', id) ?? {};
    return { ...explainPolicy(layers), own };
  };
  return {
    personas: (id): ScopedValue[] => {
      const all = personas.list();
      const here = all.filter((p) => personas.placed(p.id, id));
      const tuned = here.filter((p) => personas.placement(p.id).inProject[id]);
      const summary = (p: { id: string }) => {
        const o = personas.placement(p.id).inProject[id]!;
        return [o.extra ? 'extra instructions' : '', o.profileId ? 'another agent' : '', o.denies.length ? `${o.denies.length} more refused kind${o.denies.length === 1 ? '' : 's'}` : ''].filter(Boolean).join(', ') || 'no changes';
      };
      return [
        { id: 'team.personas', group: 'team', label: 'Personas that work here', behaviour: 'preference', shown: all.length === 0 ? 'No personas yet' : here.length === all.length ? `All ${all.length}` : `${here.length} of ${all.length}`, inherited: null, from: here.length === all.length ? 'personal' : 'project', link: '#/personas', reset: false },
        ...tuned.map((p): ScopedValue => ({ id: `team.persona.${p.id}`, group: 'team', label: `${p.name} tuned here`, behaviour: 'limit', shown: summary(p), inherited: 'the same as everywhere', from: 'project', link: '#/personas', reset: true })),
      ];
    },
    spend: async (id): Promise<ScopedValue[]> => {
      const { policy, from, own } = await limits(id);
      const fallback = config.projectBudgetUsdPerMonth || null;
      const source = (k: 'monthlyUsdCap' | 'allowedModels') => from[k].at(-1) ?? 'default';
      return [
        { id: 'spend.budget', group: 'spend', label: 'Monthly budget', behaviour: 'preference', shown: dollars(policy.monthlyUsdCap), inherited: own.monthlyUsdCap == null ? null : fallback ? `Your default: ${dollars(fallback)}` : 'Your default: no limit', from: own.monthlyUsdCap == null ? (fallback ? 'personal' : 'default') : source('monthlyUsdCap'), link: link(id, 'project-settings'), reset: own.monthlyUsdCap != null },
        { id: 'spend.models', group: 'spend', label: 'Models this project may use', behaviour: 'limit', shown: policy.allowedModels === null ? 'Any model' : policy.allowedModels.join(', ') || 'None', inherited: own.allowedModels === undefined ? null : 'Any model', from: own.allowedModels === undefined ? 'default' : source('allowedModels'), link: link(id, 'project-settings'), reset: own.allowedModels !== undefined },
      ];
    },
    knowledge: async (id): Promise<ScopedValue[]> => {
      const project = registry.known(id);
      const held = memory.withheld(id);
      const strategy = project.retrieval ?? config.knowledgeStrategy;
      return [
        { id: 'knowledge.memory', group: 'knowledge', label: 'Memory told to agents here', behaviour: 'preference', shown: held === 'excluded' ? 'Held back in this project' : held === 'paused' ? 'Paused for every project' : 'Told here', inherited: null, from: held === 'excluded' ? 'project' : 'personal', link: link(id, 'memory'), reset: false },
        { id: 'knowledge.strategy', group: 'knowledge', label: 'How knowledge is searched', behaviour: 'preference', shown: STRATEGY_WORDS[strategy], inherited: project.retrieval ? `Your default: ${STRATEGY_WORDS[config.knowledgeStrategy]}` : null, from: project.retrieval ? 'project' : 'personal', link: link(id, 'knowledge'), reset: false },
      ];
    },
    background: async (id): Promise<ScopedValue[]> => {
      const decision = await background.decisionFor(id);
      const words: Record<string, string> = { allow: 'Allowed in this project', 'code-only': 'Allowed for code only', never: 'Never in this project' };
      return [{ id: 'knowledge.background', group: 'knowledge', label: 'Background summaries', behaviour: 'grant', shown: decision ? words[decision] ?? decision : 'Not asked yet', inherited: null, from: decision ? 'project' : 'default', link: '#/settings', reset: false }];
    },
    connections: (id): ScopedValue[] => {
      const project = registry.known(id);
      const count = (n: number, what: string) => (n ? `${n} ${what} on` : `No ${what} on`);
      return [
        { id: 'connections.mcp', group: 'connections', label: 'MCP connections on here', behaviour: 'preference', shown: count(project.enabledMcp.length, 'connection'), inherited: null, from: project.enabledMcp.length ? 'project' : 'default', link: link(id, 'mcp'), reset: false },
        { id: 'connections.skills', group: 'connections', label: 'Skills on here', behaviour: 'preference', shown: count(project.enabledSkills.length, 'skill'), inherited: null, from: project.enabledSkills.length ? 'project' : 'default', link: link(id, 'skills'), reset: false },
      ];
    },
    board: (id): ScopedValue[] => {
      const own = registry.known(id).agile;
      const s = agile(id);
      return [
        { id: 'board.iterations', group: 'board', label: 'Rounds', behaviour: 'preference', shown: onOff(s.iterations), inherited: own?.iterations === undefined ? null : `Your default: ${onOff(config.agileIterationsEnabled)}`, from: own?.iterations === undefined ? 'personal' : 'project', link: link(id, 'work'), reset: false },
        { id: 'board.review', group: 'board', label: 'Review limit', behaviour: 'preference', shown: String(s.reviewLimit), inherited: own?.reviewLimit === undefined ? null : `Your default: ${config.agileReviewLimit}`, from: own?.reviewLimit === undefined ? 'personal' : 'project', link: link(id, 'work'), reset: false },
      ];
    },
    safety: (id): ScopedValue[] => {
      const loose = permissions(registry.known(id)).layers.flatMap((l) => l.items).filter((i) => i.loose).length;
      return [{ id: 'safety.permissions', group: 'safety', label: 'Permissions', behaviour: 'grant', shown: loose ? `${loose} setting${loose === 1 ? ' is' : 's are'} looser than your default` : 'Nothing looser than your default', inherited: null, from: loose ? 'project' : 'default', link: link(id, 'permissions'), reset: false, ...(loose ? { risk: 'loosens' as const } : {}) }];
    },
  };
}

// Which projects set their own value for a setting, for the line on the Settings row.
export function projectValuesOf({ registry, policies }: Pick<ScopeRowDeps, 'registry' | 'policies'>) {
  return async (): Promise<Record<string, { id: string; name: string }[]>> => {
    const out: Record<string, { id: string; name: string }[]> = {};
    const add = (key: string, p: ProjectRecord) => { (out[key] ??= []).push({ id: p.id, name: p.name }); };
    for (const p of registry.projects()) {
      const own = await policies.get('project', p.id) ?? {};
      if (own.monthlyUsdCap != null) add('ACC_PROJECT_BUDGET_USD_PER_MONTH', p);
      if (p.retrieval) add('ACC_KNOWLEDGE_STRATEGY', p);
      if (p.agile?.iterations !== undefined) add('ACC_AGILE_ITERATIONS_ENABLED', p);
      if (p.agile?.reviewLimit !== undefined) add('ACC_AGILE_REVIEW_LIMIT', p);
    }
    return out;
  };
}
