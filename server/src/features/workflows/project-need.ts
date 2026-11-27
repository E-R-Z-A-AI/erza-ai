import type { Knowledge } from '../../../../contracts/workflow-agent.ts';
import type { WorkflowDefinition } from '../../../../contracts/workflows.ts';

const ERZA_TOOLS = 'erza-tools';
const PROJECT_STEPS = ['project.files', 'kit.tasks', 'board.cards', 'board.card.create', 'board.card', 'board.ready', 'git.integrate', 'project.accept'];
const projectless = (k: unknown) => (k as Knowledge).kind === 'project' && !(k as { projectId?: string }).projectId;

// Why a step cannot work without the run's project, or null.
export function projectNeed(type: string, config: unknown): string | null {
  const c = (config ?? {}) as { connection?: string; sources?: unknown[]; knowledge?: unknown[]; tools?: { kind: string; connectionId?: string }[] };
  if (type === 'agent.persona' || type === 'agent.dispatch') return 'It starts a session, which runs in a project.';
  if (PROJECT_STEPS.includes(type)) return 'This step runs in a project.';
  if (type === 'tool.mcp' && c.connection === ERZA_TOOLS) return 'ERZA\'s tools (knowledge_search and the rest) work inside a project.';
  if ((type === 'knowledge.search' || type === 'knowledge.answer') && c.sources?.some((s) => typeof s === 'object' && projectless(s))) return 'Its project source means the run\'s project.';
  if (type === 'agent.loop') {
    if (c.tools?.some((t) => t.kind === 'mcp' && t.connectionId === ERZA_TOOLS)) return 'ERZA\'s tools (knowledge_search and the rest) work inside a project.';
    if (c.knowledge?.some(projectless)) return 'Its project knowledge means the run\'s project.';
  }
  return null;
}

// Only a schedule and a file bring a project of their own to the run.
const BRINGS_PROJECT = ['trigger.schedule', 'trigger.file'];
export const lacksProject = (def: WorkflowDefinition): boolean => !def.settings?.projectId && def.nodes.some((n) => n.id === def.entry && !BRINGS_PROJECT.includes(n.type));
