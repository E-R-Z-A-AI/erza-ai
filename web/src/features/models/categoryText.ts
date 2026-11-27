import type { ModelCategory } from '../../../../contracts/api.ts';

// plain: what it does, as the person would name it; title: the technical term, kept beside it.
export const CATEGORY_TEXT: Record<ModelCategory, { plain: string; title: string; line: string; test: (sample: boolean) => string; optional?: string }> = {
  embeddings: { plain: 'Search by meaning', title: 'Embeddings', line: 'Lets Knowledge search by meaning, and across Arabic and English.', test: () => 'Turns the word "hello" into numbers once, to check it answers.' },
  transcription: { plain: 'Recordings to text', title: 'Transcription', line: 'Turns recordings into text with timestamps, so what was said can be searched.', test: (sample) => (sample ? 'Sends your test sample once and checks the text that comes back.' : 'Checks that the service answers. No file is sent.') },
  ocr: { plain: 'Text from scans', title: 'OCR', line: 'Reads the text in scans, photos and PDFs, so they can be searched like any document.', test: (sample) => (sample ? 'Sends your test sample once and checks the text that comes back.' : 'Checks that the service answers. No file is sent.') },
  chat: { plain: 'Quick assistant', title: 'Chat', line: 'Lets the quick assistant decide what you asked for, and answer short questions from your memory and knowledge.', test: () => 'Asks it to reply with one word, to check it answers.' },
  decisions: { plain: 'Typed decisions', title: 'System One (Jev, Laya)', line: 'Answers typed questions about a text, a choice, a yes/no probability or a score, so features can decide in code.', test: () => 'Asks one yes/no question about a fixed sentence, to check it answers.', optional: 'Optional. Nothing in ERZA asks for typed decisions yet; set it up only if you have a TypeSafe key for Jev or run Laya on this computer.' },
};
