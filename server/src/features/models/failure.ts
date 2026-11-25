// Why a model call failed, so the person is told what to do: wait, start the server, or check the key.
export type ModelFailure = 'timeout' | 'unreachable' | 'auth' | 'other';

export class ModelCallError extends Error {
  readonly kind: ModelFailure;
  constructor(message: string, kind: ModelFailure) {
    super(message);
    this.kind = kind;
  }
}

// signal: the caller's own time limit, which aborts with whatever error the transport chose.
export function failureOf(error: unknown, signal?: AbortSignal): ModelFailure {
  if (signal?.aborted) return 'timeout';
  if (error instanceof ModelCallError) return error.kind;
  return (error as Error | undefined)?.name === 'TimeoutError' ? 'timeout' : 'other';
}

export const authStatus = (status: number) => status === 401 || status === 403;
