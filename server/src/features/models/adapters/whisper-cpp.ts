import path from 'node:path';
import type { AdapterDef } from './adapter.ts';
import { fromVerbose, type VerboseTranscript } from './transcript.ts';

// The whisper.cpp server loads its model at start, so no model name is sent.
export const whisperCpp: AdapterDef = {
  needsModel: false,
  probe: '/',
  build: {
    transcription: (g) => ({
      id: g.id,
      accepts: g.settings.accepts,
      async transcribe(file, signal, options) {
        const audio = await g.blob(file, g.settings.accepts);
        const form = new FormData();
        form.set('file', audio, path.basename(file.path));
        form.set('response_format', 'verbose_json');
        if (options?.language && options.language !== 'auto') form.set('language', options.language);
        if (options?.prompt) form.set('prompt', options.prompt);
        if (g.settings.diarize === 'whisper-cpp' && options?.diarize !== false) form.set('diarize', 'true');
        return fromVerbose(await g.form<VerboseTranscript>('/inference', form, audio.size, signal));
      },
    }),
  },
};
