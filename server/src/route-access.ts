import { accessAccess, type AccessTable } from './features/access/index.ts';
import { agentToolsAccess } from './features/agent-tools/index.ts';
import { browserAccess } from './features/browser/index.ts';
import { agentsAccess } from './features/agents/index.ts';
import { apiProvidersAccess } from './features/api-providers/index.ts';
import { artifactsAccess } from './features/artifacts/index.ts';
import { assistantAccess } from './features/assistant/index.ts';
import { auditAccess } from './features/audit/index.ts';
import { authAccess } from './features/auth/index.ts';
import { changesAccess } from './features/changes/index.ts';
import { dashboardAccess } from './features/dashboard/index.ts';
import { dataGuardAccess } from './features/data-guard/index.ts';
import { deliveryAccess } from './features/delivery/index.ts';
import { documentsAccess } from './features/documents/index.ts';
import { evidenceAccess } from './features/evidence/index.ts';
import { executorAccess } from './features/executor/index.ts';
import { backgroundAccess } from './features/background/index.ts';
import { eventsAccess } from './features/events/index.ts';
import { graphAccess } from './features/graph/index.ts';
import { improvementAccess } from './features/improvement/index.ts';
import { boardAccess } from './features/board/index.ts';
import { scopeApprovalAccess } from './features/scope-approval/index.ts';
import { agileAccess } from './features/agile/index.ts';
import { guideAccess } from './features/guide/index.ts';
import { harnessAccess } from './features/harness/index.ts';
import { homeAccess } from './features/home/index.ts';
import { approvalChannelsAccess } from './features/approval-channels/index.ts';
import { inboxAccess } from './features/inbox/index.ts';
import { isolationAccess } from './features/isolation/index.ts';
import { kitNumbersAccess } from './features/kit-numbers/index.ts';
import { knowledgeAccess } from './features/knowledge/index.ts';
import { ladderAccess } from './features/ladder/index.ts';
import { lifecycleAccess } from './features/lifecycle/index.ts';
import { connectionsAccess } from './features/connections/index.ts';
import { mcpAccess } from './features/mcp/index.ts';
import { memoryAccess } from './features/memory/index.ts';
import { modelsAccess } from './features/models/index.ts';
import { overviewAccess } from './features/overview/index.ts';
import { packsAccess } from './features/packs/index.ts';
import { personalAccess } from './features/personal/index.ts';
import { personasAccess } from './features/personas/index.ts';
import { plansAccess } from './features/plans/index.ts';
import { projectsAccess } from './features/projects/index.ts';
import { restoreAccess } from './features/restore/index.ts';
import { routingAccess } from './features/routing/index.ts';
import { runtimesAccess } from './features/runtimes/index.ts';
import { schedulesAccess } from './features/schedules/index.ts';
import { sessionSearchAccess } from './features/session-search/index.ts';
import { permissionsAccess, sessionsAccess } from './features/sessions/index.ts';
import { settingsAccess } from './features/settings/index.ts';
import { setupAccess } from './features/setup/index.ts';
import { skillsAccess } from './features/skills/index.ts';
import { tasksAccess } from './features/tasks/index.ts';
import { teamAccess } from './features/team/index.ts';
import { trialAccess } from './features/trial/index.ts';
import { usageCounterAccess } from './features/usage-counter/index.ts';
import { sandboxAccess } from './features/sandbox/index.ts';
import { userHarnessAccess } from './features/user-harness/index.ts';
import { voiceAccess } from './features/voice/index.ts';
import { filesAccess } from './features/files/index.ts';
import { whatRunsAccess } from './features/what-runs/index.ts';
import { workspaceAccess } from './features/workspace/index.ts';
import { sampleAccess } from './features/sample/index.ts';
import { exportAccess } from './features/export/index.ts';
import { externalImportAccess } from './features/external-import/index.ts';
import { workflowsAccess } from './features/workflows/index.ts';

// Each feature declares its own routes; a web page is the only thing declared here.
export const routeAccess: AccessTable = {
  ...accessAccess,
  ...agentToolsAccess,
  ...browserAccess,
  ...agentsAccess,
  ...apiProvidersAccess,
  ...artifactsAccess,
  ...assistantAccess,
  ...auditAccess,
  ...authAccess,
  ...changesAccess,
  ...dashboardAccess,
  ...dataGuardAccess,
  ...documentsAccess,
  ...evidenceAccess,
  ...executorAccess,
  ...graphAccess,
  ...backgroundAccess,
  ...improvementAccess,
  ...boardAccess,
  ...scopeApprovalAccess,
  ...agileAccess,
  ...eventsAccess,
  ...guideAccess,
  ...harnessAccess,
  ...homeAccess,
  ...inboxAccess,
  ...approvalChannelsAccess,
  ...isolationAccess,
  ...kitNumbersAccess,
  ...knowledgeAccess,
  ...ladderAccess,
  ...lifecycleAccess,
  ...mcpAccess,
  ...connectionsAccess,
  ...memoryAccess,
  ...modelsAccess,
  ...overviewAccess,
  ...packsAccess,
  ...personalAccess,
  ...personasAccess,
  ...plansAccess,
  ...projectsAccess,
  ...restoreAccess,
  ...routingAccess,
  ...runtimesAccess,
  ...schedulesAccess,
  ...sessionSearchAccess,
  ...sessionsAccess,
  ...permissionsAccess,
  ...settingsAccess,
  ...setupAccess,
  ...skillsAccess,
  ...tasksAccess,
  ...teamAccess,
  ...trialAccess,
  ...usageCounterAccess,
  ...sandboxAccess,
  ...userHarnessAccess,
  ...voiceAccess,
  ...filesAccess,
  ...whatRunsAccess,
  ...workspaceAccess,
  ...workflowsAccess,
  ...exportAccess,
  ...externalImportAccess,
  ...deliveryAccess,
  ...sampleAccess,
  'GET /*': 'public',
};
