import type { AuditChain, HarnessDetection, KnowledgeIndexState, McpConnection, McpProjectTools, MemoryEntry, MemoryProposal, MemorySettings, ModelCategory, ModelHealth, ProjectKind, ScheduleView, SessionRecord } from '../../../../contracts/api.ts';
import type { Config } from '../../shared/config.ts';
import type { ReportSource } from '../harness/index.ts';
import type { SkillHealth } from '../skills/index.ts';

export interface DashboardProject { id: string; name: string; path: string; kind: ProjectKind; description: string; goals: string; enabledSkills: string[]; enabledMcp: string[] }

// Read-only views of what other features already know; the composition root supplies each one.
export interface DashboardDeps {
  config: Config;
  projects: () => DashboardProject[];
  memory: { identity: () => string; identityChangedAt: () => number | null; settings: () => MemorySettings; list: () => Pick<MemoryEntry, 'projectId' | 'createdAt'>[]; proposals: () => MemoryProposal[] };
  skills: () => SkillHealth;
  connections: { list: () => Promise<{ connections: McpConnection[] }>; tools: (projectId: string, id: string) => McpProjectTools };
  models: () => { category: ModelCategory; problem: string | null; health: ModelHealth }[];
  sessions: { records: () => SessionRecord[] };
  reports: ReportSource;
  harness: (root: string) => HarnessDetection;
  schedules: () => ScheduleView[];
  audit: { chain: () => AuditChain };
  knowledge: (projectId: string) => KnowledgeIndexState;
}
