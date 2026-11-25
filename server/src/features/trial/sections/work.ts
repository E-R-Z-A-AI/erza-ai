import { count, share, typical } from '../figures.ts';
import { sum, type SectionSpec } from '../slice.ts';

export const ERZA_TOOLS = ['knowledge_search', 'related_files', 'session_search', 'recall_memory', 'impact'] as const;

export const sessionsSection: SectionSpec = {
  id: 'sessions', title: 'Chats', question: 'How chats ended, how long they took, and what they spent.',
  read: ({ sessions }) => {
    const by = (status: string) => sessions.filter((f) => f.status === status).length;
    const done = sessions.filter((f) => f.status === 'completed');
    const tokens = sessions.filter((f) => f.fresh !== null);
    const priced = sessions.filter((f) => f.costUsd !== null);
    return [
      count('ended', 'Chats that ended', sessions.length),
      share('completed', 'Finished', done.length, sessions.length, 'An agent that finished, not work you accepted.'),
      share('failed', 'Failed', by('failed'), sessions.length),
      share('cancelled', 'Cancelled', by('cancelled'), sessions.length),
      share('interrupted', 'Interrupted', by('interrupted'), sessions.length),
      typical('finish-time', 'Time to finish, typical', 'duration', done.map((f) => f.endedAt - f.createdAt), 'From start to the end of its last turn, waits included.'),
      typical('tokens', 'New tokens per chat, typical', 'tokens', tokens.map((f) => (f.fresh ?? 0) + (f.output ?? 0)), 'New input and output.'),
      typical('cached', 'Re-read from cache per chat, typical', 'tokens', tokens.map((f) => f.cached ?? 0)),
      typical('cost', 'Cost per chat, typical', 'usd', priced.map((f) => f.costUsd ?? 0), 'Only agents that report cost.'),
    ];
  },
  gaps: () => [{ label: 'Time saved compared with doing the work yourself', reason: 'No store records how long the work would have taken without an agent; the usefulness marks stand in for it.' }],
};

export const toolsSection: SectionSpec = {
  id: 'tools', title: 'Tools agents used', question: "Whether agents reach for ERZA's own tools or only run shell commands.",
  read: ({ sessions }) => {
    const calls = sum(sessions.map((f) => f.toolCalls));
    const erza = (name: string) => sum(sessions.map((f) => f.erzaCalls.get(name) ?? 0));
    const equipped = sessions.filter((f) => f.hadErza);
    return [
      typical('per-session', 'Tool calls per chat, typical', 'number', sessions.map((f) => f.toolCalls)),
      share('shell', 'Shell commands among tool calls', sum(sessions.map((f) => f.shellCalls)), calls),
      share('erza-share', "ERZA's tools among tool calls", sum(sessions.map((f) => sum([...f.erzaCalls.values()]))), calls),
      share('read', 'File reads and searches among tool calls', sum(sessions.map((f) => f.readCalls)), calls, 'The built-in Read, Grep and Glob tools.'),
      share('erza-sessions', "Chats that called ERZA's tools at least once", equipped.filter((f) => f.erzaCalls.size > 0).length, equipped.length, 'Of the chats that had them; an agent or project without them does not count against the agent.'),
      ...ERZA_TOOLS.map((name) => count(`erza-${name}`, `${name} calls`, erza(name))),
    ];
  },
  gaps: () => [],
};

export const limitsSection: SectionSpec = {
  id: 'limits', title: 'Retries and limits', question: 'How often work stopped at a ceiling or had to be tried again.',
  read: ({ sessions, runs }) => [
    share('limited', 'Chats stopped at a step or spending limit', sessions.filter((f) => f.limited).length, sessions.length),
    count('runs', 'Scheduled runs', runs.length, 'Each schedule keeps only its latest runs, so a long period may count fewer.'),
    share('retried', 'Scheduled runs that were a retry', runs.filter((r) => r.retry).length, runs.length, 'Tried again after a network blip.'),
    share('runs-failed', 'Scheduled runs that failed', runs.filter((r) => r.outcome === 'failed').length, runs.length),
    share('runs-missed', 'Scheduled runs missed or skipped', runs.filter((r) => r.outcome === 'missed' || r.outcome === 'skipped-busy').length, runs.length),
  ],
  gaps: () => [],
};
