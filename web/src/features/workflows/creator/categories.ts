import {
  Bell, BookOpenCheck, FolderKanban, FolderTree, ClipboardList, LayoutList, SquarePlus, ListTodo, GitMerge, Inbox, MessagesSquare, Send, FileClock, MessageCircle, ShieldCheck, Route, ListChecks, CircleDot, CircleHelp, Network, BookOpen, Bot, Brain, Braces, CalendarClock, Code, Database, GitBranch, Globe, Hand, Headset, Hourglass, Merge, MessageSquare, Package, Play, Plug, Repeat, Repeat2, Save, Square, SquareKanban, UserRound, Users, Webhook, Workflow,
  type LucideIcon,
} from 'lucide-react';

export interface CreatorCategory { id: string; title: string; icon: LucideIcon; tint: string }

// The creator's groups, in this order; this one table drives the menu and the tint of every step on the canvas.
export const CATEGORIES: CreatorCategory[] = [
  { id: 'start', title: 'Start', icon: Play, tint: 'var(--cat-start)' },
  { id: 'ai', title: 'AI', icon: Bot, tint: 'var(--cat-ai)' },
  { id: 'flow', title: 'Flow', icon: GitBranch, tint: 'var(--cat-flow)' },
  { id: 'data', title: 'Data', icon: Database, tint: 'var(--cat-data)' },
  { id: 'tools', title: 'Tools and services', icon: Plug, tint: 'var(--cat-tools)' },
  { id: 'human', title: 'Human', icon: Hand, tint: 'var(--cat-human)' },
  { id: 'time', title: 'Time', icon: Hourglass, tint: 'var(--cat-time)' },
  { id: 'project', title: 'Project', icon: FolderKanban, tint: 'var(--cat-project)' },
];

const OF_CATEGORY: Record<string, string> = {
  trigger: 'start', agent: 'ai', model: 'ai', flow: 'flow', data: 'data', code: 'data', knowledge: 'data', memory: 'data',
  tool: 'tools', integration: 'tools', http: 'tools', mcp: 'tools', human: 'human', time: 'time', project: 'project',
};
const OF_TYPE: Record<string, string> = { 'flow.wait': 'time', 'flow.wait_event': 'time', 'flow.guard': 'flow' };

const titled = (id: string) => id.charAt(0).toUpperCase() + id.slice(1).replace(/[-_.]+/g, ' ');

// A registry category nobody has listed here gets a group of its own, titled from its name.
export const categoryOf = (type: string, category: string): CreatorCategory => {
  const id = OF_TYPE[type] ?? OF_CATEGORY[category];
  return CATEGORIES.find((c) => c.id === id) ?? { id: category || 'other', title: titled(category || 'other'), icon: Package, tint: 'var(--cat-time)' };
};

const ICONS: Record<string, LucideIcon> = {
  'trigger.manual': Play, 'trigger.webhook': Webhook, 'trigger.schedule': CalendarClock,
  'agent.persona': UserRound, 'agent.dispatch': Users, 'model.call': MessageSquare, 'model.ask_typed': CircleHelp, 'agent.loop': Bot,
  'code.run': Code, 'data.set': Braces, 'board.card': SquareKanban, 'project.files': FolderTree, 'kit.tasks': ClipboardList, 'board.cards': LayoutList, 'board.card.create': SquarePlus, 'board.ready': ListTodo, 'git.integrate': GitMerge, 'project.accept': ShieldCheck, notify: Bell,
  'human.approval': Hand,
  'flow.router': GitBranch, 'flow.join': Merge, 'flow.loop': Repeat, 'flow.foreach': Repeat2, 'flow.wait': Hourglass, 'flow.wait_event': Hourglass, 'flow.guard': ShieldCheck, 'flow.ai_router': Route, 'flow.until': ListChecks, 'flow.map': Network,
  'trigger.workflow_finished': CircleDot, 'trigger.inbox': Inbox, 'trigger.file': FileClock, 'trigger.chat': MessageCircle, 'flow.subworkflow': Workflow, 'flow.end': Square,
  'tool.mcp': Plug, 'http.request': Globe, 'service.action': Plug, 'trigger.service': Plug,
  'chat.reply': Send, 'chat.reply_wait': MessagesSquare, 'chat.handoff': Headset, 'knowledge.answer': BookOpenCheck,
  'knowledge.search': BookOpen, 'memory.search': Brain, 'memory.write': Save,
};

export const iconOf = (type: string, category: string): LucideIcon => ICONS[type] ?? categoryOf(type, category).icon;
