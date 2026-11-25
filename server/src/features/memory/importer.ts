import type { MemoryImportPreview, MemoryImportStatus } from '../../../../contracts/api.ts';
import type { Audit } from '../../shared/audit.ts';
import type { Config } from '../../shared/config.ts';
import { HttpError } from '../../shared/http.ts';
import type { ParsedExport } from './import.ts';
import type { ProposalQueue } from './proposals.ts';
import { screened, screenedNote, type MemoryProposer } from './proposer.ts';

const IDLE: MemoryImportStatus = { state: 'idle', source: null, total: 0, read: 0, found: 0, error: null, reader: null };
const year = (ms: number) => (Number.isFinite(ms) ? new Date(ms).toISOString().slice(0, 4) : null);

// One import at a time, as a background job the person can watch and cancel; the parsed export is dropped when it ends.
export class MemoryImporter {
  private readonly config: Config;
  private readonly queue: ProposalQueue;
  private readonly proposer: MemoryProposer;
  private readonly audit: Audit;
  private job: MemoryImportStatus = IDLE;
  private abort: AbortController | null = null;

  constructor(deps: { config: Config; queue: ProposalQueue; proposer: MemoryProposer; audit?: Audit }) {
    this.config = deps.config;
    this.queue = deps.queue;
    this.proposer = deps.proposer;
    this.audit = deps.audit ?? (() => {});
  }

  status(): MemoryImportStatus { return { ...this.job }; }

  preview(parsed: ParsedExport): MemoryImportPreview {
    const times = parsed.conversations.flatMap((c) => (c.at ? [c.at] : []));
    return {
      source: parsed.source, conversations: parsed.conversations.length, from: year(times.reduce((a, b) => Math.min(a, b), Infinity)), to: year(times.reduce((a, b) => Math.max(a, b), -Infinity)),
      reader: this.proposer.reader(), room: this.room(), reading: Math.min(parsed.conversations.length, this.config.memoryImportMaxConversations),
    };
  }

  start(parsed: ParsedExport): MemoryImportStatus {
    if (this.job.state === 'running') throw new HttpError('An import is already running. Cancel it or wait for it to finish.', 409);
    if (this.room() <= 0) throw new HttpError('Review what is waiting first: the list of proposed memories is full.', 409);
    const chosen = parsed.conversations.slice(0, this.config.memoryImportMaxConversations);
    this.abort = new AbortController();
    this.job = { state: 'running', source: parsed.source, total: chosen.length, read: 0, found: 0, error: null, reader: this.proposer.reader() };
    void this.run(parsed.source, chosen, this.abort.signal);
    return this.status();
  }

  cancel(): MemoryImportStatus {
    this.abort?.abort();
    return this.status();
  }

  private room(): number {
    return Math.max(0, Math.min(this.config.memoryImportMaxProposals, this.config.memoryProposalQueue - this.queue.list().length));
  }

  private async run(source: ParsedExport['source'], chosen: ParsedExport['conversations'], signal: AbortSignal): Promise<void> {
    const job = this.job;
    const cap = this.room();
    const screen = screened();
    try {
      for (const c of chosen) {
        if (signal.aborted || job.found >= cap || this.config.memoryProposalQueue - this.queue.list().length <= 0) break;
        const said = [c.said.join('\n\n').slice(0, this.config.memoryImportConversationChars)];
        const kept = await this.proposer.extract(said, '', {
          limit: Math.min(this.config.memoryProposalMax, cap - job.found), projectId: null, sessionId: 'import', sessionTitle: c.title,
          imported: source, inputChars: this.config.memoryImportConversationChars, signal, screened: screen,
        });
        if (signal.aborted) break;
        this.queue.add(kept);
        job.found += kept.length;
        job.read += 1;
      }
      job.state = signal.aborted ? 'cancelled' : 'done';
    } catch (error) {
      job.state = 'failed';
      job.error = (error as Error).message;
    }
    this.audit({ actor: 'person', area: 'memory', action: 'history imported', outcome: job.state, detail: `${source}, ${job.read} of ${job.total} conversations read, ${job.found} proposed${screen.dropped || screen.cleaned ? `; ${screenedNote(screen)}` : ''}` });
  }
}
