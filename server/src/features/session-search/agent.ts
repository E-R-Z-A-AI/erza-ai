import type { AgentSessionLine, AgentSessionPassage, AgentSessionWindow } from '../../../../contracts/api.ts';
import type { Config } from '../../shared/config.ts';
import { HttpError } from '../../shared/http.ts';
import { clip } from '../../shared/text.ts';
import type { SessionSearch } from './service.ts';
import type { MessageRow } from './store.ts';

const line = (m: MessageRow, max: number): AgentSessionLine => ({ seq: m.seq, at: m.at, who: m.who, text: clip(m.text, max) });

// Each passage with the messages just before and after it, so an agent can tell what the match answered.
export async function agentPassages(search: SessionSearch, config: Config, query: string, projects: string[], limit: number): Promise<{ passages: AgentSessionPassage[]; total: number }> {
  const { hits, total } = await search.find(query, { projects, who: null }, limit);
  const threads = new Map<string, MessageRow[]>();
  const n = config.sessionSearchContext;
  const passages = hits.map((h) => {
    const thread = threads.get(h.sessionId) ?? search.messages(h.sessionId);
    threads.set(h.sessionId, thread);
    const at = thread.findIndex((m) => m.seq === h.seq);
    const near = (from: number, to: number) => thread.slice(Math.max(0, from), Math.max(0, to)).map((m) => line(m, config.sessionSearchSnippetChars));
    return { sessionId: h.sessionId, title: h.title, projectName: h.projectName, seq: h.seq, at: h.at, who: h.who, text: h.snippet, before: near(at - n, at), after: near(at + 1, at + 1 + n) };
  });
  return { passages, total };
}

// Messages of one conversation from its start, or centred on seq; within the tool's text limit.
export async function agentWindow(search: SessionSearch, config: Config, sessionId: string, seq: number | undefined, projects: string[]): Promise<{ window: AgentSessionWindow; truncated: boolean }> {
  const thread = await search.thread(sessionId);
  if (!thread || !projects.includes(thread.conversation.projectId)) throw new HttpError('No past conversation with that id within reach. Search first; for another project\'s conversation, pass allProjects.', 404);
  const { conversation, messages } = thread;
  const size = config.sessionSearchWindow;
  const found = seq === undefined ? 0 : messages.findIndex((m) => m.seq >= seq);
  const centre = found === -1 ? messages.length - 1 : found;
  const start = seq === undefined ? 0 : Math.max(0, centre - Math.floor(size / 2));
  const picked = messages.slice(start, start + size);
  let room = config.agentToolTextChars;
  const lines: AgentSessionLine[] = [];
  for (const m of picked) {
    const l = line(m, config.sessionSearchLineChars);
    room -= l.text.length;
    if (room < 0) break;
    lines.push(l);
  }
  const truncated = lines.length < picked.length || picked.some((m) => m.text.length > config.sessionSearchLineChars);
  return { window: { sessionId, title: conversation.title, projectName: conversation.projectName, createdAt: conversation.createdAt, messages: messages.length, lines }, truncated };
}
