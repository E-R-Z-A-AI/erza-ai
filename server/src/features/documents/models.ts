import fs from 'node:fs';
import type { Config } from '../../shared/config.ts';
import { hostOf } from '../../shared/place.ts';

// The app's model meter: daily cap, call log and health for every model call, documents included.
export type Metered = <T>(call: { category: 'embeddings'; adapter: string; host: string; bytes: number; provider: string }, work: () => Promise<T>) => Promise<T>;
const unmetered: Metered = (_call, work) => work();

// bge-m3 through Ollama's /api/embed; its vectors come back normalised.
export class DocumentEmbedder {
  private readonly config: Config;
  private readonly metered: Metered;

  constructor(config: Config, metered: Metered = unmetered) { this.config = config; this.metered = metered; }

  get id(): string { return this.config.documentsEmbedModel; }

  async embed(texts: string[]): Promise<number[][]> {
    const out: number[][] = [];
    for (let i = 0; i < texts.length; i += this.config.documentsEmbedBatch) {
      const body = JSON.stringify({ model: this.config.documentsEmbedModel, input: texts.slice(i, i + this.config.documentsEmbedBatch), truncate: true });
      const call = { category: 'embeddings' as const, adapter: 'ollama', host: hostOf(this.config.documentsEmbedUrl) ?? this.config.documentsEmbedUrl, bytes: body.length, provider: 'documents' };
      out.push(...await this.metered(call, async () => {
        const res = await fetch(new URL('/api/embed', this.config.documentsEmbedUrl), {
          method: 'POST', headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(this.config.documentsEmbedTimeoutMs), body,
        });
        const data = await res.json().catch(() => null) as { embeddings?: number[][]; error?: string } | null;
        if (!res.ok || !data?.embeddings) throw new Error(`Ollama embedding with ${this.config.documentsEmbedModel} failed: ${data?.error ?? res.status}`);
        return data.embeddings;
      }));
    }
    return out;
  }
}

type Scorer = (query: string, texts: string[]) => Promise<number[]>;

// A cross-encoder reads the question and each passage together; loaded once, on first use, from ERZA's models folder.
export class DocumentReranker {
  private readonly config: Config;
  private loading: Promise<Scorer> | null = null;
  // Where it runs once loaded, such as "dml fp16".
  device: string | null = null;

  private readonly metered: Metered;

  constructor(config: Config, metered: Metered = unmetered) { this.config = config; this.metered = metered; }

  get id(): string { return this.config.documentsRerankModel; }

  private load(): Promise<Scorer> {
    this.loading ??= (async () => {
      const t = await import('@huggingface/transformers');
      fs.mkdirSync(this.config.documentsModelsDir, { recursive: true });
      t.env.cacheDir = this.config.documentsModelsDir;
      const tokenizer = await t.AutoTokenizer.from_pretrained(this.config.documentsRerankModel);
      const asked = this.config.documentsRerankDevice;
      const devices = asked === 'auto' ? (process.platform === 'win32' ? ['dml', 'cpu'] : ['cpu']) : [asked];
      let model: Awaited<ReturnType<typeof t.AutoModelForSequenceClassification.from_pretrained>> | null = null;
      let failure: unknown = null;
      for (const device of devices) {
        const dtype = this.config.documentsRerankDtype === 'auto' ? (device === 'cpu' ? 'q8' : 'fp16') : this.config.documentsRerankDtype;
        try { model = await t.AutoModelForSequenceClassification.from_pretrained(this.config.documentsRerankModel, { dtype: dtype as 'q8', device: device as 'cpu' }); this.device = `${device} ${dtype}`; break; } catch (error) { failure = error; }
      }
      if (!model) throw failure instanceof Error ? failure : new Error('The cross-encoder could not be loaded.');
      return async (query: string, texts: string[]) => {
        // One fixed shape: on DirectML every new input length is compiled again, which took seconds per question.
        const inputs = tokenizer(new Array(texts.length).fill(query), { text_pair: texts, padding: 'max_length', truncation: true, max_length: this.config.documentsRerankTokens });
        const { logits } = await model!(inputs) as { logits: { tolist: () => number[][] } };
        return logits.tolist().map((row) => row[0]);
      };
    })().catch((error: unknown) => { this.loading = null; throw error; });
    return this.loading;
  }

  async score(query: string, texts: string[]): Promise<number[]> {
    if (!texts.length) return [];
    const clipped = texts.map((t) => t.slice(0, this.config.documentsRerankChars));
    const scorer = await this.load();
    return this.metered({ category: 'embeddings', adapter: 'transformers', host: 'this computer', bytes: clipped.reduce((n, t) => n + t.length, query.length), provider: 'documents-rerank' }, () => scorer(query, clipped));
  }
}
