import path from 'node:path';
import type { ModelCategory, ModelSettings } from '../../../../contracts/api.ts';
import type { ServiceOf } from './adapters/index.ts';

const SAMPLE_TYPES: Record<string, string> = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.pdf': 'application/pdf',
  '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.mp4': 'audio/mp4', '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.webm': 'audio/webm', '.flac': 'audio/flac',
};

const sampleOf = (s: ModelSettings) => ({ path: s.sample, mime: SAMPLE_TYPES[path.extname(s.sample).toLowerCase()] ?? '' });

export interface CategoryDef<C extends ModelCategory> {
  sends: string;
  needs: (s: ModelSettings) => string | null;
  // A test never sends a personal file: one word for embeddings; for files, the configured sample or nothing.
  test: (service: ServiceOf[C], s: ModelSettings, reach: () => Promise<void>) => Promise<string>;
}

export const CATEGORIES: { [C in ModelCategory]: CategoryDef<C> } = {
  embeddings: {
    sends: 'Text passages from the files Knowledge indexes, your search queries, and the task text for skill suggestions.',
    needs: (s) => (s.dimensions ? null : 'Set the vector size (dimensions).'),
    test: async (service) => {
      const [vector] = await service.embed(['hello'], 'query');
      return `Embedded one word into ${vector?.length ?? 0} numbers.`;
    },
  },
  transcription: {
    sends: 'The full contents of each audio file you transcribe.',
    needs: (s) => (s.accepts.length ? null : 'List at least one accepted file type.'),
    test: async (service, s, reach) => {
      if (!s.sample) { await reach(); return 'The endpoint answered. No file was sent.'; }
      const { segments } = await service.transcribe(sampleOf(s));
      return `Transcribed the sample into ${segments.length} segments.`;
    },
  },
  ocr: {
    sends: 'The full contents of each image or document you read as text.',
    needs: (s) => (s.accepts.length ? null : 'List at least one accepted file type.'),
    test: async (service, s, reach) => {
      if (!s.sample) { await reach(); return 'The endpoint answered. No file was sent.'; }
      const markdown = await service.toMarkdown(sampleOf(s));
      return `Read the sample into ${markdown.length} characters of Markdown.`;
    },
  },
  chat: {
    sends: [
      'What you ask the quick assistant, with the names of your projects, skills and schedules, and for an answer your memory and the knowledge passages it draws on.',
      'The task text for skill suggestions, including the unsent draft while you type once it is long enough and you pause (for a chat model on another computer, only when you turn that on beside the suggestions).',
      'The prompts of quick-assistant, scheduled and team-helper sessions, to choose their skills.',
      'Each finished turn, your request and the reply with secrets removed, to propose memories (for a chat model on another computer, only when you turn that on in Memory).',
      'The skills you merge, to draft the merged one.',
    ].join(' '),
    needs: () => null,
    test: async (service) => {
      const reply = await service.complete([{ role: 'user', content: 'Reply with the single word: ok' }], { maxTokens: 16 });
      return `Answered with ${reply.length} characters.`;
    },
  },
  decisions: {
    sends: 'The text, and the questions about it, of each typed decision a feature asks for.',
    needs: () => null,
    test: async (service) => {
      const answers = await service.ask({ sentence: 'The kettle is boiling.' }, { hot: { type: 'noul', instructions: 'Is the water in `sentence` hot?' } });
      const answer = answers.hot;
      if (answer?.type !== 'noul' || typeof answer.noul !== 'number') throw new Error('The answer had no probability.');
      return `Answered one yes/no question with probability ${answer.noul.toFixed(2)}.`;
    },
  },
};
