import type http from 'node:http';
import type { EngineEventBody } from '../../engine/port.ts';
import type { RunnerConfig } from '../config.ts';
import { toDecision, type Host } from '../host.ts';
import { HttpError, readJson, send } from './limits.ts';

export async function runRoute(req: http.IncomingMessage, res: http.ServerResponse, host: Host, config: RunnerConfig): Promise<void> {
  let body: Record<string, unknown>;
  try { body = await readJson(req, config); } catch (e) {
    const status = e instanceof HttpError ? e.status : 400;
    return send(res, status, { error: (e as Error).message }, status === 413 || status === 408 ? { connection: 'close' } : {});
  }
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
  const sse = (event: string, data: unknown) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  const emit = (e: EngineEventBody) => sse(e.kind, e);
  try {
    const key = req.headers['idempotency-key'];
    const runId = typeof body.runId === 'string' ? body.runId : undefined;
    const resume = body.resume as { decision?: unknown } | undefined;
    const run = resume
      ? await host.resume(runId ?? '', toDecision(resume.decision), emit)
      : await host.start(body.input ?? null, emit, { ...(runId ? { runId } : {}), ...(typeof key === 'string' ? { idempotencyKey: key } : {}) });
    sse('state', { runId: run.id, status: run.status, output: run.output, failure: run.failure, waitingOn: Object.values(run.interrupts).filter((i) => i.state === 'open') });
  } catch (e) { sse('error', { error: (e as Error).message }); }
  res.end();
}
