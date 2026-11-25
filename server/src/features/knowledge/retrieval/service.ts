import type { KnowledgeSearchResponse } from '../../../../../contracts/api.ts';
import type { Config } from '../../../shared/config.ts';
import type { SessionActivity } from '../../artifacts/index.ts';
import type { KnowledgeMap } from '../map/service.ts';
import type { KnowledgeSearch, SearchProject } from '../search/service.ts';
import { expander } from './expand.ts';

// Every knowledge question goes through here: the project's strategy (or the configured default) picks plain
// routing or routing widened along the map's imports and links.
export class KnowledgeRetrieval {
  private readonly config: Config;
  private readonly search: KnowledgeSearch;
  private readonly map: KnowledgeMap;

  constructor(config: Config, search: KnowledgeSearch, map: KnowledgeMap) {
    this.config = config;
    this.search = search;
    this.map = map;
  }

  async ask(project: SearchProject, query: string, limit: number, sessions: SessionActivity[], asIs = false): Promise<KnowledgeSearchResponse> {
    const strategy = project.retrieval ?? this.config.knowledgeStrategy;
    if (strategy === 'routing') return this.search.search(project, query, limit, sessions, { asIs });
    const graph = await this.map.graphOf(project);
    const c = this.config;
    return this.search.search(project, query, limit, sessions, { asIs, strategy, expand: expander(graph, { seeds: c.knowledgeGraphSeeds, depth: c.knowledgeGraphDepth, decay: c.knowledgeGraphDecay, maxDegree: c.knowledgeGraphMaxDegree }) });
  }
}
