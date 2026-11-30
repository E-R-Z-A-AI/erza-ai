import type { SetupLanguage } from '../../../contracts/api.ts';

// The words a new person reads first, in the language they chose in setup; the rest of the app is not translated yet.
const EN = {
  ask: 'What can I do for you?',
  how: 'Ask a question or hand me a task. I check with you before anything risky.',
  askBox: 'Ask ERZA anything…',
  examplesLabel: 'Things you can ask',
  folder: { label: 'Summarize a folder', task: 'Read this folder and summarize what is in it, in a few lines. Change nothing.' },
  week: { label: 'Plan my week', task: 'Help me plan my week. Ask me what is on it first.' },
  code: { label: 'Fix something in my code', task: 'Help me fix something in this code. Ask me what is wrong first.' },
  whichFolder: 'Which folder should ERZA work in?',
  yourProjects: 'Your projects',
  work: 'What should we work on?',
  describe: 'Describe a task or ask a question',
  running: 'Running now',
  needsYou: 'Needs you',
  details: 'Details',
  sample: 'Try the sample project',
};
export type FirstUseWords = typeof EN;

const AR: FirstUseWords = {
  ask: 'كيف أساعدك؟',
  how: 'اسألني أو أعطني مهمة. أستأذنك قبل أي خطوة فيها خطر.',
  askBox: 'اسأل ERZA أي شيء…',
  examplesLabel: 'أمثلة لما يمكنك طلبه',
  folder: { label: 'لخّص مجلداً', task: 'اقرأ هذا المجلد ولخّص ما فيه في أسطر قليلة. لا تغيّر شيئاً.' },
  week: { label: 'خطّط أسبوعي', task: 'ساعدني في تخطيط أسبوعي. اسألني أولاً عمّا فيه.' },
  code: { label: 'أصلح شيئاً في الكود', task: 'ساعدني في إصلاح شيء في هذا الكود. اسألني أولاً ما المشكلة.' },
  whichFolder: 'في أي مجلد تعمل ERZA؟',
  yourProjects: 'مشاريعك',
  work: 'على ماذا نعمل؟',
  describe: 'صف مهمة أو اطرح سؤالاً',
  running: 'يعمل الآن',
  needsYou: 'يحتاج إليك',
  details: 'التفاصيل',
  sample: 'جرّب المشروع التجريبي',
};

export const firstUseWords = (language: SetupLanguage): FirstUseWords => (language === 'ar' ? AR : EN);
