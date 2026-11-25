export class ConnectionProblem extends Error {
  readonly code: 'missing' | 'reconnect' | 'scope' | 'input';
  constructor(code: ConnectionProblem['code'], message: string) { super(message); this.code = code; }
}

export interface CallResult { status: number; ok: boolean; body: unknown; output: unknown; failure: string | null }
