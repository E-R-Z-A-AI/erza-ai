// The plain name of each workflow step kind, for any screen that names a step.
const NAMES: Record<string, string> = {
  'trigger.manual': 'Manual start', 'trigger.webhook': 'Webhook', 'trigger.schedule': 'Schedule',
  'trigger.workflow_finished': 'Workflow ended', 'trigger.inbox': 'New Inbox item', 'trigger.file': 'File change', 'trigger.chat': 'Chat message', 'trigger.form': 'Form',
  'webhook.respond': 'Reply to webhook', 'form.page': 'Form page',
  'agent.persona': 'Persona task', 'browser.page': 'Read a web page', 'browser.act': 'Act on a web page', 'agent.dispatch': 'Hand out work', 'model.call': 'Ask a model', 'model.ask_typed': 'Ask a typed question', 'agent.loop': 'AI agent',
  'code.run': 'Run code', 'data.set': 'Set value', 'data.transform': 'Transform list', 'board.card': 'Board card', 'board.cards': 'Read board cards', 'board.card.create': 'Make board cards', 'project.files': 'List project files', 'kit.tasks': 'Read kit tasks', 'board.ready': 'Pick ready cards', 'git.integrate': 'Merge item branch', 'project.accept': 'Check card on this computer', notify: 'Notify',
  'file.extract': 'Read file text', 'file.convert': 'Convert file', 'file.read': 'Take project file', 'file.write': 'Save to project', 'knowledge.ingest': 'Add to documents',
  'human.approval': 'Ask for approval',
  'flow.router': 'Router', 'flow.ai_router': 'AI router', 'flow.guard': 'Guard', 'flow.join': 'Join', 'flow.loop': 'Repeat', 'flow.until': 'Repeat until', 'flow.foreach': 'For each', 'flow.map': 'Map in parallel',
  'flow.wait': 'Wait', 'flow.wait_event': 'Wait for event', 'flow.subworkflow': 'Run workflow', 'flow.end': 'End',
  'tool.mcp': 'MCP tool', 'http.request': 'HTTP request', 'service.action': 'Service action', 'trigger.service': 'Service event',
  'knowledge.answer': 'Answer from knowledge', 'chat.reply': 'Reply', 'chat.reply_wait': 'Reply and wait', 'chat.handoff': 'Hand to staff', 'knowledge.search': 'Search knowledge', 'memory.search': 'Search memory', 'memory.write': 'Save memory',
};
export const stepName = (type: string): string => NAMES[type] ?? type;
