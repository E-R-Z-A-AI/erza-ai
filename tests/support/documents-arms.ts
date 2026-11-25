import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ArtifactIndex } from '../../server/src/features/artifacts/index.ts';
import { DocumentIndex, type SearchMode } from '../../server/src/features/documents/index.ts';
import { KnowledgeSearch } from '../../server/src/features/knowledge/search/service.ts';
import { ModelServices } from '../../server/src/features/models/index.ts';
import { loadConfig, type Config } from '../../server/src/shared/config.ts';
import { Store } from '../../server/src/shared/store.ts';
import { NO_MODELS, OLLAMA } from './context-bench-arms.ts';

export interface Found { path: string; page: number | null }
export type Arm = { name: string; prepare: () => Promise<void>; ask: (q: string) => Promise<Found[]> };
export interface BenchProject { id: string; name: string; path: string; kind: 'general' }

export function createArms(live: Config, project: BenchProject, K: number, only?: string) {
  function erzaArm(name: string, embeddings: boolean): Arm {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), `acc-docbench-${name.replace(/\W/g, '')}-`));
    const config = loadConfig({ ACC_DATA_DIR: dataDir, ACC_MODEL_CALLS_PER_DAY: '100000000', ACC_MODEL_TIMEOUT_MS: '600000', ACC_KNOWLEDGE_EMBED_TIMEOUT_MS: '600000', ...(embeddings ? OLLAMA : {}) });
    const search = new KnowledgeSearch(config, new ArtifactIndex(config), embeddings ? new ModelServices(config, new Store(dataDir), () => {}) : NO_MODELS);
    return {
      name,
      prepare: async () => {
        await search.reindex(project);
        if (embeddings) for (let i = 0; i < 600; i++) { const s = search.state(project.id).semantic; if (s && (s.vectors >= s.passages || s.error)) break; await new Promise((r) => setTimeout(r, 1000)); }
      },
      ask: async (q) => (await search.search(project, q, K * 3, [])).hits.map((h) => ({ path: h.path, page: Number(/page (\d+)/.exec(h.location ?? '')?.[1]) || null })),
    };
  }

  function lanceArm(name: string, mode: SearchMode, index: DocumentIndex): Arm {
    return { name, prepare: async () => {}, ask: async (q) => (await index.search([project], q, K * 3, mode)).hits.map((h) => ({ path: h.path, page: h.page })) };
  }

  const docData = fs.mkdtempSync(path.join(os.tmpdir(), 'acc-docbench-lance-'));
  // The cross-encoder is off by default; its arms switch it on.
  const docConfig = loadConfig({ ...process.env, ACC_DATA_DIR: docData, ACC_DOCUMENTS_MODELS_DIR: live.documentsModelsDir, ACC_DOCUMENTS_RERANK: '1' });
  const docModels = new ModelServices(docConfig, new Store(docData), () => {});
  const docIndex = new DocumentIndex(docConfig, (root) => new ArtifactIndex(docConfig).files(root).files, () => docModels.chat());
  // The same index folder read with other reranker settings; each loads its own copy of the cross-encoder.
  const variant = (env: Record<string, string>) => {
    const c = loadConfig({ ...process.env, ACC_DATA_DIR: docData, ACC_DOCUMENTS_MODELS_DIR: live.documentsModelsDir, ACC_DOCUMENTS_DIR: docConfig.documentsDir, ACC_DOCUMENTS_RERANK: '1', ...env });
    return new DocumentIndex(c, (root) => new ArtifactIndex(c).files(root).files, () => null);
  };
  // The cross-encoder's order and the hybrid order joined by reciprocal rank, instead of the first replacing the second.
  function blendArm(name: string, index: DocumentIndex): Arm {
    const key = (h: { path: string; page: number | null; text: string }) => `${h.path}#${h.page}#${h.text.slice(0, 80)}`;
    return {
      name, prepare: async () => {},
      ask: async (q) => {
        const hybrid = (await index.search([project], q, K * 3, { words: true, meaning: true, rerank: false })).hits;
        const reranked = (await index.search([project], q, K * 3, { words: true, meaning: true, rerank: true })).hits;
        const score = new Map<string, { h: (typeof hybrid)[number]; s: number }>();
        for (const list of [hybrid, reranked]) list.forEach((h, i) => { const k = key(h); score.set(k, { h, s: (score.get(k)?.s ?? 0) + 1 / (60 + i + 1) }); });
        return [...score.values()].sort((a, b) => b.s - a.s).map(({ h }) => ({ path: h.path, page: h.page }));
      },
    };
  }
  const arms: Arm[] = [
    erzaArm('before: ERZA words', false),
    erzaArm('before: ERZA words + qwen3-embedding (live setting)', true),
    lanceArm('LanceDB words (n-gram BM25)', { words: true, meaning: false, rerank: false }, docIndex),
    lanceArm('LanceDB bge-m3', { words: false, meaning: true, rerank: false }, docIndex),
    lanceArm('LanceDB hybrid (RRF)', { words: true, meaning: true, rerank: false }, docIndex),
    lanceArm('after: LanceDB hybrid + bge-reranker-v2-m3', { words: true, meaning: true, rerank: true }, docIndex),
    lanceArm('reranker variant: pool 10', { words: true, meaning: true, rerank: true }, variant({ ACC_DOCUMENTS_RERANK_POOL: '10' })),
    lanceArm('reranker variant: cpu q8', { words: true, meaning: true, rerank: true }, variant({ ACC_DOCUMENTS_RERANK_DEVICE: 'cpu' })),
    blendArm('reranker variant: fused with hybrid order (RRF)', docIndex),
  ].filter((a) => !only || only.split(',').some((w) => a.name.includes(w)));
  return { arms, docIndex, docModels };
}

