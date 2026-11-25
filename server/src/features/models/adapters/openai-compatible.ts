import path from 'node:path';
import type { AdapterDef } from './adapter.ts';
import type { ChatMessage } from '../types.ts';
import { CUT_OFF, strictSchema, withoutThinking } from './chat.ts';
import { fromVerbose, type VerboseTranscript } from './transcript.ts';
import { fit } from './vectors.ts';

interface Embeddings { data: { embedding: number[]; index: number }[] }
interface Chat { choices: { message: { content: string | null }; finish_reason?: string }[] }

// The OpenAI API shape that many servers copy; the base URL includes the version segment, e.g. …/v1.
export const openaiCompatible: AdapterDef = {
  needsModel: true,
  probe: '/models',
  build: {
    embeddings: (g) => {
      const dimensions = g.settings.dimensions ?? 0;
      return {
        id: `${g.id}:${dimensions}`,
        dimensions,
        async embed(texts, purpose, signal) {
          const input = purpose === 'query' ? texts.map((t) => g.settings.queryPrefix + t) : texts;
          const body = await g.json<Embeddings>('/embeddings', { model: g.settings.model, input, dimensions, encoding_format: 'float' }, signal);
          return [...body.data].sort((a, b) => a.index - b.index).map((d) => fit(d.embedding, dimensions));
        },
      };
    },
    transcription: (g) => ({
      id: g.id,
      accepts: g.settings.accepts,
      async transcribe(file, signal, options) {
        const audio = await g.blob(file, g.settings.accepts);
        const form = new FormData();
        form.set('file', audio, path.basename(file.path));
        form.set('model', g.settings.model);
        if (options?.language && options.language !== 'auto') form.set('language', options.language);
        if (g.settings.diarize === 'openai-diarized-json' && options?.diarize !== false) {
          form.set('response_format', 'diarized_json');
          form.set('chunking_strategy', 'auto');
        } else form.set('response_format', 'verbose_json');
        return fromVerbose(await g.form<VerboseTranscript>('/audio/transcriptions', form, audio.size, signal));
      },
    }),
    ocr: (g) => ({
      id: g.id,
      accepts: g.settings.accepts,
      async toMarkdown(file, signal) {
        const data = await g.read(file, g.settings.accepts);
        const url = `data:${file.mime};base64,${data.toString('base64')}`;
        const part = file.mime === 'application/pdf'
          ? { type: 'file', file: { filename: path.basename(file.path), file_data: url } }
          : { type: 'image_url', image_url: { url } };
        const body = await g.json<Chat>('/chat/completions', { model: g.settings.model, messages: [{ role: 'user', content: [{ type: 'text', text: g.ocrPrompt }, part] }] }, signal);
        return body.choices[0]?.message.content ?? '';
      },
    }),
    // max_tokens, not max_completion_tokens: the compatible servers this targets (vLLM, llama.cpp, LM Studio, Ollama) take it.
    chat: (g) => {
      // Newer models refuse a temperature; once one says so, it is left out for the rest of this service's life.
      let sendTemperature = true;
      const ask = (messages: ChatMessage[], options: { json?: Record<string, unknown>; maxTokens?: number; signal?: AbortSignal }) => g.json<Chat>('/chat/completions', {
        model: g.settings.model, messages, ...(sendTemperature ? { temperature: g.chat.temperature } : {}), max_tokens: options.maxTokens ?? g.chat.maxTokens,
        ...(options.json ? { response_format: { type: 'json_schema', json_schema: { name: 'reply', schema: strictSchema(options.json), strict: true } } } : {}),
      }, options.signal);
      return {
        id: g.id,
        async complete(messages, options = {}) {
          const body = await ask(messages, options).catch((e: Error) => {
            if (!sendTemperature || !/temperature/i.test(e.message)) throw e;
            sendTemperature = false;
            return ask(messages, options);
          });
          if (options.whole && body.choices[0]?.finish_reason === 'length') throw new Error(CUT_OFF);
          return withoutThinking(body.choices[0]?.message.content ?? '');
        },
      };
    },

  },
};
