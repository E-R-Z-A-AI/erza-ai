import { FromPrd } from './FromPrd.tsx';
import { SessionButton, type Desk, type Tab } from './parts.tsx';

// What each tab holds in one plain line, and the request that has an agent write one in the kit's own format.
// The request ends where the person fills in their subject; nothing starts until they send it.
const ASK: Record<Tab, { what: string; label: string; draft: string } | null> = {
  specs: {
    what: 'A spec is the plan for one feature: what it must do, its rules, and how you will know it works.',
    label: 'Write a spec with an agent',
    draft: 'Write a spec for the feature below. Follow .agents/specs/README.md, start from .agents/specs/_TEMPLATE.md, name it NN-name.md with the next free number, and add its row to README.md and SPEC-INDEX.md. Ask me about anything you cannot find in the code.\n\nThe feature: ',
  },
  tasks: {
    what: 'A task is one piece of work with a contract: the files it may change, and the checks that prove it is done.',
    label: 'Plan a task with an agent',
    draft: 'Turn the work below into a task with a contract. Follow .agents/tasks/README.md: write its CONTRACT.md with the files it may write and its acceptance checks, then stop for my review before building it.\n\nThe work: ',
  },
  decisions: {
    what: 'A decision records a choice that is settled, why, and what would make you reopen it.',
    label: 'Record a decision with an agent',
    draft: 'Record the decision below. Follow .agents/decisions/README.md and start from .agents/decisions/_TEMPLATE.md: what was decided, why, the options left out, and the condition that would reopen it.\n\nThe decision: ',
  },
  handoffs: {
    what: 'A handoff passes unfinished work to the next chat or agent, so nothing is lost between them.',
    label: 'Hand off work with an agent',
    draft: 'Write a handoff stream for the work below, following .agents/handoff/README.md: one file for this stream with what is waiting, on whom, and the next step.\n\nThe work: ',
  },
  lessons: {
    what: 'A lesson is what was learned about a technology or a pattern, read once by an agent new to it.',
    label: 'Write a lesson with an agent',
    draft: 'Write a lesson chapter under .agents/learn/ about the subject below: what to know before touching it in this repository, the traps, and where it is used.\n\nThe subject: ',
  },
  more: null,
};

export function AskAgent({ tab, desk, specs }: { tab: Tab; desk: Desk; specs: number }) {
  const ask = ASK[tab];
  if (!ask) return null;
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-panel border border-rule px-4 py-3">
      <p className="min-w-0 flex-[1_1_18rem] text-body text-muted">{ask.what}</p>
      <SessionButton desk={desk} draft={ask.draft}>{ask.label}</SessionButton>
      {tab === 'specs' && <FromPrd desk={desk} specs={specs} />}
    </div>
  );
}
