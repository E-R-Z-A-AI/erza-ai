import type { Config } from '../../../shared/config.ts';
import type { ModelServices } from '../../models/index.ts';
import { LANE, type ModelLane } from './lane.ts';
import { IndexStore } from './store.ts';
import { VectorStore } from './vectors.ts';

// One job per project; progress lives in the index so it resumes, and after a failure it waits for a re-read.
export class EmbeddingJob {
  private readonly config: Config;
  private readonly models: Pick<ModelServices, 'embeddings'>;
  private readonly lane: ModelLane;
  private readonly running = new Map<string, Promise<void>>();

  constructor(config: Config, models: Pick<ModelServices, 'embeddings'>, lane: ModelLane) {
    this.config = config;
    this.models = models;
    this.lane = lane;
  }

  idle(projectId: string): Promise<void> { return this.running.get(projectId) ?? Promise.resolve(); }

  kick(projectId: string, retry: boolean): void {
    if (this.running.has(projectId) || !this.models.embeddings()) return;
    this.running.set(projectId, this.run(projectId, retry).catch(() => undefined).finally(() => this.running.delete(projectId)));
  }

  private vectors<T>(projectId: string, run: (vectors: VectorStore) => T): T | null {
    return IndexStore.ifExists(this.config.dataDir, projectId, (store) => run(new VectorStore(store)));
  }

  private async run(projectId: string, retry: boolean): Promise<void> {
    for (;;) {
      const service = this.models.embeddings();
      if (!service) return;
      const batch = this.vectors(projectId, (v) => {
        const note = v.note();
        if (!retry && note?.service === service.id && note.error) return [];
        return v.pending(service.id, this.config.knowledgeEmbedBatch, this.config.knowledgeEmbedCode, { chars: this.config.knowledgeEmbedFileChars, symbols: this.config.knowledgeSymbolsMax });
      });
      if (!batch?.length) return;
      try {
        // The time limit starts when the batch does, not while it waits its turn.
        const vectors = await this.lane.run(LANE.embed, () => service.embed(batch.map((p) => p.embed), 'document', AbortSignal.timeout(this.config.knowledgeEmbedTimeoutMs)));
        if (vectors.length !== batch.length || vectors.some((v) => v.length !== service.dimensions)) throw new Error(`expected ${batch.length} vectors of ${service.dimensions} dimensions`);
        this.vectors(projectId, (v) => {
          v.put(service.id, batch.map((p, i) => ({ id: p.id, text: p.text, vector: vectors[i], summary: p.summary })));
          v.setNote({ service: service.id, error: null });
        });
      } catch (error) {
        this.vectors(projectId, (v) => v.setNote({ service: service.id, error: (error as Error).message }));
        return;
      }
      await new Promise<void>((resolve) => setImmediate(resolve));
    }
  }
}
