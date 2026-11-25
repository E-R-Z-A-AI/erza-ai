import { flag, fraction, int } from './parse.ts';

// A run budget cannot be switched off by a zero.
const MIN_USD = 0.01;
const atLeastCent = (name: string, value: number) => {
  if (value < MIN_USD) throw new Error(`${name} must be at least ${MIN_USD}, got '${value}'`);
  return value;
};

export interface GraphConfig {
  graph: boolean;
  graphStartDelayMs: number;
  queueJobTimeoutMs: number;
  graphFileBytes: number;
  graphScanDepth: number;
  graphScanFolders: number;
  graphScanFiles: number;
  graphHarnessFiles: number;
  graphMemoryTitleChars: number;
  graphToolLimit: number;
  graphOverviewProjects: number;
  graphPathMaxDepth: number;
  graphMapNodes: number;
  graphMapShared: number;
  graphMapDetail: number;
  graphMapBadges: number;
  graphMapGeneric: number;
  graphMapLinkItems: number;
  workflowNameChars: number;
  workflowExpressionChars: number;
  workflowNotesMax: number;
  workflowNoteChars: number;
  workflowPublishErrorsShown: number;
  workflowRunsPage: number;
  workflowRunsPageMax: number;
  workflowTraceDepth: number;
  workflowTraceChildren: number;
  workflowTeamMembers: number;
  workflowTeamRounds: number;
  workflowTeamTurns: number;
  workflowTeamRoundsMax: number;
  workflowTeamRunUsd: number;
  workflowTeamStepUsd: number;
  workflowAsksPerStep: number;
}

export function graphConfig(env: NodeJS.ProcessEnv): GraphConfig {
  return {
    graph: flag(env, 'ACC_GRAPH', true),
    graphStartDelayMs: int(env, 'ACC_GRAPH_START_DELAY_MS', 15_000, 0),
    queueJobTimeoutMs: int(env, 'ACC_QUEUE_JOB_TIMEOUT_MS', 600_000, 1_000),
    graphFileBytes: int(env, 'ACC_GRAPH_FILE_BYTES', 262_144),
    graphScanDepth: int(env, 'ACC_GRAPH_SCAN_DEPTH', 4, 0),
    graphScanFolders: int(env, 'ACC_GRAPH_SCAN_FOLDERS', 500, 1),
    graphScanFiles: int(env, 'ACC_GRAPH_SCAN_FILES', 60, 1),
    graphHarnessFiles: int(env, 'ACC_GRAPH_HARNESS_FILES', 300),
    graphMemoryTitleChars: int(env, 'ACC_GRAPH_MEMORY_TITLE_CHARS', 60, 8),
    graphToolLimit: int(env, 'ACC_GRAPH_TOOL_LIMIT', 25, 1),
    graphOverviewProjects: int(env, 'ACC_GRAPH_OVERVIEW_PROJECTS', 20, 1),
    graphPathMaxDepth: int(env, 'ACC_GRAPH_PATH_MAX_DEPTH', 4, 1),
    graphMapNodes: int(env, 'ACC_GRAPH_MAP_NODES', 40, 1),
    graphMapShared: int(env, 'ACC_GRAPH_MAP_SHARED', 30, 0),
    graphMapDetail: int(env, 'ACC_GRAPH_MAP_DETAIL', 40, 1),
    graphMapBadges: int(env, 'ACC_GRAPH_MAP_BADGES', 3, 0),
    graphMapGeneric: int(env, 'ACC_GRAPH_MAP_GENERIC', 4, 2),
    graphMapLinkItems: int(env, 'ACC_GRAPH_MAP_LINK_ITEMS', 3, 1),
    workflowNameChars: int(env, 'ACC_WORKFLOW_NAME_CHARS', 120),
    workflowExpressionChars: int(env, 'ACC_WORKFLOW_EXPRESSION_CHARS', 2_000),
    workflowNotesMax: int(env, 'ACC_WORKFLOW_NOTES_MAX', 50, 0),
    workflowNoteChars: int(env, 'ACC_WORKFLOW_NOTE_CHARS', 2_000, 1),
    workflowPublishErrorsShown: int(env, 'ACC_WORKFLOW_PUBLISH_ERRORS_SHOWN', 3, 1),
    workflowRunsPage: int(env, 'ACC_WORKFLOW_RUNS_PAGE', 25, 1),
    workflowRunsPageMax: int(env, 'ACC_WORKFLOW_RUNS_PAGE_MAX', 100, 1),
    workflowTraceDepth: int(env, 'ACC_WORKFLOW_TRACE_DEPTH', 4, 1),
    workflowTraceChildren: int(env, 'ACC_WORKFLOW_TRACE_CHILDREN', 50, 1),
    workflowTeamMembers: int(env, 'ACC_WORKFLOW_TEAM_MEMBERS', 8, 2),
    workflowTeamRounds: int(env, 'ACC_WORKFLOW_TEAM_ROUNDS', 3, 1),
    workflowTeamTurns: int(env, 'ACC_WORKFLOW_TEAM_TURNS', 8, 1),
    workflowTeamRoundsMax: int(env, 'ACC_WORKFLOW_TEAM_ROUNDS_MAX', 10, 1),
    workflowTeamRunUsd: atLeastCent('ACC_WORKFLOW_TEAM_RUN_USD', fraction(env, 'ACC_WORKFLOW_TEAM_RUN_USD', 10)),
    workflowTeamStepUsd: atLeastCent('ACC_WORKFLOW_TEAM_STEP_USD', fraction(env, 'ACC_WORKFLOW_TEAM_STEP_USD', 0.5)),
    workflowAsksPerStep: int(env, 'ACC_WORKFLOW_ASKS_PER_STEP', 3, 1),
  };
}
