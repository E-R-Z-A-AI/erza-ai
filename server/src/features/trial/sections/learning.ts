import { count, share } from '../figures.ts';
import { rows, sum, type SectionSpec } from '../slice.ts';

const leadingCount = (text: string) => Number.parseInt(text, 10) || 0;

export const searchSection: SectionSpec = {
  id: 'search', title: 'Knowledge and chat search', question: 'Whether agents look things up before they work, and read what they find.',
  read: (s) => {
    const searched = rows(s, 'past conversations searched').length;
    const working = s.sessions.filter((f) => f.toolCalls > 0);
    return [
      count('knowledge', 'Knowledge searches by agents', sum(s.sessions.map((f) => f.erzaCalls.get('knowledge_search') ?? 0))),
      share('knowledge-sessions', 'Chats that searched the knowledge', working.filter((f) => f.erzaCalls.has('knowledge_search')).length, working.length, 'Of the chats that called any tool.'),
      count('past-searched', 'Past conversations searched by agents', searched),
      count('past-read', 'Past conversations then read in full', rows(s, 'past conversation read').length, 'A read after a search is the nearest record of a result being used.'),
    ];
  },
  gaps: () => [
    { label: 'Searches you run on the Knowledge and Messages screens', reason: 'They are answered and not recorded anywhere.' },
    { label: 'Whether a search result was then attached or opened', reason: 'Neither the screens nor the agent tools record what was done with a result.' },
  ],
};

export const skillsSection: SectionSpec = {
  id: 'skills', title: 'Skills', question: 'Whether skills grow from the work, are kept, and are opened by agents.',
  read: (s) => [
    count('drafted', 'Skills drafted from a chat', rows(s, 'skill drafted from session').length),
    count('saved', 'Skills from a chat kept', rows(s, 'skill from session saved').length),
    count('dismissed', 'Skill suggestions dismissed', rows(s, 'skill suggestion dismissed').length),
    count('enabled', 'Turned on for a project', rows(s, 'enabled for project').length),
    count('disabled', 'Turned off for a project', rows(s, 'disabled for project').length),
    share('opened', 'Chats where an agent opened a skill', s.sessions.filter((f) => f.skillsOpened).length, s.sessions.length, 'Opening a skill is reading it, not following it.'),
  ],
  gaps: () => [{ label: 'Skill suggestions offered to you', reason: 'Only a dismissal or a draft is recorded, not each time a suggestion was shown.' }],
};

export const memorySection: SectionSpec = {
  id: 'memory', title: 'Memory', question: 'Whether what ERZA proposes to remember is worth keeping.',
  read: (s) => {
    const accepted = rows(s, 'proposal accepted').length;
    const rejected = rows(s, 'proposal rejected').length;
    return [
      count('proposed', 'Memories proposed', sum(rows(s, 'memory proposed').map((r) => leadingCount(r.outcome)))),
      count('accepted', 'Accepted', accepted),
      count('rejected', 'Rejected', rejected),
      share('kept', 'Accepted of those you answered', accepted, accepted + rejected),
      count('recalled', 'Times agents recalled memory', sum(s.sessions.map((f) => f.erzaCalls.get('recall_memory') ?? 0))),
    ];
  },
  gaps: () => [{ label: 'Whether a remembered entry changed what an agent did', reason: 'Entries reach a chat as context; no record says which one was used.' }],
};

export const autoSection: SectionSpec = {
  id: 'auto', title: 'Auto agent choice', question: 'How often you overrode the agent Auto picked.',
  read: (s) => {
    const stamped = s.sessions.filter((f) => f.auto);
    if (!stamped.length) return [];
    return [count('auto', 'Chats Auto chose an agent for', stamped.length), share('overridden', 'You started another agent instead', stamped.filter((f) => f.auto!.overridden).length, stamped.length)];
  },
  gaps: (now) => (now.sessions.some((f) => f.auto) ? [] : [{ label: 'Agents chosen by Auto and overridden', reason: "No chat in this period carries Auto's choice; this build may not have the Auto picker yet." }]),
};
