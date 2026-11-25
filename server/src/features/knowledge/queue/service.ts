import type { KnowledgeQueueState } from '../../../../../contracts/api.ts';
import { SerialQueue } from '../../../shared/serial-queue.ts';
import type { KnowledgeSearch, SearchProject } from '../search/service.ts';

// Projects are indexed one at a time, in the order asked; asking again for one already waiting or running changes nothing.
export class IndexQueue {
  private readonly search: KnowledgeSearch;
  private readonly queue = new SerialQueue({ dedupe: 'all', onError: () => { /* the folder is gone or unreadable: the next one goes on */ } });

  constructor(search: KnowledgeSearch) { this.search = search; }

  enqueue(project: SearchProject): boolean { return this.queue.add(project.id, () => this.search.reindex(project, true)); }

  forget(projectId: string): void { this.queue.remove(projectId); }

  // Brings existing indexes up to date one project at a time, so the first question after a start does not pay for it.
  async warm(projects: SearchProject[]): Promise<void> {
    for (const p of projects) {
      await this.idle();
      try { await this.search.ready(p, true); } catch { /* the folder is gone or unreadable: the next one goes on */ }
    }
  }

  state(): KnowledgeQueueState { return this.queue.state(); }

  idle(): Promise<void> { return this.queue.idle(); }
}
