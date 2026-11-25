import type { AgentChoice, CatalogEntry, Executor, ProviderDescriptor, RiskFlag, RoutingPolicy, TaskKind, WorkSize } from '../../../../../contracts/api.ts';
import type { ChatService, DecisionService } from '../../models/index.ts';
import type { Audit } from '../../../shared/audit.ts';
import type { Config } from '../../../shared/config.ts';
import type { RoutingPolicyStore } from '../policy/store.ts';
import type { TaskLogRow } from '../task-log.ts';

export interface ProjectLimits { allowedModels: string[] | null; monthlyUsdLeft: number | null; dayUsdLeft: number | null }

export interface RouterDeps {
  config: Config;
  policy: RoutingPolicyStore;
  choices: () => Promise<AgentChoice[]>;
  catalog: () => CatalogEntry[];
  limits: (projectId: string) => ProjectLimits;
  personaRefusal: (personaId: string, profileId: string, mode: string | undefined) => string | null;
  personaBudgetLeft: (personaId: string) => number | null;
  personaPlaced?: (personaId: string, projectId: string) => boolean;
  descriptor: (runtime: string) => ProviderDescriptor | null;
  // The project is in study mode, where agents may only read.
  study?: (projectId: string) => boolean;
  consent: (profileId: string) => string | null;
  protects: (projectId: string, path: string) => boolean;
  domain: (projectId: string, text: string) => string | null;
  decisions: () => DecisionService | null;
  chat?: () => ChatService | null;
  personaNames?: (projectId: string | null) => { id: string; name: string }[];
  history: () => TaskLogRow[];
  audit: Audit;
}

export interface Candidate {
  executor: Executor; label: string; group: string; stateKind: string; stateDetail: string;
  entry: CatalogEntry | null; context: number | null; local: boolean; ranked: boolean;
}

export interface Read { kind: TaskKind; kindWhy: string; size: WorkSize; sizeWhy: string; critical: boolean; domain: string | null; risk: RiskFlag[] }

export interface Plan { policy: RoutingPolicy; floor: string; target: string; floorFactors: { code: string; text: string }[]; ruleRaised: boolean; effort: string | null }
