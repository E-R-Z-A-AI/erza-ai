import { Details } from '../../../shared/ui.tsx';

const WHEN = [
  'Your work is split into cards on the Board, each with a clear goal and how you will know it is done.',
  'You want the agents to build those cards while you only review and merge.',
  'For a single question or a quick change, a chat is simpler.',
];

const BEFORE = [
  'The project is added in ERZA and its folder is a git repository.',
  'You have a persona that builds and one that reviews, each with a model (Personas).',
  'Each card has a clear title and what done means; a card that must wait for another says so.',
  'The agents ask before they write files or run commands unless you allow that for this project in Permissions; answer them in the Inbox.',
];

const STEPS = [
  { title: 'Make it once', text: 'Workflows → Start from a template → “AI SDLC: build the ready cards”, then choose this project and the two personas. To reuse a workflow you already have, press “Use a workflow here” above.' },
  { title: 'Publish both drafts', text: 'Open each in the editor and publish: the one for each card first, then the loop.' },
  { title: 'Get the cards ready', text: 'On the Board, move the cards you want built to To do.' },
  { title: 'Run', text: 'Press Run on the loop in this section. Only cards in To do whose waiting cards are done are taken.' },
  { title: 'While it runs', text: 'Each card shows its progress under the loop. Questions and approvals arrive in the Inbox. A card the agents cannot finish goes to Blocked with the reason.' },
  { title: 'When it finishes', text: 'Reviewed cards are In review with their report, and their work is merged into the run branch. Check that branch, merge it into your own, and mark the cards Done.' },
];

// The whole use of a project workflow in order: when it fits, what must be true first, then each step and what is left to the person.
export function WorkflowGuide({ open }: { open?: boolean }) {
  return (
    <Details label="Guide: build cards with a workflow, step by step" {...(open !== undefined ? { open } : {})}>
      <div data-workflow-guide className="space-y-4 text-note">
        <section aria-label="When to use it" className="space-y-1">
          <h4 className="font-medium text-ink">When to use it</h4>
          <ul className="list-disc space-y-0.5 ps-5 text-muted">{WHEN.map((t) => <li key={t}>{t}</li>)}</ul>
        </section>
        <section aria-label="Before you start" className="space-y-1">
          <h4 className="font-medium text-ink">Before you start</h4>
          <ul className="list-disc space-y-0.5 ps-5 text-muted">{BEFORE.map((t) => <li key={t}>{t}</li>)}</ul>
        </section>
        <section aria-label="Step by step" className="space-y-1">
          <h4 className="font-medium text-ink">Step by step</h4>
          <ol className="list-decimal space-y-1 ps-5">
            {STEPS.map((s) => <li key={s.title}><span className="font-medium text-ink">{s.title}.</span> <span className="text-muted">{s.text}</span></li>)}
          </ol>
        </section>
      </div>
    </Details>
  );
}
