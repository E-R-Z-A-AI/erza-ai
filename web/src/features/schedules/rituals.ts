// Ready-made rhythms a new schedule can start from; each only fills the form, and the person edits it before saving.
export interface Ritual { label: string; title: string; at: string; days: number[]; prompt: string }

const WEEKDAYS = [1, 2, 3, 4, 5];

export const RITUALS: Ritual[] = [
  {
    label: 'Morning brief', title: 'Morning brief', at: '08:00', days: WEEKDAYS,
    prompt: 'Read this project\'s open items, the notes and files changed since yesterday, and the git log since yesterday. Write me a brief under 200 words: what needs my attention today, most urgent first, then the one thing you would do first and why. Say plainly if nothing changed.',
  },
  {
    label: 'End-of-day review', title: 'End-of-day review', at: '18:00', days: WEEKDAYS,
    prompt: 'Review what changed in this project today: the git log and diff since this morning and the notes changed. Write under 200 words: what moved, what is unfinished, anything that broke or was left failing, and the first step for tomorrow.',
  },
  {
    label: 'Weekly review', title: 'Weekly review', at: '16:00', days: [5],
    prompt: 'Review this week in this project: what was finished, what slipped, open items older than a week, and decisions made. End with at most three priorities for next week, each with why now. Under 300 words; facts only, and say what you could not check.',
  },
];
