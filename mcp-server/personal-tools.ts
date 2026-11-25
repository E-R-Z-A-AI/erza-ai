import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import type { AgentConversationsResponse, EverythingResponse, AgentProjectSearchResponse, AgentProjectsResponse, PersonalHandoff } from '../contracts/api.ts';

type Bridge = <T>(tool: string, body: unknown) => Promise<T>;
type Answer = (work: () => Promise<string>) => Promise<CallToolResult>;
type Fence = (text: string, source: string) => string;

const readOnly = { readOnlyHint: true, openWorldHint: false };
const counted = (n: number, what: string) => `${n} ${what}${n === 1 ? '' : 's'}`;

// The tools that span projects, offered to a session in the personal space alone; the bridge refuses them elsewhere.
export function registerPersonalTools(server: McpServer, bridge: Bridge, answer: Answer, outside: Fence): void {
  const projectRef = z.string().min(1).describe('A project id or name from list_projects.');

  server.registerTool('list_projects', {
    title: 'List the person\'s projects',
    description: 'Every project the person keeps in ERZA, software or not, with the other names the person calls it by, a card of what it is, its technologies, entry files and distinctive terms, its goals, its open items and when it was last worked on, most recent first. Projects the person excluded from memory are left out. Read-only.',
    annotations: readOnly,
  }, () => answer(async () => {
    const r = await bridge<AgentProjectsResponse>('personal/projects', {});
    const lines = r.projects.map((p) => {
      const more = p.openCount > p.openItems.length ? [`- and ${p.openCount - p.openItems.length} more`] : [];
      const card = p.card;
      const details = [`Name: ${p.name}`, p.aliases.length && `Also called: ${p.aliases.join(', ')}`, card?.about && `What it is: ${card.about}`, card?.technologies.length && `Technologies: ${card.technologies.join(', ')}`, card?.entryFiles.length && `Entry files: ${card.entryFiles.join(', ')}`, card?.terms.length && `Distinctive terms: ${card.terms.join(', ')}`, card?.lastWork && `Last work: ${card.lastWork.at.slice(0, 10)} ${card.lastWork.what}`, p.description && `About: ${p.description}`, p.goals && `Goals: ${p.goals}`, p.openItems.length ? ['Open items:', ...p.openItems.map((i) => `- ${i}`), ...more].join('\n') : ''];
      return `- id ${p.id}, ${p.kind}, ${counted(p.openCount, 'open item')}, ${p.lastWorked ? `last worked ${p.lastWorked.slice(0, 10)}` : 'not worked on yet'}:\n${outside(details.filter(Boolean).join('\n'), `project ${p.name}`)}`;
    });
    return [`${counted(r.projects.length, 'project')}${r.excluded ? `; ${r.excluded} excluded from memory and left out` : ''}:`, ...lines].join('\n');
  }));

  server.registerTool('recent_conversations', {
    title: 'See recent conversations across projects',
    description: 'The person\'s recent conversations in every project and in this personal space, newest first, each with its project, status and how it ended. Use it for what was worked on lately and what is waiting; read one with session_search and its id. Read-only.',
    inputSchema: { days: z.number().int().positive().optional().describe('How many days back; a week when left out.'), limit: z.number().int().positive().optional().describe('How many conversations at most.') },
    annotations: readOnly,
  }, (args) => answer(async () => {
    const r = await bridge<AgentConversationsResponse>('personal/conversations', args);
    if (r.paused) return 'The person has paused memory; past conversations are not shared.';
    const left = r.excluded ? `; ${r.excluded} in projects excluded from memory are left out` : '';
    if (!r.conversations.length) return `No conversation in that time${left}.`;
    const lines = r.conversations.map((c) => `- ${c.updatedAt.slice(0, 16).replace('T', ' ')}, ${c.status}, id ${c.sessionId}:\n${outside(`"${c.title}" in ${c.projectName}${c.outcome ? `\nHow it ended: ${c.outcome}` : ''}`, `conversation ${c.sessionId}`)}`);
    return [`${counted(r.conversations.length, 'conversation')}${left}:`, ...lines].join('\n');
  }));

  server.registerTool('project_knowledge_search', {
    title: 'Search the files of one project',
    description: 'Search the readable files of one named project (text, Markdown, PDF, Office documents) through ERZA\'s index and get the best passages with their file and location. Read-only.',
    inputSchema: { project: projectRef, query: z.string().min(1).describe('Words to look for.'), limit: z.number().int().positive().optional().describe('How many passages at most.') },
    annotations: readOnly,
  }, (args) => answer(async () => {
    const r = await bridge<AgentProjectSearchResponse>('personal/knowledge-search', args);
    if (!r.hits.length) return `Nothing in ${r.projectName} matches "${r.query}" (${r.index.files} files indexed).`;
    const hits = r.hits.map((h) => `- ${h.path}${h.location ? ` (${h.location})` : ''}:\n${outside(h.snippet.replace(/\s+/g, ' '), `${r.projectName}: ${h.path}`)}`);
    return [`${r.hits.length} of ${r.total} matching passages in the project ${r.projectName} for "${r.query}":`, ...hits].join('\n');
  }));

  server.registerTool('search_everything', {
    title: 'Search the files of every project',
    description: 'One search across the indexed files of all the person\'s projects, at once. Each passage comes with its project, file and location. Use it when the project is not known, or the answer may be in several; use project_knowledge_search once you know the project. Read-only.',
    inputSchema: { query: z.string().min(1).describe('Words to look for.') },
    annotations: readOnly,
  }, (args) => answer(async () => {
    const r = await bridge<EverythingResponse>('personal/everything', args);
    if (!r.hits.length) return `Nothing in ${counted(r.projects.length, 'project')} matches "${r.query}".`;
    const hits = r.hits.map((h) => `- ${h.projectName}: ${h.path}${h.location ? ` (${h.location})` : ''}:\n${outside(h.snippet.replace(/\s+/g, ' '), `${h.projectName}: ${h.path}`)}`);
    const failed = r.failed.length ? `; could not search ${r.failed.map((f) => f.name).join(', ')}` : '';
    return [`${counted(r.hits.length, 'matching passage')} across ${counted(r.projects.filter((p) => p.hits).length, 'project')} for "${r.query}"${failed}:`, ...hits].join('\n');
  }));

  server.registerTool('hand_to_project', {
    title: 'Propose work for a project',
    description: 'Propose a piece of work as a new conversation in one of the person\'s projects. Nothing starts now: the person reads the request in ERZA, may edit it, and starts it or not. Write the request so an agent in that project can do it without this conversation.',
    inputSchema: {
      project: projectRef,
      title: z.string().min(1).describe('A short name for the work.'),
      request: z.string().min(1).describe('The full request for the agent in that project: the goal, what matters, how to tell it is done.'),
    },
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  }, (args) => answer(async () => {
    const h = await bridge<PersonalHandoff>('personal/handoff', args);
    return `Proposed "${h.title}" for ${h.projectName}. It waits in ERZA → Personal for the person to read and start; nothing has run yet.`;
  }));
}
