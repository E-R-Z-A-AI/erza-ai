// ERZA's own MCP tools by the name a project's rule uses, and the route each one calls under /api/projects/:id/tools/.
export const ERZA_TOOL_ROUTES: Record<string, string> = {
  knowledge_search: 'knowledge-search', related_files: 'related-files', impact: 'impact', file_outline: 'file-outline',
  transcribe_file: 'transcribe', ocr_file: 'ocr', recall_memory: 'memory-recall', record_decision: 'record-decision', session_search: 'session-search',
  graph_overview: 'graph-overview', graph_find: 'graph-find', graph_neighbours: 'graph-neighbours', graph_path: 'graph-path',
  list_projects: 'personal/projects', recent_conversations: 'personal/conversations', project_knowledge_search: 'personal/knowledge-search', search_everything: 'personal/everything', hand_to_project: 'personal/handoff',
  delegate_task: 'team/delegate', task_status: 'team/status', task_result: 'team/result', list_tasks: 'team/list', cancel_task: 'team/cancel', ask_persona: 'team/ask',
  browser_open: 'browser/open', browser_navigate: 'browser/navigate', browser_snapshot: 'browser/snapshot', browser_extract: 'browser/extract', browser_screenshot: 'browser/screenshot', browser_scroll: 'browser/scroll', browser_wait: 'browser/wait', browser_tabs: 'browser/tabs', browser_click: 'browser/click', browser_type: 'browser/type', browser_press: 'browser/press', browser_select: 'browser/select', browser_ask_person: 'browser/ask-person', browser_close: 'browser/close', browser_sign_in: 'browser/sign-in', browser_upload: 'browser/upload',
};

const TOOL_OF_ROUTE = new Map(Object.entries(ERZA_TOOL_ROUTES).map(([tool, route]) => [route, tool]));

export const toolOfRoute = (route: string): string | undefined => TOOL_OF_ROUTE.get(route);
