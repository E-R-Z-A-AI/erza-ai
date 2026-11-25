// An expression language behind one port: a saved expression names its language, so another can be added beside it.
export interface Compiled {
  // Names and first fields read, such as "state.review" or "inputs.lang".
  reads: string[];
  // Throws with a plain reason on a type error or when the step limit runs out.
  evaluate(scope: Record<string, unknown>, maxSteps: number): unknown;
}
export type CompileResult = { ok: true; compiled: Compiled } | { ok: false; error: string; at: number };

export interface TransformLimits { chars: number; ms: number; killMs: number; stack: number; sequence: number; inputBytes: number; outputBytes: number }
export type TransformFailure = 'syntax' | 'denied' | 'input-size' | 'output-size' | 'timeout' | 'memory' | 'crashed' | 'busy' | 'runtime' | 'sandbox';
export class TransformError extends Error {
  readonly failure: TransformFailure;
  constructor(failure: TransformFailure, message: string) { super(message); this.failure = failure; }
}
export interface TransformCompiled { reads: string[]; evaluate(input: unknown, signal?: AbortSignal): Promise<unknown> }
export type TransformCompileResult = { ok: true; compiled: TransformCompiled } | { ok: false; error: string; at: number };
// The data-only second language: evaluation is async and runs in another process.
export interface TransformLanguage { id: 'jsonata'; compile(source: string): TransformCompileResult; close(): Promise<void> }

export interface ExpressionLanguage {
  id: string;
  compile(source: string): CompileResult;
  // Present where JSONata runs; the exported runner never sets it.
  transform?: TransformLanguage;
}
