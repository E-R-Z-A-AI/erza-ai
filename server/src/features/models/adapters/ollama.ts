import type { AdapterDef } from './adapter.ts';
import { CUT_OFF, withoutThinking } from './chat.ts';
import { fit } from './vectors.ts';

interface Embed { embeddings: number[][] }
interface Chat { message?: { content?: string }; done_reason?: string }

// docs.ollama.com/api/chat: format takes a JSON schema; think: false asks a thinking model for no trace.
// docs.ollama.com/faq: keep_alive keeps the model loaded between calls; a request with only the model name loads it.

export const ollama: AdapterDef = {
  needsModel: true,
  probe: '/api/version',
  build: {
    embeddings: (g) => {
      const dimensions = g.settings.dimensions ?? 0;
      return {
          id: `${g.id}:${dimensions}`,
          dimensions,
          async embed(texts, purpose, signal) {
            const input = purpose === 'query' ? texts.map((t) => g.settings.queryPrefix + t) : texts;
            const body = await g.json<Embed>('/api/embed', { model: g.settings.model, input, dimensions }, signal);
            return body.embeddings.map((v) => fit(v, dimensions));
          },
      };
    },
    ocr: (g) => {
      // Ollama's chat takes images only; a PDF listed as accepted is ignored here.
      const accepts = g.settings.accepts.filter((m) => m.startsWith('image/'));
      return {
          id: g.id,
          accepts,
          async toMarkdown(file, signal) {
            const data = await g.read(file, accepts);
            const body = await g.json<Chat>('/api/chat', { model: g.settings.model, stream: false, messages: [{ role: 'user', content: g.ocrPrompt, images: [data.toString('base64')] }] }, signal);
            return body.message?.content ?? '';
          },
      };
    },
    chat: (g) => {
      const keepAlive = g.chat.keepAlive === null ? {} : { keep_alive: g.chat.keepAlive };
      // Every call asks for the same window: Ollama reloads the whole model when num_ctx changes between calls.
      const context = g.chat.contextTokens ? { num_ctx: g.chat.contextTokens } : {};
      return {
        id: g.id,
        async warm(signal) { await g.json<Chat>('/api/chat', { model: g.settings.model, ...keepAlive, options: context }, signal); },
        async complete(messages, options = {}) {
          const body = await g.json<Chat>('/api/chat', {
            model: g.settings.model, stream: false, think: false, messages, ...keepAlive,
            ...(options.json ? { format: options.json } : {}),
            options: { temperature: g.chat.temperature, num_predict: options.maxTokens ?? g.chat.maxTokens, ...context },
          }, options.signal);
          if (options.whole && body.done_reason === 'length') throw new Error(CUT_OFF);
          return withoutThinking(body.message?.content ?? '');
        },
      };
    },
  },
};
