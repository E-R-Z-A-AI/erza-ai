import { interviewPrompt } from '../memory/index.ts';
import type { Starter } from '../sessions/index.ts';

// What only this level can do: each fills the message box, for the person to read before sending.
export function personalStarters(identityPath: string | null, hasProfile: boolean): Starter[] {
  return [
    { label: 'What did I work on this week, across everything?', prompt: 'What did I work on this week, across all my projects and here? Use recent_conversations, then give me one short paragraph per project: what moved, what is unfinished, and anything that went wrong.' },
    { label: 'What is waiting for me?', prompt: 'What is waiting for me across all my projects? Look at the open items with list_projects and at recent conversations that stopped, failed or ended with a question for me. List them most urgent first, each with its project.' },
    ...(identityPath ? [{ label: 'Tell ERZA about yourself', prompt: interviewPrompt(identityPath, hasProfile) }] : []),
    { label: 'Plan my week from what is still open', prompt: 'Plan my week from the open items of my projects (list_projects) and what I worked on lately (recent_conversations). Propose at most five things, with the project and why each one now. Where a piece of work belongs in a project, offer to hand it there with hand_to_project; do not start anything.' },
  ];
}
