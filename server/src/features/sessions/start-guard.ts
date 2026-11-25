import { createHash } from 'node:crypto';

export class StartGuard {
  private readonly byRequest = new Map<string, { at: number; result: Promise<unknown> }>();
  private readonly byPrompt = new Map<string, number>();
  private readonly windowMs: number;
  private readonly retainMs: number;

  constructor(windowMs: number, retainMs = windowMs) { this.windowMs = windowMs; this.retainMs = Math.max(windowMs, retainMs); }

  once<T>(requestId: string, run: () => Promise<T>): Promise<T> {
    this.sweep();
    const held = this.byRequest.get(requestId);
    if (held) return held.result as Promise<T>;
    const result = run();
    this.byRequest.set(requestId, { at: Date.now(), result });
    result.catch(() => this.byRequest.delete(requestId));
    return result;
  }

  forget(projectId: string, prompt: unknown): void {
    this.byPrompt.delete(fingerprint(projectId, prompt));
  }

  note(projectId: string, prompt: unknown): void {
    this.sweep();
    this.byPrompt.set(fingerprint(projectId, prompt), Date.now());
  }

  // A start of this same request, in this project, by another way within the last ms.
  startedWithin(projectId: string, prompt: unknown, ms: number): boolean {
    return Date.now() - (this.byPrompt.get(fingerprint(projectId, prompt)) ?? -Infinity) < ms;
  }

  private sweep(): void {
    const now = Date.now();
    for (const [id, v] of this.byRequest) if (now - v.at > this.windowMs) this.byRequest.delete(id);
    for (const [id, at] of this.byPrompt) if (now - at > this.retainMs) this.byPrompt.delete(id);
  }
}

const fingerprint = (projectId: string, prompt: unknown) => createHash('sha256').update(`${projectId}\0${String(prompt ?? '').trim()}`).digest('hex');
