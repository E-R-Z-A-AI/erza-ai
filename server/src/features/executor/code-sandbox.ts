import { createHash } from 'node:crypto';

export type IsolationLevel = 1 | 2 | 3;
export type JsonSchema = Record<string, unknown> | boolean;

export interface CodeGrants { egressHosts: string[]; readPaths: string[]; secrets: string[] }
export interface CodeLimits { wallMs: number; memoryMb: number; outputBytes: number; processes: number }

export interface CodeStepSpec {
  language: 'javascript' | 'python';
  code: string;
  minLevel: IsolationLevel;
  grants: CodeGrants;
  limits: CodeLimits;
  outputSchema: JsonSchema;
}

export type ExitReason = 'ok' | 'timeout' | 'memory' | 'output-cap' | 'error' | 'refused';

export interface CodeRunResult {
  outputs: unknown;
  logs: string;
  exitReason: ExitReason;
  usage: { ms: number; peakMemoryMb: number | null };
  // Null when the step was refused before any level ran it.
  level: IsolationLevel | null;
  codeHash: string;
}

export interface CodeSandbox {
  readonly level: IsolationLevel;
  available(): Promise<{ ok: boolean; reason: string | null }>;
  run(step: CodeStepSpec, inputs: unknown, secrets: Record<string, string>, reach?: { privateHosts: readonly string[] }): Promise<CodeRunResult>;
  close?(): Promise<void>;
  // Removes what an earlier stop of this ERZA left running.
  reap?(): Promise<void>;
}

export const codeHash = (code: string) => createHash('sha256').update(code).digest('hex');

export const refused = (step: CodeStepSpec, reason: string): CodeRunResult =>
  ({ outputs: null, logs: reason, exitReason: 'refused', usage: { ms: 0, peakMemoryMb: null }, level: null, codeHash: codeHash(step.code) });

// The lowest available level that meets minLevel; a refusal names the missing level and why. Never a weaker one.
export async function pickSandbox(sandboxes: readonly CodeSandbox[], step: CodeStepSpec): Promise<{ sandbox: CodeSandbox } | { refusal: string }> {
  const meeting = sandboxes.filter((s) => s.level >= step.minLevel).sort((a, b) => a.level - b.level);
  const why: string[] = [];
  for (const sandbox of meeting) {
    const state = await sandbox.available();
    if (state.ok) return { sandbox };
    why.push(`level ${sandbox.level}: ${state.reason ?? 'unavailable'}`);
  }
  return { refusal: `This step needs isolation level ${step.minLevel} or higher and none is available (${why.join('; ') || `no adapter for level ${step.minLevel} or higher is enabled`}).` };
}
