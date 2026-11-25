import type { Context } from 'hono';
import type { Vars } from '../../engine/graph.ts';
import { TERMINAL, type RunStatus } from '../../engine/port.ts';
import type { RunStore } from '../../engine/run-store.ts';
import type { WebhookReply } from '../../nodes/trigger/respond/step.ts';
import type { WorkflowStore } from '../../store.ts';

export type ReplyResult = { kind: 'reply'; reply: WebhookReply } | { kind: 'ended'; status: RunStatus } | { kind: 'timeout' };
export type ReplyOutcome = 'reply' | 'ended' | 'timeout' | 'busy';

export interface ReplyWaiterDeps {
  runs: Pick<RunStore, 'get'>;
  workflows: Pick<WorkflowStore, 'version'>;
  pollMs: number;
  maxWaiting: number;
  now?: () => number;
}

const isReply = (v: unknown): v is WebhookReply => {
  if (!v || typeof v !== 'object') return false;
  const r = v as Partial<WebhookReply>;
  return Number.isInteger(r.status) && r.status! >= 200 && r.status! <= 599 && (r.status! < 300 || r.status! >= 400) && (r.contentType === 'json' || r.contentType === 'text') && 'body' in r;
};

// Holds a webhook caller until the run's reply step has written its reply, the run ends or parks, or the wait is over. It starts nothing.
export class ReplyWaiter {
  private waiting = 0;
  private readonly d: ReplyWaiterDeps;

  constructor(d: ReplyWaiterDeps) { this.d = d; }

  get open(): number { return this.waiting; }

  async wait(runId: string, waitMs: number, signal?: AbortSignal): Promise<ReplyResult> {
    const now = this.d.now ?? Date.now;
    const end = now() + waitMs;
    let keys: string[] | null = null;
    for (;;) {
      const run = await this.d.runs.get(runId);
      if (run) {
        keys ??= (await this.d.workflows.version(run.workflowId, run.versionId)).definition.nodes.filter((n) => n.type === 'webhook.respond').map((n) => (n.config as { output?: string } | undefined)?.output ?? 'webhook_reply');
        const values = (run.vars as Vars | undefined)?.values ?? {};
        const reply = keys.map((k) => values[k]).find(isReply);
        if (reply) return { kind: 'reply', reply };
        if (TERMINAL.includes(run.status)) return { kind: 'ended', status: run.status };
        if (run.status === 'waiting') return { kind: 'timeout' };
      }
      if (now() >= end || signal?.aborted) return { kind: 'timeout' };
      await new Promise((r) => setTimeout(r, Math.min(this.d.pollMs, Math.max(0, end - now()))));
    }
  }

  // Only the reply's status and body, or the run id; never the run's state. Any failure answers 202 with the run id.
  async answer(c: Context, runId: string, waitMs: number, outcome: (o: ReplyOutcome) => void): Promise<Response> {
    if (this.waiting >= this.d.maxWaiting) { outcome('busy'); return c.json({ runId }, 202); }
    this.waiting += 1;
    try {
      const got = await this.wait(runId, waitMs, c.req.raw.signal).catch((): ReplyResult => ({ kind: 'timeout' }));
      outcome(got.kind);
      if (got.kind === 'ended') return c.json({ runId, status: got.status }, 200);
      if (got.kind === 'timeout') return c.json({ runId }, 202);
      if (got.reply.status === 204 || got.reply.status === 205) return c.body(null, got.reply.status);
      const status = got.reply.status as 200;
      return got.reply.contentType === 'text' ? c.text(typeof got.reply.body === 'string' ? got.reply.body : JSON.stringify(got.reply.body), status) : c.json(got.reply.body ?? null, status);
    } finally {
      this.waiting -= 1;
    }
  }
}
