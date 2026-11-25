import fs from 'node:fs';
import type { EverythingHit, EverythingResponse } from '../../../../../contracts/api.ts';
import type { Config } from '../../../shared/config.ts';
import type { SessionActivity } from '../../artifacts/index.ts';
import type { KnowledgeRetrieval } from '../retrieval/service.ts';
import type { SearchProject } from '../search/service.ts';
import { IndexStore } from '../search/store.ts';

export type Searched = SearchProject & { name: string };

// One question across the index of every project. Each project answers through its own search (words first, meaning
// only where it has vectors and within the question timeout); hits merge by score, each project capped.
export class KnowledgeEverything {
  private readonly config: Config;
  private readonly retrieval: KnowledgeRetrieval;
  private readonly enqueue: (project: SearchProject) => void;

  constructor(config: Config, retrieval: KnowledgeRetrieval, enqueue: (project: SearchProject) => void) {
    this.config = config;
    this.retrieval = retrieval;
    this.enqueue = enqueue;
  }

  async search(projects: Searched[], query: string, sessionsOf: (projectId: string) => SessionActivity[], limit = this.config.knowledgeEverythingLimit): Promise<EverythingResponse> {
    const failed: EverythingResponse['failed'] = [];
    const per = this.config.knowledgeEverythingPerProject;
    const found = await Promise.all(projects.map(async (p): Promise<EverythingHit[]> => {
      if (!fs.existsSync(p.path)) { failed.push({ id: p.id, name: p.name, error: 'The folder no longer exists.' }); return []; }
      // A first index of a large folder takes minutes; one search does not wait for it.
      if (!IndexStore.exists(this.config.dataDir, p.id)) {
        this.enqueue(p);
        failed.push({ id: p.id, name: p.name, error: 'Not indexed yet; it is now waiting its turn to be indexed.' });
        return [];
      }
      try {
        const r = await this.retrieval.ask(p, query, per, sessionsOf(p.id), true);
        return r.hits.slice(0, per).map((h) => ({ projectId: p.id, projectName: p.name, path: h.path, location: h.location, snippet: h.snippet, score: h.score, ...(h.byMeaning && { byMeaning: true }) }));
      } catch (error) { failed.push({ id: p.id, name: p.name, error: (error as Error).message }); return []; }
    }));
    const hits = found.flat().sort((a, b) => b.score - a.score).slice(0, limit);
    const counts = new Map<string, number>();
    for (const h of hits) counts.set(h.projectId, (counts.get(h.projectId) ?? 0) + 1);
    return { query, hits, projects: projects.map((p) => ({ id: p.id, name: p.name, hits: counts.get(p.id) ?? 0 })), failed };
  }
}
