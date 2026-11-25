import type { SessionStage } from '../../../../../contracts/api.ts';
import type { ChatMessage } from '../../models/index.ts';

export interface IntentCandidate { name: string; description: string; worksWith?: string[] }
interface Example { task: string; stage: SessionStage | null; candidates: IntentCandidate[]; reply: { needed: boolean; skills: string[]; reason: string } }

const c = (name: string, description: string, worksWith?: string[]): IntentCandidate => ({ name, description, worksWith });

// Invented cases, one per rule; none is taken from an evaluation set.
const EXAMPLES: Example[] = [
  {
    task: 'كم عدد الطلبات اللي وصلتنا الشهر الماضي حسب ملف المبيعات؟', stage: null,
    candidates: [c('xlsx', 'Create, edit and format Excel workbooks with formulas and charts.'), c('data-analysis', 'Plan and run a statistical analysis of a dataset.')],
    reply: { needed: false, skills: [], reason: 'A question about a figure in the person\'s own file; reading it needs no skill.' },
  },
  {
    task: 'Add a dark mode toggle to the settings page of our React app and make sure it works with the keyboard.', stage: 'build',
    candidates: [c('react-best-practices', 'Patterns for writing and refactoring React components.'), c('accessibility', 'Audit and improve keyboard and screen reader support (WCAG).'), c('seo-audit', 'Full website SEO audit.')],
    reply: { needed: true, skills: ['react-best-practices', 'accessibility'], reason: 'A React change with an explicit keyboard-accessibility requirement.' },
  },
  {
    task: 'شو الفرق بين Playwright و Cypress؟ explain briefly', stage: 'explore',
    candidates: [c('webapp-testing', 'Write and run browser tests for a web app with Playwright.'), c('tdd', 'Test-driven development loop.')],
    reply: { needed: false, skills: [], reason: 'Asks about two tools; it does not ask to write or run tests.' },
  },
  {
    task: 'Turn our quarterly numbers into a five-slide deck with two charts for the board.', stage: 'write',
    candidates: [c('pptx', 'Create and edit PowerPoint decks.', ['dataviz']), c('dataviz', 'Design clear, accessible charts.'), c('pdf', 'Read, fill and merge PDF files.')],
    reply: { needed: true, skills: ['pptx', 'dataviz'], reason: 'A deck whose charts are part of the ask; pptx works with dataviz for them.' },
  },
  {
    task: 'بدي landing page للمتجر بالعربي، RTL ومرتبة على الموبايل', stage: 'build',
    candidates: [c('arabic-design', 'Render Arabic text and RTL layouts correctly in web UI.'), c('frontend-design', 'Distinctive visual design for new web UI.'), c('seo-plan', 'Plan an SEO strategy for a site.')],
    reply: { needed: true, skills: ['arabic-design', 'frontend-design'], reason: 'Building an Arabic RTL page needs RTL handling and page design; SEO was not asked for.' },
  },
];

function userTurn(task: string, stage: SessionStage | null, candidates: IntentCandidate[], descriptionChars: number): string {
  const list = candidates.map((k) => `- ${k.name}: ${k.description.replace(/\s+/g, ' ').slice(0, descriptionChars)}${k.worksWith?.length ? ` (works with: ${k.worksWith.join(', ')})` : ''}`).join('\n');
  return `Candidate skills:\n${list}\n\nStage: ${stage ?? 'not stated'}\n\n<task>\n${task}\n</task>`;
}

export function intentMessages(system: string, task: string, stage: SessionStage | null, candidates: IntentCandidate[], descriptionChars: number): ChatMessage[] {
  return [
    { role: 'system', content: system },
    ...EXAMPLES.flatMap((e): ChatMessage[] => [{ role: 'user', content: userTurn(e.task, e.stage, e.candidates, descriptionChars) }, { role: 'assistant', content: JSON.stringify(e.reply) }]),
    { role: 'user', content: userTurn(task, stage, candidates, descriptionChars) },
  ];
}

export const intentSchema = (names: string[], max: number): Record<string, unknown> => ({
  type: 'object',
  properties: { needed: { type: 'boolean' }, skills: { type: 'array', items: { type: 'string', enum: names }, maxItems: max }, reason: { type: 'string' } },
  required: ['needed', 'skills', 'reason'], additionalProperties: false,
});
